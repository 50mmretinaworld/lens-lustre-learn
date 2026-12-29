-- PROBE · 20261229_8372. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS = a copy has an address made of its name,
-- a name without latin letters still gives one, and a member cannot copy.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
DO $probe$
DECLARE _m uuid; _a uuid; _c uuid; _s text;
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text IN ('admin', 'content_editor')) LIMIT 1;
  INSERT INTO public.courses (author_id, title, slug, status) VALUES (_a, 'Probe: Light & Shadow!', 'probe-8372', 'draft') RETURNING id INTO _c;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _a, 'role', 'authenticated')::text, true);
  SELECT c.slug INTO _s FROM public.courses c WHERE c.id = public.admin_course_copy(_c);
  IF _s !~ '^probe-light-shadow-copy-[0-9a-f]{8}$' THEN RAISE EXCEPTION 'PROBE FAIL: the address of the copy is %', _s; END IF;
  UPDATE public.courses SET title = 'আলো' WHERE id = _c;
  SELECT c.slug INTO _s FROM public.courses c WHERE c.id = public.admin_course_copy(_c);
  IF _s !~ '^copy-[0-9a-f]{8}$' THEN RAISE EXCEPTION 'PROBE FAIL: the address of a copy without latin letters is %', _s; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.admin_course_copy(_c); RAISE EXCEPTION 'PROBE FAIL: a member copied a course'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PROBE PASS: 8372';
END
$probe$;
ROLLBACK;
