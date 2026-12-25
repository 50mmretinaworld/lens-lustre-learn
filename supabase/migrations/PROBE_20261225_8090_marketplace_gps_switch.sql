-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261225_8090 marketplace GPS switch. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: mp_settings.remove_gps boolean NOT NULL DEFAULT true; SET remove_gps = DEFAULT gives true;
--     admin_mp_settings_update callable by authenticated, not anon; members cannot UPDATE mp_settings;
--   · read: a signed-in member reads remove_gps through RLS (what the download Function does with the buyer's JWT);
--     anon cannot read mp_settings;
--   · admin: switch OFF → returned + stored false, other settings untouched, audited old true → new false;
--     switch ON again → true, audited;
--   · refusals: a non-admin member and anon → MP-ADMIN-001 (value unchanged); "true" (string), 1, null, "yes", [] →
--     MP-SET-014; a bad remove_gps next to a good key → MP-SET-014 and NOTHING changes.
-- The admin stand-in (if no admin exists) is made inside this transaction and rolled back. Prints counts only.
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

DO $p$
DECLARE
  _m uuid; _a uuid;
  _res jsonb; _v boolean; _n bigint; _audits0 bigint; _audits1 bigint;
  _before public.mp_settings; _after public.mp_settings;
  _bad text; _denied boolean;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_settings' AND column_name = 'remove_gps') THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_settings.remove_gps missing (8090 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_settings' AND column_name = 'remove_gps'
                    AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'true') THEN
    RAISE EXCEPTION 'PROBE FAIL: remove_gps is not boolean NOT NULL DEFAULT true';
  END IF;
  IF has_function_privilege('anon', 'public.admin_mp_settings_update(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_settings_update(jsonb)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.mp_settings', 'UPDATE')
     OR has_table_privilege('anon', 'public.mp_settings', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: grants not as planned';
  END IF;

  -- ── people (stand-ins rolled back): one ordinary member, one admin ──
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need one ordinary member'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id <> _m AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id <> _m AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;

  -- ── default: the column default is true (the live row may already have been switched by the Admin) ──
  UPDATE public.mp_settings SET remove_gps = DEFAULT WHERE id;
  SELECT remove_gps INTO _v FROM public.mp_settings WHERE id;
  IF _v IS DISTINCT FROM true THEN RAISE EXCEPTION 'PROBE FAIL: default is not true'; END IF;

  -- ── read: a signed-in member reads the switch through RLS; anon cannot ──
  PERFORM pg_temp.mp_as(_m);
  SET LOCAL ROLE authenticated;
  SELECT s.remove_gps INTO _v FROM public.mp_settings s WHERE s.id;
  RESET ROLE;
  IF _v IS DISTINCT FROM true THEN RAISE EXCEPTION 'PROBE FAIL: a member cannot read remove_gps'; END IF;
  PERFORM pg_temp.mp_as(NULL);
  _denied := false;
  BEGIN
    SET LOCAL ROLE anon;
    SELECT s.remove_gps INTO _v FROM public.mp_settings s WHERE s.id;
  EXCEPTION WHEN insufficient_privilege THEN
    _denied := true;
  END;
  RESET ROLE;
  IF NOT _denied THEN RAISE EXCEPTION 'PROBE FAIL: anon can read mp_settings'; END IF;

  -- ── admin: OFF, then ON; other settings untouched; audited ──
  SELECT * INTO _before FROM public.mp_settings WHERE id;
  SELECT count(*) INTO _audits0 FROM public.mp_audit WHERE actor = _a AND action = 'settings_update';
  PERFORM pg_temp.mp_as(_a);
  _res := public.admin_mp_settings_update('{"remove_gps": false}'::jsonb);   -- result first, then read (own statement)
  SELECT * INTO _after FROM public.mp_settings WHERE id;
  IF _res ->> 'remove_gps' IS DISTINCT FROM 'false' OR _after.remove_gps IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'PROBE FAIL: admin could not switch GPS removal OFF';
  END IF;
  IF _after.commission_pct <> _before.commission_pct OR _after.commission_pct_usd <> _before.commission_pct_usd
     OR _after.hold_days <> _before.hold_days OR _after.store_fee_pct <> _before.store_fee_pct
     OR _after.price_steps <> _before.price_steps OR _after.price_steps_usd <> _before.price_steps_usd
     OR _after.agreement_version <> _before.agreement_version OR _after.updated_by IS DISTINCT FROM _a THEN
    RAISE EXCEPTION 'PROBE FAIL: switching GPS changed another setting';
  END IF;
  SELECT count(*) INTO _n FROM public.mp_audit
   WHERE actor = _a AND action = 'settings_update'
     AND detail -> 'old' ->> 'remove_gps' = 'true' AND detail -> 'new' ->> 'remove_gps' = 'false';
  IF _n < 1 THEN RAISE EXCEPTION 'PROBE FAIL: switching OFF was not audited'; END IF;

  _res := public.admin_mp_settings_update('{"remove_gps": true}'::jsonb);
  SELECT remove_gps INTO _v FROM public.mp_settings WHERE id;
  IF _res ->> 'remove_gps' IS DISTINCT FROM 'true' OR _v IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PROBE FAIL: admin could not switch GPS removal back ON';
  END IF;
  SELECT count(*) INTO _audits1 FROM public.mp_audit WHERE actor = _a AND action = 'settings_update';
  IF _audits1 - _audits0 <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: expected 2 audit rows for OFF + ON, got %', _audits1 - _audits0;
  END IF;

  -- ── refusals ────────────────────────────────────────────
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"remove_gps": false}')$q$, 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"remove_gps": false}')$q$, 'MP-ADMIN-001');
  SELECT remove_gps INTO _v FROM public.mp_settings WHERE id;
  IF _v IS DISTINCT FROM true THEN RAISE EXCEPTION 'PROBE FAIL: a non-admin changed the switch'; END IF;

  PERFORM pg_temp.mp_as(_a);
  FOREACH _bad IN ARRAY ARRAY['{"remove_gps": "true"}', '{"remove_gps": "false"}', '{"remove_gps": 1}',
                              '{"remove_gps": 0}', '{"remove_gps": null}', '{"remove_gps": "yes"}',
                              '{"remove_gps": []}', '{"remove_gps": {}}'] LOOP
    PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_settings_update(%L::jsonb)', _bad), 'MP-SET-014');
  END LOOP;
  SELECT * INTO _before FROM public.mp_settings WHERE id;
  PERFORM pg_temp.mp_expect(
    format('SELECT public.admin_mp_settings_update(%L::jsonb)',
           json_build_object('remove_gps', 'false', 'hold_days', CASE WHEN _before.hold_days = 7 THEN 8 ELSE 7 END)::text),
    'MP-SET-014');
  SELECT * INTO _after FROM public.mp_settings WHERE id;
  IF _after.remove_gps IS DISTINCT FROM true OR _after.hold_days <> _before.hold_days THEN
    RAISE EXCEPTION 'PROBE FAIL: a refused patch changed something';
  END IF;

  RAISE NOTICE 'PROBE PASS: structure (boolean NOT NULL DEFAULT true, grants), default true, member reads / anon cannot, admin OFF + ON audited (other settings untouched), non-admin + anon refused, 8 non-boolean values + mixed patch refused (MP-SET-014)';
END
$p$;

ROLLBACK;
