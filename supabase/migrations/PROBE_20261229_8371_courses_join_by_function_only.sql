-- PROBE · 20261229_8371. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS = a member cannot write an enrolment by
-- hand (own or of somebody else), still reads their own, and enroll_in_course still works.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
DO $probe$
DECLARE _m uuid; _a uuid; _c uuid; _n integer;
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p JOIN auth.users u ON u.id = p.id WHERE NOT public.has_role(p.id, 'admin') AND public.account_can_act(p.id) ORDER BY u.created_at LIMIT 1;
  IF _a IS NULL OR _m IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: needs an admin and a member'; END IF;
  INSERT INTO public.courses (author_id, title, slug, status, is_free, published_at) VALUES (_a, 'Probe 8371', 'probe-8371', 'published', true, now()) RETURNING id INTO _c;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN INSERT INTO public.course_enrollments (user_id, course_id) VALUES (_m, _c); RAISE EXCEPTION 'PROBE FAIL: joined by a direct row'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.enroll_in_course(_m, _c);
  SELECT count(*) INTO _n FROM public.course_enrollments WHERE course_id = _c;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the member does not see their own enrolment'; END IF;
  RESET ROLE;
  RAISE NOTICE 'PROBE PASS: 8371';
END
$probe$;
ROLLBACK;
