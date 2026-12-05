-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7840 — sticky admin push. One transaction, ROLLBACK.
-- Before 7840: FAIL (column missing). After: PASS.
--   S1  column + rule exist; the rule: empty/0/false → NULL, 1..168 kept, 0.5 / 169 / "abc" refused
--   S2  save as admin: a draft with sticky_hours 24 stores 24; editing it to "" stores NULL
--   S3  the list returns sticky_hours; a member cannot call the list or save
--   S4  a reminder spawned from a sticky push is a normal push (sticky_hours NULL)
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  _admin uuid; _member uuid; _id bigint; _v smallint; _n int; _bad text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  RAISE NOTICE '7840 PROBE lane %', current_setting('p32.lane', true);

  -- S1
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_broadcasts' AND column_name = 'sticky_hours') THEN
    RAISE EXCEPTION '7840 PROBE FAIL: push_broadcasts.sticky_hours missing — 7840 not applied';
  END IF;
  IF public.push_sticky_check(NULL) IS NOT NULL OR public.push_sticky_check('""') IS NOT NULL
     OR public.push_sticky_check('0') IS NOT NULL OR public.push_sticky_check('false') IS NOT NULL THEN
    _fail := array_append(_fail, 'S1 empty / 0 / false is not "not sticky"');
  END IF;
  IF public.push_sticky_check('1') <> 1 OR public.push_sticky_check('168') <> 168 OR public.push_sticky_check('"24"') <> 24 THEN
    _fail := array_append(_fail, 'S1 1 / 168 / "24" not kept');
  END IF;
  FOREACH _bad IN ARRAY ARRAY['0.5', '169', '-3', '"abc"', '[1]'] LOOP
    BEGIN
      _v := public.push_sticky_check(_bad::jsonb);
      _fail := array_append(_fail, ('S1 accepted ' || _bad));
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;

  -- S2
  SELECT r.user_id INTO _admin FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id WHERE r.role::text = 'admin' ORDER BY r.user_id LIMIT 1;
  SELECT p.id INTO _member FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT public.has_role(p.id, 'admin'::public.app_role) ORDER BY p.created_at LIMIT 1;
  IF _admin IS NULL OR _member IS NULL THEN RAISE EXCEPTION '7840 PROBE FAIL: need one admin and one member'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  _id := public.admin_push_broadcast_save(NULL, jsonb_build_object('title', 'Probe 7840 sticky', 'body', 'x',
           'audience', '{"kind":"all"}'::jsonb, 'sticky_hours', 24));
  IF (SELECT sticky_hours FROM public.push_broadcasts WHERE id = _id) IS DISTINCT FROM 24 THEN _fail := array_append(_fail, 'S2 new draft did not store 24'); END IF;

  -- S3 (while sticky)
  SELECT count(*) INTO _n FROM public.admin_push_broadcasts('drafts', 200, 0) l WHERE l.id = _id AND l.sticky_hours = 24;
  IF _n <> 1 THEN _fail := array_append(_fail, 'S3 the drafts list does not return sticky_hours 24'); END IF;

  PERFORM public.admin_push_broadcast_save(_id, jsonb_build_object('title', 'Probe 7840 sticky', 'body', 'x',
           'audience', '{"kind":"all"}'::jsonb, 'sticky_hours', ''));
  IF (SELECT sticky_hours FROM public.push_broadcasts WHERE id = _id) IS NOT NULL THEN _fail := array_append(_fail, 'S2 edit to "" did not clear it'); END IF;
  -- an old admin page (no sticky key) saves a normal push
  PERFORM public.admin_push_broadcast_save(_id, jsonb_build_object('title', 'Probe 7840 sticky', 'body', 'x', 'audience', '{"kind":"all"}'::jsonb));
  IF (SELECT sticky_hours FROM public.push_broadcasts WHERE id = _id) IS NOT NULL THEN _fail := array_append(_fail, 'S2 save without the key is not a normal push'); END IF;
  BEGIN
    PERFORM public.admin_push_broadcast_save(_id, jsonb_build_object('title', 'Probe 7840 sticky', 'audience', '{"kind":"all"}'::jsonb, 'sticky_hours', 500));
    _fail := array_append(_fail, 'S2 500 hours accepted');
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _member, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _member::text, true);
  BEGIN
    PERFORM public.admin_push_broadcasts('drafts', 10, 0);
    _fail := array_append(_fail, 'S3 a member listed drafts');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    PERFORM public.admin_push_broadcast_save(NULL, jsonb_build_object('title', 'x', 'sticky_hours', 2));
    _fail := array_append(_fail, 'S3 a member saved a push');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  IF has_function_privilege('anon', 'public.push_sticky_check(jsonb)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.push_sticky_check(jsonb)', 'EXECUTE') THEN
    _fail := array_append(_fail, 'S3 push_sticky_check callable by anon/authenticated');
  END IF;

  -- S4 the reminder insert in push_broadcast_spawn_reminder names its columns: sticky_hours stays NULL
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.push_broadcast_spawn_reminder()'::regprocedure) LIKE '%sticky%' THEN
    _fail := array_append(_fail, 'S4 reminder copies sticky (not intended)');
  END IF;

  IF array_length(_fail, 1) > 0 THEN
    RAISE EXCEPTION '7840 PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE '7840 PROBE PASS — sticky hours stored, listed, cleared; bad values refused; members locked out';
END
$p$;

ROLLBACK;
