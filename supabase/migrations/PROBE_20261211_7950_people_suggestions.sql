-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261211_7950 people suggestions. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS = table + both functions exist with the right grants; for one ordinary member the list:
--   · has no duplicates, never the member, never an admin/judge, a friend-row person, a followed person;
--   · drops a person after dismiss_suggestion() (inside this rolled-back transaction);
--   · answers within the time budget.
-- Prints counts and timings only — no member data.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _u uuid; _first uuid; _n int; _bad int; _dup int; _t0 timestamptz; _ms numeric; _pool int;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.suggestion_dismissals') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: table suggestion_dismissals missing (7950 not applied)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.get_people_suggestions(uuid, integer)'::regprocedure) THEN
    RAISE EXCEPTION 'PROBE FAIL: get_people_suggestions missing';
  END IF;
  IF has_function_privilege('anon', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: get_people_suggestions is executable by anon/authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: service_role cannot execute get_people_suggestions';
  END IF;
  IF has_function_privilege('anon', 'public.dismiss_suggestion(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.dismiss_suggestion(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: dismiss_suggestion grants wrong';
  END IF;

  -- one ordinary member with a handle
  SELECT p.id INTO _u FROM public.profiles p
   WHERE nullif(btrim(p.custom_url), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  IF _u IS NULL THEN
    RAISE NOTICE 'PROBE PASS (structure only: no ordinary member on this lane)';
    RETURN;
  END IF;

  SELECT count(*) INTO _pool FROM public.profiles;
  _t0 := clock_timestamp();
  CREATE TEMP TABLE _s ON COMMIT DROP AS SELECT * FROM public.get_people_suggestions(_u, 12);
  _ms := round(extract(epoch FROM clock_timestamp() - _t0) * 1000, 1);
  SELECT count(*), count(*) - count(DISTINCT id) INTO _n, _dup FROM _s;
  IF _dup > 0 THEN RAISE EXCEPTION 'PROBE FAIL: % duplicate people in the list', _dup; END IF;

  SELECT count(*) INTO _bad FROM _s s
   WHERE s.id = _u
      OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = s.id AND r.role::text IN ('admin', 'judge'))
      OR EXISTS (SELECT 1 FROM public.friendships f
                  WHERE (f.requester_id = _u AND f.addressee_id = s.id) OR (f.addressee_id = _u AND f.requester_id = s.id))
      OR EXISTS (SELECT 1 FROM public.follows fo WHERE fo.follower_id = _u AND fo.following_id = s.id);
  IF _bad > 0 THEN RAISE EXCEPTION 'PROBE FAIL: % people in the list who must be left out', _bad; END IF;

  IF _n > 0 THEN
    SELECT id INTO _first FROM _s LIMIT 1;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _u::text, true);
    PERFORM public.dismiss_suggestion(_first);
    IF EXISTS (SELECT 1 FROM public.get_people_suggestions(_u, 30) g WHERE g.id = _first) THEN
      RAISE EXCEPTION 'PROBE FAIL: a dismissed person still appears';
    END IF;
  END IF;

  IF _ms > 3000 THEN RAISE EXCEPTION 'PROBE FAIL: list took % ms (budget 3000)', _ms; END IF;

  RAISE NOTICE 'PROBE PASS: % people for one member, % ms, % profiles in pool; dismiss removes the person', _n, _ms, _pool;
END
$p$;

ROLLBACK;
