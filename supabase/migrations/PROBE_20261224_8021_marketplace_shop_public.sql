-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8021 mp_shop_public. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS = callable by anon; switch Off → false, Selected → false (even for an admin), Everyone → true, as the anon role.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE _a uuid;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.mp_shop_public()') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_shop_public missing (8021 not applied)';
  END IF;
  IF NOT has_function_privilege('anon', 'public.mp_shop_public()', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: visitors cannot call mp_shop_public';
  END IF;

  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'marketplace';
  IF NOT FOUND THEN RAISE EXCEPTION 'PROBE FAIL: no marketplace switch row'; END IF;
  IF public.mp_shop_public() THEN RAISE EXCEPTION 'PROBE FAIL: Off reads as public'; END IF;

  UPDATE public.feature_access SET mode = 'selected' WHERE feature = 'marketplace';
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  IF _a IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true),
            set_config('request.jwt.claim.sub', _a::text, true);
  END IF;
  IF public.mp_shop_public() THEN RAISE EXCEPTION 'PROBE FAIL: Selected reads as public'; END IF;

  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE anon';
  IF NOT public.mp_shop_public() THEN RAISE EXCEPTION 'PROBE FAIL: Everyone does not read as public'; END IF;
  EXECUTE 'RESET ROLE';

  RAISE NOTICE 'PROBE PASS: mp_shop_public off/selected false, everyone true (as anon)';
END
$p$;

ROLLBACK;
