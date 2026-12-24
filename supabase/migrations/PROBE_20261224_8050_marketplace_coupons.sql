-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8050 marketplace coupons. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: coupon tables closed to members; the coupon check is internal; place has the _coupon argument;
--   · admin: only admins make coupons; bad code / too big % / bad dates / same code twice refused;
--   · photographer: sees the open offer, accepts; a non-seller cannot;
--   · buyer: a coupon the photographer has NOT accepted is refused; after accepting: quote = order amount =
--     shown − %; the order keeps the coupon; paying the full price is refused; paying the due amount → the Owner's
--     split with commission on the SHOWN price (= mp_money_split); the coupon of an order never changes;
--   · guards: Admin "largest coupon" lowered → refused; coupon % + commission % > 90 → refused; use limit;
--     declined → refused; ended → refused (and no more answers to it).
-- Test people, photos, coupons and orders are made inside this transaction and rolled back. Prints counts only.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

CREATE FUNCTION pg_temp.mp_as(_u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', CASE WHEN _u IS NULL THEN '{"role":"anon"}'
                                               ELSE json_build_object('sub', _u, 'role', 'authenticated')::text END, true),
         set_config('request.jwt.claim.sub', coalesce(_u::text, ''), true);
$f$;

CREATE FUNCTION pg_temp.mp_expect(_sql text, _code text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE _e text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF _e LIKE _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

CREATE FUNCTION pg_temp.mp_live(_seller uuid, _s int, _e int, _su int, _eu int) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, price_std_usd, price_ext_usd,
                                rights_confirmed_at, original_key, original_mime, original_bytes, original_sha256,
                                width, height, preview_key, preview_w, preview_h, phash, reviewed_at, ready_at)
  VALUES (_id, _seller, 'live', 'Probe coupon photo', '{}', _s, _e, _su, _eu, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000, encode(sha256(_id::text::bytea), 'hex'),
          4000, 3000, 'market/preview/' || _id || '.webp', 1200, 900, substr(md5(_id::text), 1, 16), now(), now());
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _m uuid; _b uuid; _c uuid; _a uuid; _ver text;
  _ph uuid; _ph2 uuid;
  _k20 uuid; _k45 uuid; _k1 uuid;
  _o1 uuid; _o0 uuid; _o3 uuid;
  _r record; _s record; _pct numeric;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.mp_coupons') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_coupons missing (8050 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF has_table_privilege('authenticated', 'public.mp_coupons', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_coupons', 'INSERT')
     OR has_table_privilege('authenticated', 'public.mp_coupon_sellers', 'SELECT') OR has_table_privilege('anon', 'public.mp_coupons', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: coupon tables reachable by members';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_coupon_pick(text, uuid, numeric)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_order_place(uuid, text, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_order_place(uuid, text, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_coupon_quote(uuid, text, text, text)', 'EXECUTE')
     OR to_regprocedure('public.mp_order_place(uuid, text, text)') IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: function grants not as planned';
  END IF;

  -- ── people (rolled back): seller, two buyers, admin ─────
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id <> _m AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id AND s.status = 'approved')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  SELECT p.id INTO _c FROM public.profiles p
   WHERE p.id NOT IN (_m, _b) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL OR _b IS NULL OR _c IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need three ordinary members'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id NOT IN (_m, _b, _c) AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id NOT IN (_m, _b, _c) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;
  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_settings SET commission_pct = 10, commission_pct_usd = 30, coupon_max_pct = 50 WHERE id;
  _ph  := pg_temp.mp_live(_m, 199, 999, 200, 500);      -- ₹199 / ₹999 and $2 / $5
  _ph2 := pg_temp.mp_live(_m, 299, 999, NULL, NULL);    -- ₹ only

  -- ── admin makes coupons ─────────────────────────────────
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_coupon_save(''PROBE20'', 20, now(), now() + interval ''7 days'')', 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_coupon_save(''AB'', 20, now(), now() + interval ''7 days'')', 'MP-COUPON-010');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_coupon_save(''PROBE60'', 60, now(), now() + interval ''7 days'')', 'MP-COUPON-012');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_coupon_save(''PROBEOLD'', 20, now() - interval ''9 days'', now() - interval ''1 day'')', 'MP-COUPON-013');
  _k20 := public.admin_mp_coupon_save('probe20', 20, now() - interval '1 minute', now() + interval '7 days', NULL, 'Probe');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_coupon_save(''PROBE20'', 10, now(), now() + interval ''7 days'')', 'MP-COUPON-011');
  _k45 := public.admin_mp_coupon_save('PROBE45', 45, now() - interval '1 minute', now() + interval '7 days');
  _k1  := public.admin_mp_coupon_save('PROBEONCE', 10, now() - interval '1 minute', now() + interval '7 days', 1);
  IF (SELECT count(*) FROM public.admin_mp_coupons() x WHERE x.code IN ('PROBE20', 'PROBE45', 'PROBEONCE')) <> 3 THEN
    RAISE EXCEPTION 'PROBE FAIL: admin list';
  END IF;

  -- ── buyer before the photographer accepts ───────────────
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''standard'', ''inr'', ''PROBE20'')', _ph), 'MP-COUPON-002');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', ''PROBE20'')', _ph), 'MP-COUPON-002');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''standard'', ''inr'', ''NOSUCH1'')', _ph), 'MP-COUPON-001');
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_my_coupons()', 'MP-COUPON-020');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_coupon_decide(%L, true)', _k20), 'MP-COUPON-020');

  -- ── photographer accepts ────────────────────────────────
  PERFORM pg_temp.mp_as(_m);
  IF (SELECT count(*) FROM public.mp_my_coupons() x WHERE x.id IN (_k20, _k45, _k1) AND x.accepted IS NULL) <> 3 THEN
    RAISE EXCEPTION 'PROBE FAIL: photographer does not see the open offers';
  END IF;
  PERFORM public.mp_coupon_decide(_k20, true);
  PERFORM public.mp_coupon_decide(_k45, true);
  PERFORM public.mp_coupon_decide(_k1, true);

  -- ── buyer with the coupon ───────────────────────────────
  PERFORM pg_temp.mp_as(_b);
  SELECT * INTO _r FROM public.mp_coupon_quote(_ph, 'standard', 'inr', 'probe20');
  IF _r.pct <> 20 OR _r.shown_minor <> 19900 OR _r.due_minor <> 15920 THEN
    RAISE EXCEPTION 'PROBE FAIL: quote % / % / %', _r.pct, _r.shown_minor, _r.due_minor;
  END IF;
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr', 'PROBE20');
  _o1 := _r.order_id;
  IF _r.amount_minor <> 15920 THEN RAISE EXCEPTION 'PROBE FAIL: order amount % (wanted 15920)', _r.amount_minor; END IF;
  IF (SELECT o.coupon_id FROM public.mp_orders o WHERE o.id = _o1) IS DISTINCT FROM _k20
     OR (SELECT o.discount_pct FROM public.mp_orders o WHERE o.id = _o1) <> 20 THEN
    RAISE EXCEPTION 'PROBE FAIL: the order does not keep its coupon';
  END IF;
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr');
  _o0 := _r.order_id;
  IF _o0 = _o1 OR _r.amount_minor <> 19900 THEN RAISE EXCEPTION 'PROBE FAIL: no-coupon checkout mixed with the coupon one'; END IF;
  -- $: 45% + $ commission 30% = 75 ≤ 90 → allowed; due = 500 − 225 = 275
  SELECT * INTO _r FROM public.mp_coupon_quote(_ph, 'extended', 'usd', 'PROBE45');
  IF _r.due_minor <> 275 THEN RAISE EXCEPTION 'PROBE FAIL: $ quote % (wanted 275)', _r.due_minor; END IF;

  -- ── server: pay the coupon order ────────────────────────
  PERFORM pg_temp.mp_as(NULL);
  PERFORM public.mp_order_attach(_o1, 'order_PROBECPN01');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBECPN01'', ''pay_PROBECPN01'', 19900, 470, 72)', _o1), 'MP-PAY-005');
  SELECT * INTO _r FROM public.mp_order_paid(_o1, 'order_PROBECPN01', 'pay_PROBECPN01', 15920, 376, 57);
  IF _r.status <> 'paid' THEN RAISE EXCEPTION 'PROBE FAIL: coupon order not paid'; END IF;
  SELECT * INTO _s FROM public.mp_orders WHERE id = _o1;
  IF _s.commission_minor <> round(19900 * _s.commission_pct / 100)
     OR _s.photographer_minor <> 15920 - 376 - _s.commission_minor
     OR _s.photographer_minor <> (SELECT x.photographer_paise FROM public.mp_money_split(19900, 15920, 376, _s.commission_pct) x) THEN
    RAISE EXCEPTION 'PROBE FAIL: split with coupon (commission %, photographer %)', _s.commission_minor, _s.photographer_minor;
  END IF;
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET discount_pct = 0, coupon_id = NULL WHERE id = %L', _o1), 'MP-ORDER-092');

  -- ── guards ──────────────────────────────────────────────
  -- use limit 1: buyer C uses PROBEONCE once (paid); then nobody can
  PERFORM pg_temp.mp_as(_c);
  SELECT * INTO _r FROM public.mp_order_place(_ph2, 'standard', 'inr', 'PROBEONCE');
  _o3 := _r.order_id;
  PERFORM pg_temp.mp_as(NULL);
  PERFORM public.mp_order_attach(_o3, 'order_PROBECPN03');
  PERFORM public.mp_order_paid(_o3, 'order_PROBECPN03', 'pay_PROBECPN03', 26910, 635, 97);
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''standard'', ''inr'', ''PROBEONCE'')', _ph2), 'MP-COUPON-005');
  -- coupon % + commission % > 90
  PERFORM pg_temp.mp_as(NULL);
  UPDATE public.mp_settings SET commission_pct_usd = 50 WHERE id;
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''extended'', ''usd'', ''PROBE45'')', _ph), 'MP-COUPON-004');
  -- Admin lowers the largest coupon below 45%
  PERFORM pg_temp.mp_as(NULL);
  UPDATE public.mp_settings SET commission_pct_usd = 30, coupon_max_pct = 40 WHERE id;
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''extended'', ''usd'', ''PROBE45'')', _ph), 'MP-COUPON-003');
  -- the photographer says no
  PERFORM pg_temp.mp_as(_m);
  PERFORM public.mp_coupon_decide(_k20, false);
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''extended'', ''inr'', ''PROBE20'')', _ph), 'MP-COUPON-002');
  -- admin ends it
  PERFORM pg_temp.mp_as(_a);
  PERFORM public.admin_mp_coupon_end(_k20);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_coupon_end(%L)', _k20), 'MP-COUPON-016');
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_coupon_decide(%L, true)', _k20), 'MP-COUPON-022');
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''extended'', ''inr'', ''PROBE20'')', _ph), 'MP-COUPON-001');
  -- the paid coupon order is untouched by all of that
  IF (SELECT o.discount_pct FROM public.mp_orders o WHERE o.id = _o1) <> 20 OR (SELECT o.status FROM public.mp_orders o WHERE o.id = _o1) <> 'paid' THEN
    RAISE EXCEPTION 'PROBE FAIL: a paid coupon order changed';
  END IF;

  RAISE NOTICE 'PROBE PASS: structure, admin make + 4 refusals, offer seen + accepted, not-accepted refused, quote = order = shown − %%, full price refused, split on shown, coupon fixed, use limit, %% + commission cap, largest-coupon cap, declined, ended';
END
$p$;

ROLLBACK;
