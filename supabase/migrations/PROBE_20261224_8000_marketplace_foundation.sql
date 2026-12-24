-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8000 marketplace foundation. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · switch `marketplace` exists; tables have RLS; no INSERT/UPDATE/DELETE for anon/authenticated; audit hidden;
--   · the Owner's money table, to the paisa (₹100 web 2% → ₹88; real Razorpay ₹2.36 → ₹87.64; coupon ₹80 → ₹68.40;
--     app 15% → ₹75; app + coupon → ₹58; Extended ₹500 → ₹440) and a share below zero is refused;
--   · as a member: blocked while the switch is Off; applies when On; cannot write the table directly;
--     cannot use admin functions;
--   · as an admin: approve without "ID and bank checked" refused; approve with it works; reject needs a reason;
--     bad settings refused (unknown key, 60% commission, falling price list); a good change saved + audited;
--   · audit rows cannot be changed or deleted.
-- Prints counts only — no member data.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _m uuid; _a uuid; _r record; _st text; _err text; _n int;
  _cases constant bigint[][] := ARRAY[
    -- shown, paid, fee, expect commission, expect photographer   (paise, commission 10%)
    ARRAY[10000, 10000,  200, 1000,  8800],
    ARRAY[10000, 10000,  236, 1000,  8764],
    ARRAY[10000,  8000,  160, 1000,  6840],
    ARRAY[10000, 10000, 1500, 1000,  7500],
    ARRAY[10000,  8000, 1200, 1000,  5800],
    ARRAY[50000, 50000, 1000, 5000, 44000]];
  _c bigint[];
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF to_regclass('public.mp_settings') IS NULL OR to_regclass('public.mp_sellers') IS NULL OR to_regclass('public.mp_audit') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: marketplace tables missing (8000 not applied)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'marketplace') THEN
    RAISE EXCEPTION 'PROBE FAIL: switch marketplace missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.mp_settings'::regclass, 'public.mp_sellers'::regclass, 'public.mp_audit'::regclass)
              AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'PROBE FAIL: a marketplace table has RLS off';
  END IF;
  SELECT count(*) INTO _n FROM (VALUES ('anon'), ('authenticated')) r(role)
   CROSS JOIN (VALUES ('public.mp_settings'), ('public.mp_sellers'), ('public.mp_audit')) t(tbl)
   CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
   WHERE has_table_privilege(r.role, t.tbl, p.priv);
  IF _n > 0 OR has_table_privilege('authenticated', 'public.mp_audit', 'SELECT') OR has_table_privilege('anon', 'public.mp_sellers', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: % write grants / audit readable', _n;
  END IF;
  IF has_function_privilege('anon', 'public.mp_seller_apply(text, text, text, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_seller_decide(uuid, text, boolean, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_settings_update(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: anon can execute a marketplace function';
  END IF;

  -- ── the money table ─────────────────────────────────────
  FOREACH _c SLICE 1 IN ARRAY _cases LOOP
    SELECT * INTO _r FROM public.mp_money_split(_c[1], _c[2], _c[3], 10);
    IF _r.commission_paise <> _c[4] OR _r.photographer_paise <> _c[5] OR _r.received_paise <> _c[2] - _c[3] THEN
      RAISE EXCEPTION 'PROBE FAIL: money split % gave commission % photographer %', _c, _r.commission_paise, _r.photographer_paise;
    END IF;
  END LOOP;
  BEGIN
    PERFORM public.mp_money_split(10000, 1000, 20, 10);   -- 90% coupon: ₹9.80 received < ₹10 commission
    RAISE EXCEPTION 'PROBE FAIL: a below-zero share was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.mp_money_split(10000, 12000, 0, 10);   -- paid more than shown
    RAISE EXCEPTION 'PROBE FAIL: paid > shown was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- ── audit is append-only ────────────────────────────────
  INSERT INTO public.mp_audit (actor, action, detail) VALUES (NULL, 'probe_row', '{}');
  BEGIN
    UPDATE public.mp_audit SET action = 'changed' WHERE action = 'probe_row';
    RAISE EXCEPTION 'PROBE FAIL: mp_audit row was updated';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- ── as a member ─────────────────────────────────────────
  -- An ordinary member: no role other than the default 'user' row (staging gives every member one).
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  IF _m IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: no ordinary member found to test with (member and admin checks cannot run)';
  END IF;
  -- user_roles.role is text on staging (enum elsewhere): compare as text.
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id <> _m
     AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    -- No admin on this lane: make a second ordinary member admin for this transaction only (ROLLBACK undoes it).
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id <> _m AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
       AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     LIMIT 1;
    IF _a IS NULL THEN
      RAISE EXCEPTION 'PROBE FAIL: no second member to stand in as admin';
    END IF;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    IF NOT public.has_role(_a, 'admin'::public.app_role) THEN
      RAISE EXCEPTION 'PROBE FAIL: stand-in admin not seen by has_role';
    END IF;
    RAISE NOTICE 'PROBE: no admin on this lane, a stand-in admin is used (rolled back)';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _m, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _m::text, true);

  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'marketplace';
  BEGIN
    PERFORM public.mp_seller_apply('Probe Person', '123A', NULL, (SELECT agreement_version FROM public.mp_settings));
    RAISE EXCEPTION 'PROBE FAIL: applied while the switch is Off';
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS _err = MESSAGE_TEXT;
    IF _err NOT LIKE 'MP-SELLER-002%' THEN RAISE EXCEPTION 'PROBE FAIL: Off gave %', _err; END IF;
  END;

  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  BEGIN
    PERFORM public.mp_seller_apply('Probe Person', '123A', NULL, 'old-version');
    RAISE EXCEPTION 'PROBE FAIL: an old agreement version was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.mp_seller_apply('Probe Person', 'ABCDE', NULL, (SELECT agreement_version FROM public.mp_settings));
    RAISE EXCEPTION 'PROBE FAIL: a full/odd PAN was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  _st := public.mp_seller_apply('Probe Person', '123a', 'street', (SELECT agreement_version FROM public.mp_settings));
  IF _st <> 'pending' OR NOT EXISTS (SELECT 1 FROM public.mp_sellers WHERE user_id = _m AND status = 'pending' AND pan_last4 = '123A') THEN
    RAISE EXCEPTION 'PROBE FAIL: application not saved as pending';
  END IF;
  BEGIN
    PERFORM public.admin_mp_seller_decide(_m, 'approve', true, NULL);
    RAISE EXCEPTION 'PROBE FAIL: a member approved themself';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_mp_settings_update('{"commission_pct": 0}');
    RAISE EXCEPTION 'PROBE FAIL: a member changed the commission';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- direct table writes as the member's database role
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    UPDATE public.mp_sellers SET status = 'approved', kyc_checked = true WHERE user_id = _m;
    RAISE EXCEPTION 'PROBE FAIL: member updated mp_sellers directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.mp_settings SET commission_pct = 0;
    RAISE EXCEPTION 'PROBE FAIL: member updated mp_settings directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT count(*) INTO _n FROM public.mp_sellers;          -- RLS: only their own row
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: member sees % seller rows (want 1, their own)', _n; END IF;
  EXECUTE 'RESET ROLE';

  -- ── as an admin ─────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _a::text, true);

  BEGIN
    PERFORM public.admin_mp_seller_decide(_m, 'approve', false, NULL);
    RAISE EXCEPTION 'PROBE FAIL: approved without ID and bank check';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_mp_seller_decide(_m, 'reject', false, NULL);
    RAISE EXCEPTION 'PROBE FAIL: rejected without a reason';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.admin_mp_seller_decide(_m, 'approve', true, NULL) <> 'approved' THEN
    RAISE EXCEPTION 'PROBE FAIL: approve did not approve';
  END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_sellers('approved') s WHERE s.user_id = _m;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: admin list does not show the approved seller'; END IF;

  BEGIN
    PERFORM public.admin_mp_settings_update('{"commission": 5}');
    RAISE EXCEPTION 'PROBE FAIL: unknown setting accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_mp_settings_update('{"commission_pct": 60}');
    RAISE EXCEPTION 'PROBE FAIL: 60%% commission accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_mp_settings_update('{"price_steps": [199, 99]}');
    RAISE EXCEPTION 'PROBE FAIL: falling price list accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.admin_mp_settings_update('{"commission_pct": 12.5, "hold_days": 10}');
  IF NOT EXISTS (SELECT 1 FROM public.mp_settings WHERE commission_pct = 12.5 AND hold_days = 10 AND updated_by = _a) THEN
    RAISE EXCEPTION 'PROBE FAIL: a good settings change was not saved';
  END IF;

  SELECT count(*) INTO _n FROM public.admin_mp_audit(50) x
   WHERE x.action IN ('seller_apply', 'seller_approve', 'settings_update');
  IF _n < 3 THEN RAISE EXCEPTION 'PROBE FAIL: audit has % of the 3 expected rows', _n; END IF;

  RAISE NOTICE 'PROBE PASS: structure, grants, money table (6 cases + 2 refusals), member and admin paths, audit';
END
$p$;

ROLLBACK;
