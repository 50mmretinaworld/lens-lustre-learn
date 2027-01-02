-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261211_7960 people suggestions on every refresh. WRITES NOTHING (one transaction, ROLLBACK).
-- FAILS before apply.
-- PASS = the four-argument form exists, service role only; the two-argument form still works and gives exactly the
-- four-argument list for today's date with nothing skipped; for one ordinary member:
--   · no duplicates, never the member, an admin/judge, a friend-row person or a followed person;
--   · different seeds give different lists (when there are more people than one list holds);
--   · the people of refresh 1, sent as _skip, are not in refresh 2 while enough others are left — and when too few
--     are left, they only fill the END of the list;
--   · each call answers within the time budget.
-- Prints counts and timings only — no member data.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _u uuid; _n int; _dup int; _bad int; _pool int; _t0 timestamptz; _ms numeric; _max_ms numeric := 0;
  _a uuid[]; _b uuid[]; _c uuid[]; _today uuid[]; _two uuid[]; _overlap int; _differs boolean := false; _i int;
  _first_seen int; _last_new int;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.get_people_suggestions(uuid, integer, text, uuid[])') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: get_people_suggestions(uuid, integer, text, uuid[]) missing (7960 not applied)';
  END IF;
  IF to_regprocedure('public.get_people_suggestions(uuid, integer)') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: the two-argument get_people_suggestions is gone (live dashboard-init needs it)';
  END IF;
  IF has_function_privilege('anon', 'public.get_people_suggestions(uuid, integer, text, uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_people_suggestions(uuid, integer, text, uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: get_people_suggestions is executable by anon/authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_people_suggestions(uuid, integer, text, uuid[])', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.get_people_suggestions(uuid, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: service_role cannot execute get_people_suggestions';
  END IF;

  -- one ordinary member with a handle (same pick as the 7950 PROBE)
  SELECT p.id INTO _u FROM public.profiles p
   WHERE nullif(btrim(p.custom_url), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  IF _u IS NULL THEN
    RAISE NOTICE 'PROBE PASS (structure only: no ordinary member on this lane)';
    RETURN;
  END IF;

  -- how many people this member can be shown at all (capped at 30 by the function)
  SELECT count(*) INTO _pool FROM public.get_people_suggestions(_u, 30, 'probe-pool', '{}'::uuid[]);

  -- refresh 1
  _t0 := clock_timestamp();
  SELECT array_agg(g.id ORDER BY g.ord) INTO _a
    FROM public.get_people_suggestions(_u, 12, 'probe-seed-1', '{}'::uuid[]) WITH ORDINALITY AS g(id, full_name, avatar_url, custom_url, mutual_count, ord);
  _ms := round(extract(epoch FROM clock_timestamp() - _t0) * 1000, 1); _max_ms := greatest(_max_ms, _ms);
  _a := coalesce(_a, '{}'::uuid[]);
  _n := cardinality(_a);
  SELECT count(*) - count(DISTINCT x) INTO _dup FROM unnest(_a) x;
  IF _dup > 0 THEN RAISE EXCEPTION 'PROBE FAIL: % duplicate people in the list', _dup; END IF;

  SELECT count(*) INTO _bad FROM unnest(_a) s(id)
   WHERE s.id = _u
      OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = s.id AND r.role::text IN ('admin', 'judge'))
      OR EXISTS (SELECT 1 FROM public.friendships f
                  WHERE (f.requester_id = _u AND f.addressee_id = s.id) OR (f.addressee_id = _u AND f.requester_id = s.id))
      OR EXISTS (SELECT 1 FROM public.follows fo WHERE fo.follower_id = _u AND fo.following_id = s.id);
  IF _bad > 0 THEN RAISE EXCEPTION 'PROBE FAIL: % people in the list who must be left out', _bad; END IF;

  -- the two-argument form = today's date, nothing skipped
  SELECT array_agg(g.id ORDER BY g.ord) INTO _two
    FROM public.get_people_suggestions(_u, 12) WITH ORDINALITY AS g(id, full_name, avatar_url, custom_url, mutual_count, ord);
  SELECT array_agg(g.id ORDER BY g.ord) INTO _today
    FROM public.get_people_suggestions(_u, 12, current_date::text, '{}'::uuid[]) WITH ORDINALITY AS g(id, full_name, avatar_url, custom_url, mutual_count, ord);
  IF coalesce(_two, '{}') IS DISTINCT FROM coalesce(_today, '{}') THEN
    RAISE EXCEPTION 'PROBE FAIL: the two-argument form no longer equals today''s four-argument list';
  END IF;

  -- different seeds → different lists (only meaningful when more people exist than one list holds)
  IF _pool > 12 THEN
    FOR _i IN 2..6 LOOP
      SELECT array_agg(g.id ORDER BY g.ord) INTO _c
        FROM public.get_people_suggestions(_u, 12, 'probe-seed-' || _i, '{}'::uuid[]) WITH ORDINALITY AS g(id, full_name, avatar_url, custom_url, mutual_count, ord);
      IF _c IS DISTINCT FROM _a THEN _differs := true; EXIT; END IF;
    END LOOP;
    IF NOT _differs THEN RAISE EXCEPTION 'PROBE FAIL: five different seeds all gave the same list'; END IF;
  END IF;

  -- refresh 2 skips what refresh 1 showed
  _t0 := clock_timestamp();
  SELECT array_agg(g.id ORDER BY g.ord) INTO _b
    FROM public.get_people_suggestions(_u, 12, 'probe-seed-2', _a) WITH ORDINALITY AS g(id, full_name, avatar_url, custom_url, mutual_count, ord);
  _ms := round(extract(epoch FROM clock_timestamp() - _t0) * 1000, 1); _max_ms := greatest(_max_ms, _ms);
  _b := coalesce(_b, '{}'::uuid[]);
  SELECT count(*) INTO _overlap FROM unnest(_b) x WHERE x = ANY (_a);
  IF _pool >= 24 AND _overlap > 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: % people from refresh 1 came back on refresh 2 although % others were available', _overlap, _pool - _n;
  END IF;
  -- with too few others, the skipped people may come back — but only after every new name
  SELECT min(o) FILTER (WHERE x = ANY (_a)), max(o) FILTER (WHERE NOT (x = ANY (_a)))
    INTO _first_seen, _last_new
    FROM unnest(_b) WITH ORDINALITY AS t(x, o);
  IF _first_seen IS NOT NULL AND _last_new IS NOT NULL AND _first_seen < _last_new THEN
    RAISE EXCEPTION 'PROBE FAIL: a skipped person is placed before a new one';
  END IF;
  IF _n > 0 AND cardinality(_b) < least(_n, _pool) THEN
    RAISE EXCEPTION 'PROBE FAIL: skipping made the list shorter (% vs %)', cardinality(_b), _n;
  END IF;

  IF _max_ms > 3000 THEN RAISE EXCEPTION 'PROBE FAIL: a list took % ms (budget 3000)', _max_ms; END IF;

  RAISE NOTICE 'PROBE PASS: pool % (cap 30), refresh 1 = % people, refresh 2 = % people with % repeated, seeds differ = %, slowest % ms',
    _pool, _n, cardinality(_b), _overlap, _differs, _max_ms;
END
$p$;

ROLLBACK;
