-- PROBE · 20261229_8370. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS = one step saves the whole course, a deleted
-- lesson is gone, a correction keeps the date, a clash writes nothing, nobody joins without the rule or the money, right answers never
-- leave the database, quiz and homework finish a lesson only when met, a due course goes live once and tells nobody unless ticked.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
DO $probe$
DECLARE _a uuid; _m uuid; _o uuid; _c uuid; _r jsonb; _d jsonb; _seen timestamptz; _pub timestamptz; _n integer; _t text; _l uuid; _q uuid; _w uuid; _x uuid; _tok uuid; _s text;
  _doc jsonb := '{"course":{"title":"Probe 8370","slug":"probe-8370","description":"short","about":"<p>long</p>","learn":["one",""," two "],"category":"Portrait","is_free":true,"price":0,"pass_mark":50},
    "modules":[{"title":"M1","lessons":[{"title":"A","kind":"text","content":"<p>a</p>","free_sample":true},{"title":"B","kind":"quiz","quiz":[{"q":"1?","a":["x","y"],"ok":1},{"q":"2?","a":["x","y"],"ok":0}]}]},
               {"title":"M2","lessons":[{"title":"C","kind":"work","work":{"ask":"one lamp","photos":2,"days":7,"wall":true}}]}]}';
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id WHERE r.role = 'admin' ORDER BY u.created_at LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p JOIN auth.users u ON u.id = p.id WHERE NOT public.has_role(p.id, 'admin') AND NOT public.has_role(p.id, 'content_editor')
     AND public.account_can_act(p.id) AND NOT EXISTS (SELECT 1 FROM public.user_badges b WHERE b.user_id = p.id AND b.badge_type = 'verified') ORDER BY u.created_at LIMIT 1;
  SELECT p.id INTO _o FROM public.profiles p JOIN auth.users u ON u.id = p.id WHERE p.id NOT IN (_a, _m) AND NOT public.has_role(p.id, 'admin') AND NOT public.has_role(p.id, 'content_editor')
     AND public.account_can_act(p.id) ORDER BY u.created_at LIMIT 1;
  IF _a IS NULL OR _m IS NULL OR _o IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: needs an admin and two members'; END IF;

  -- a member can do nothing here
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  FOREACH _t IN ARRAY ARRAY['SELECT public.course_save(NULL, NULL, ''{}'', ''draft'')', 'SELECT public.admin_courses()', 'SELECT public.admin_courses_change(''[]'')', 'SELECT public.admin_course_labels(''[]'')'] LOOP
    BEGIN EXECUTE _t; RAISE EXCEPTION 'PROBE FAIL: a member ran %', _t; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;

  -- save: new, then a change that takes a lesson out
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _a, 'role', 'authenticated')::text, true);
  _r := public.course_save(NULL, NULL, _doc, 'draft'); _c := (_r ->> 'id')::uuid; _seen := (_r ->> 'updated_at')::timestamptz;
  _d := public.course_for_editor(_c);
  IF jsonb_array_length(_d -> 'modules') <> 2 OR _d -> 'course' -> 'learn' <> '["one","two"]' OR _d #>> '{modules,0,lessons,1,quiz,0,ok}' <> '1' THEN RAISE EXCEPTION 'PROBE FAIL: saved %', _d; END IF;
  _l := (_d #>> '{modules,0,lessons,0,id}')::uuid; _q := (_d #>> '{modules,0,lessons,1,id}')::uuid; _w := (_d #>> '{modules,1,lessons,0,id}')::uuid;
  IF (public.course_save(_c, _seen - interval '1 minute', _d, 'draft')) ->> 'clash' IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: wrote over a newer version'; END IF;
  UPDATE public.courses SET updated_at = now() - interval '1 hour' WHERE id = _c RETURNING updated_at INTO _seen;
  _r := public.course_save(_c, _seen, _d #- '{modules,0,lessons,0}', 'draft'); _seen := (_r ->> 'updated_at')::timestamptz;
  IF EXISTS (SELECT 1 FROM public.lessons WHERE id = _l) THEN RAISE EXCEPTION 'PROBE FAIL: a deleted lesson is still there'; END IF;
  IF jsonb_array_length(public.course_version_list(_c)) <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: versions %', jsonb_array_length(public.course_version_list(_c)); END IF;
  -- the earlier version brings it back under its own id
  _r := public.course_save(_c, _seen, public.course_version_list(_c) -> 0 -> 'doc', 'draft'); _seen := (_r ->> 'updated_at')::timestamptz;
  IF NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = _l AND sort_order = 1) THEN RAISE EXCEPTION 'PROBE FAIL: the version did not bring the lesson back'; END IF;

  -- private link: a draft, without the right answers
  _tok := public.course_share_draft(_c, true);
  _d := public.course_preview(_tok);
  IF _d #>> '{course,title}' <> 'Probe 8370' OR _d::text LIKE '%"ok"%' THEN RAISE EXCEPTION 'PROBE FAIL: preview %', _d; END IF;
  IF public.course_preview(gen_random_uuid()) IS NOT NULL OR public.course_preview(NULL) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a wrong token opens something'; END IF;

  -- a course that is not ready is refused; a planned one goes live once and tells nobody
  _d := public.course_for_editor(_c);
  BEGIN PERFORM public.course_save(_c, _seen, jsonb_set(_d, '{modules,0,lessons,0,title}', '""'), 'published'); RAISE EXCEPTION 'PROBE FAIL: published without a lesson name';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'PROBE%' THEN RAISE; END IF; END;
  _r := public.course_save(_c, _seen, _d, 'draft', now() - interval '1 minute');
  SELECT count(*) INTO _n FROM public.user_notifications;
  PERFORM public.course_publish_due();
  SELECT published_at, updated_at INTO _pub, _seen FROM public.courses WHERE id = _c AND status = 'published' AND publish_at IS NULL AND preview_token IS NULL;
  IF _pub IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: the due course is not live'; END IF;
  IF (SELECT count(*) FROM public.user_notifications) <> _n THEN RAISE EXCEPTION 'PROBE FAIL: members were told without the tick'; END IF;
  IF public.course_preview(_tok) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: the private link still works'; END IF;
  UPDATE public.courses SET published_at = _pub - interval '9 days' WHERE id = _c RETURNING published_at INTO _pub;
  _r := public.course_save(_c, _seen, jsonb_set(jsonb_set(_d, '{course,slug}', '"other"'), '{course,title}', '"Probe two"'), 'published');
  IF (_r ->> 'published_at')::timestamptz <> _pub OR _r ->> 'slug' <> 'probe-8370' THEN RAISE EXCEPTION 'PROBE FAIL: a correction moved the date or the address: %', _r; END IF;

  -- joining: closed for others, offer price, no direct row
  PERFORM public.admin_courses_change(jsonb_build_array(jsonb_build_object('id', _c, 'price', 40)));
  UPDATE public.courses SET who = 'selected', sale_price = 30, sale_until = (now() AT TIME ZONE 'Asia/Kolkata')::date WHERE id = _c;
  IF public.course_price_now(false, 40, 30, (now() AT TIME ZONE 'Asia/Kolkata')::date) <> 30 OR public.course_price_now(false, 40, 30, (now() AT TIME ZONE 'Asia/Kolkata')::date - 1) <> 40
     OR public.course_price_now(true, 40, 30, NULL) <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: price now'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.enroll_in_course(_m, _c); RAISE EXCEPTION 'PROBE FAIL: joined a closed course';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%not open for you%' THEN RAISE; END IF; END;
  IF (public.course_lesson(_q)) ->> 'closed' IS DISTINCT FROM 'join' THEN RAISE EXCEPTION 'PROBE FAIL: a paid lesson is open'; END IF;
  IF (public.course_lesson(_l)) ->> 'content' <> '<p>a</p>' THEN RAISE EXCEPTION 'PROBE FAIL: the free sample is closed'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN INSERT INTO public.course_enrollments (user_id, course_id) VALUES (_m, _c); RAISE EXCEPTION 'PROBE FAIL: joined by a direct row'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.lesson_quiz; RAISE EXCEPTION 'PROBE FAIL: a member reads the right answers'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM kind, minutes, free_sample FROM public.lessons LIMIT 1; PERFORM name FROM public.course_labels;
  RESET ROLE;
  UPDATE public.courses SET who = 'everyone', is_free = true, price = 0, sale_price = NULL WHERE id = _c;
  PERFORM public.enroll_in_course(_m, _c);

  -- one lesson a day: the second one is still closed
  UPDATE public.courses SET drip = 'lesson_day' WHERE id = _c;
  _s := public.course_lesson(_q) ->> 'closed';
  IF _s IS NULL OR _s::timestamptz < now() + interval '23 hours' THEN RAISE EXCEPTION 'PROBE FAIL: drip %', _s; END IF;
  UPDATE public.courses SET drip = 'none' WHERE id = _c;

  -- off the site: the member who joined keeps it, a stranger does not
  UPDATE public.courses SET status = 'draft' WHERE id = _c;
  SET LOCAL ROLE authenticated;
  IF public.course_lesson(_q) -> 'closed' IS NOT NULL OR public.course_lesson(_q) IS NULL OR (SELECT count(*) FROM public.courses WHERE id = _c) <> 1
     OR (SELECT count(*) FROM public.lessons WHERE course_id = _c) <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: a member lost the course they joined'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _o, 'role', 'authenticated')::text, true);
  IF public.course_lesson(_q) IS NOT NULL OR (SELECT count(*) FROM public.courses WHERE id = _c) <> 0 OR (SELECT count(*) FROM public.lessons WHERE course_id = _c) <> 0
     THEN RAISE EXCEPTION 'PROBE FAIL: a stranger reads a course that is off the site'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  UPDATE public.courses SET status = 'published' WHERE id = _c;

  -- quiz
  _d := public.course_lesson(_q);
  IF _d -> 'quiz' -> 0 ? 'ok' OR jsonb_array_length(_d -> 'quiz') <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: quiz answers %', _d -> 'quiz'; END IF;
  BEGIN INSERT INTO public.lesson_progress (user_id, lesson_id, completed) VALUES (_m, _q, true); RAISE EXCEPTION 'PROBE FAIL: quiz ticked off by hand';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'PROBE%' THEN RAISE; END IF; END;
  _r := public.course_quiz_answer(_q, ARRAY[0, 1]);
  IF _r ->> 'score' <> '0' OR (_r ->> 'passed')::boolean THEN RAISE EXCEPTION 'PROBE FAIL: quiz %', _r; END IF;
  _r := public.course_quiz_answer(_q, ARRAY[1, 1]);
  IF _r ->> 'score' <> '50' OR NOT (_r ->> 'passed')::boolean OR _r -> 'right' <> '[true, false]' THEN RAISE EXCEPTION 'PROBE FAIL: quiz %', _r; END IF;
  INSERT INTO public.lesson_progress (user_id, lesson_id, completed, completed_at) VALUES (_m, _l, true, now());

  -- homework: photo must exist, one at a time, "again" and "yes", the wall only after sending
  BEGIN PERFORM public.course_homework_send(_w, ARRAY[_m || '/none.webp']); RAISE EXCEPTION 'PROBE FAIL: homework without a photo';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'PROBE%' THEN RAISE; END IF; END;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('course-homework', _m || '/a.webp'), ('course-homework', _o || '/b.webp');
  _x := public.course_homework_send(_w, ARRAY[_m || '/a.webp'], 'hello');
  IF NOT public.course_homework_visible(_m || '/a.webp') OR public.course_homework_visible(_o || '/b.webp') THEN RAISE EXCEPTION 'PROBE FAIL: homework photo rule'; END IF;
  IF public.course_mine(_c) <> jsonb_build_object('may_join', true, 'homework', jsonb_build_object(_w, 'waiting')) THEN RAISE EXCEPTION 'PROBE FAIL: mine %', public.course_mine(_c); END IF;
  BEGIN PERFORM public.course_homework_answer(_x, true); RAISE EXCEPTION 'PROBE FAIL: a member accepts homework'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.issue_course_completion_certificate(_c); RAISE EXCEPTION 'PROBE FAIL: certificate too early';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'PROBE%' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _o, 'role', 'authenticated')::text, true);
  IF public.course_homework_visible(_m || '/a.webp') THEN RAISE EXCEPTION 'PROBE FAIL: a stranger sees homework'; END IF;
  PERFORM public.enroll_in_course(_o, _c); PERFORM public.course_homework_send(_w, ARRAY[_o || '/b.webp']);
  IF NOT public.course_homework_visible(_m || '/a.webp') OR public.course_lesson(_w) #>> '{wall,0,user_id}' <> _m::text THEN RAISE EXCEPTION 'PROBE FAIL: the wall is empty after sending'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _a, 'role', 'authenticated')::text, true);
  _d := public.admin_course_desk(_c);
  IF jsonb_array_length(_d -> 'homework') <> 2 OR jsonb_array_length(_d -> 'people') <> 2 OR _d #>> '{stops,0,count}' <> '1' THEN RAISE EXCEPTION 'PROBE FAIL: desk %', _d; END IF;
  SELECT x INTO _r FROM jsonb_array_elements(public.admin_courses() -> 'courses') x WHERE x ->> 'id' = _c::text;
  IF _r ->> 'joined' <> '2' OR _r ->> 'finished' <> '0' OR _r ->> 'waiting' <> '2' OR _r ->> 'lessons' <> '3' THEN RAISE EXCEPTION 'PROBE FAIL: list %', _r; END IF;
  PERFORM public.course_homework_answer(_x, true, 'Good light.');
  IF NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE user_id = _m AND type = 'course_homework_answered' AND reference_id::text = _c::text) THEN RAISE EXCEPTION 'PROBE FAIL: the member is not told'; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _m, 'role', 'authenticated')::text, true);
  UPDATE public.courses SET certificate = false WHERE id = _c;
  BEGIN PERFORM public.issue_course_completion_certificate(_c); RAISE EXCEPTION 'PROBE FAIL: certificate of a course without one';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'PROBE%' THEN RAISE; END IF; END;
  UPDATE public.courses SET certificate = true WHERE id = _c;
  IF public.issue_course_completion_certificate(_c) IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: no certificate'; END IF;

  -- copy, labels
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _a, 'role', 'authenticated')::text, true);
  _x := public.admin_course_copy(_c);
  IF (SELECT count(*) FROM public.lessons WHERE course_id = _x) <> 3 OR (SELECT status FROM public.courses WHERE id = _x) <> 'draft' OR (SELECT count(*) FROM public.lesson_quiz q JOIN public.lessons l ON l.id = q.lesson_id WHERE l.course_id = _x) <> 1
    THEN RAISE EXCEPTION 'PROBE FAIL: copy'; END IF;
  PERFORM public.admin_courses_change(jsonb_build_array(jsonb_build_object('id', _x, 'labels', jsonb_build_array('Most Demand', 'Few Seats Left', 'Old one'))));
  PERFORM public.admin_course_labels((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', CASE name WHEN 'Most Demand' THEN 'Best loved' ELSE name END, 'colour', colour) ORDER BY ord) FROM public.course_labels WHERE name <> 'Few Seats Left'));
  IF (SELECT labels FROM public.courses WHERE id = _x) <> ARRAY['Best loved', 'Old one'] THEN RAISE EXCEPTION 'PROBE FAIL: labels %', (SELECT labels FROM public.courses WHERE id = _x); END IF;

  -- rights
  FOREACH _t IN ARRAY ARRAY['lesson_quiz', 'lesson_quiz_results', 'course_homework', 'course_allowed', 'course_versions'] LOOP
    IF has_table_privilege('authenticated', 'public.' || _t, 'SELECT, INSERT, UPDATE, DELETE') OR has_table_privilege('anon', 'public.' || _t, 'SELECT') THEN RAISE EXCEPTION 'PROBE FAIL: % is open', _t; END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['course_doc(uuid)', 'course_write(uuid, jsonb, boolean)', 'course_publish_due(jsonb)', 'course_lesson_access(uuid, uuid)', 'course_not_ready(uuid)'] LOOP
    IF has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') OR has_function_privilege('anon', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: % is callable', _t; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.admin_courses()', 'EXECUTE') OR NOT has_function_privilege('anon', 'public.course_lesson(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: function rights'; END IF;
  IF (SELECT count(*) FROM storage.buckets WHERE id IN ('course-files', 'course-homework') AND NOT public) <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: buckets'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'course-publish-due' AND enabled) THEN RAISE EXCEPTION 'PROBE FAIL: the timer is not registered'; END IF;
  RAISE NOTICE 'courses here: %', (SELECT string_agg(c.status || ' ' || c.title || ' (' || (SELECT count(*) FROM public.lessons l WHERE l.course_id = c.id) || ')', '; ') FROM public.courses c WHERE c.id NOT IN (_c, _x));
  RAISE NOTICE 'PROBE PASS: 8370';
END
$probe$;
ROLLBACK;
