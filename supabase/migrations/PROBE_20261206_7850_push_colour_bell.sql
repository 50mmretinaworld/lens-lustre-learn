-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261206_7850 — push colours + admin push in the bell. One transaction, ROLLBACK.
-- Before 7850: FAIL (column missing). After: PASS.
--   C1  columns + rule: '' / null → NULL, '#22C55E' → '#22c55e', 'green' / '#12345' / 7 refused
--   C2  save as admin stores both colours; the drafts list returns them; "" clears; members locked out
--   C3  claim of a push to ONE member writes exactly one bell row for that member:
--       type admin_push, broadcast_id set, email_sent true (no e-mail), and no push queued for it
--   C4  that member's bell returns the row with title_color, body_color and link
--   C4b so does the history list (get_my_notifications_grouped), as its own line; members keep EXECUTE
--   C5  only the three checked triggers sit on user_notifications; anon cannot call the colour rule
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  _admin uuid; _member uuid; _id bigint; _s text; _n int; _bad text; _q0 bigint; _q1 bigint;
  _r record;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  RAISE NOTICE '7850 PROBE lane %', current_setting('p32.lane', true);

  -- C1
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_broadcasts' AND column_name = 'title_color') THEN
    RAISE EXCEPTION '7850 PROBE FAIL: push_broadcasts.title_color missing — 7850 not applied';
  END IF;
  IF public.push_colour_check(NULL) IS NOT NULL OR public.push_colour_check('""') IS NOT NULL THEN
    _fail := array_append(_fail, 'C1 empty is not "normal colour"');
  END IF;
  IF public.push_colour_check('"#22C55E"') IS DISTINCT FROM '#22c55e' THEN
    _fail := array_append(_fail, 'C1 #22C55E not stored as #22c55e');
  END IF;
  FOREACH _bad IN ARRAY ARRAY['"green"', '"#12345"', '"#1234567"', '7', '"javascript:x"'] LOOP
    BEGIN
      _s := public.push_colour_check(_bad::jsonb);
      _fail := array_append(_fail, ('C1 accepted ' || _bad));
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;

  -- C2
  SELECT r.user_id INTO _admin FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id WHERE r.role::text = 'admin' ORDER BY r.user_id LIMIT 1;
  SELECT p.id INTO _member FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT public.has_role(p.id, 'admin'::public.app_role)
     AND EXISTS (SELECT 1 FROM public.push_audience_members(jsonb_build_object('kind', 'members', 'ids', jsonb_build_array(p.id))) a WHERE a.eligible)
   ORDER BY p.created_at LIMIT 1;
  IF _admin IS NULL OR _member IS NULL THEN RAISE EXCEPTION '7850 PROBE FAIL: need one admin and one eligible member'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  _id := public.admin_push_broadcast_save(NULL, jsonb_build_object('title', 'Probe 7850 {name}', 'body', 'colour body',
           'link', '/competitions', 'audience', jsonb_build_object('kind', 'members', 'ids', jsonb_build_array(_member)),
           'title_color', '#22C55E', 'body_color', '#facc15'));
  SELECT count(*) INTO _n FROM public.admin_push_broadcasts('drafts', 200, 0) l
   WHERE l.id = _id AND l.title_color = '#22c55e' AND l.body_color = '#facc15';
  IF _n <> 1 THEN _fail := array_append(_fail, 'C2 drafts list does not return the two colours'); END IF;
  PERFORM public.admin_push_broadcast_save(_id, jsonb_build_object('title', 'Probe 7850 {name}', 'body', 'colour body',
           'link', '/competitions', 'audience', jsonb_build_object('kind', 'members', 'ids', jsonb_build_array(_member)),
           'title_color', '', 'body_color', '#facc15'));
  IF (SELECT title_color FROM public.push_broadcasts WHERE id = _id) IS NOT NULL THEN _fail := array_append(_fail, 'C2 "" did not clear the headline colour'); END IF;
  PERFORM public.admin_push_broadcast_save(_id, jsonb_build_object('title', 'Probe 7850 {name}', 'body', 'colour body',
           'link', '/competitions', 'audience', jsonb_build_object('kind', 'members', 'ids', jsonb_build_array(_member)),
           'title_color', '#22c55e', 'body_color', '#facc15'));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _member, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _member::text, true);
  BEGIN
    PERFORM public.admin_push_broadcast_save(NULL, jsonb_build_object('title', 'x', 'title_color', '#000000'));
    _fail := array_append(_fail, 'C2 a member saved a push');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  -- C3 (as the owner, like the send function's service role)
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE public.push_broadcasts SET status = 'scheduled', scheduled_at = now() WHERE id = _id;
  SELECT count(*) INTO _q0 FROM net.http_request_queue;
  IF NOT public.push_broadcast_claim(_id) THEN _fail := array_append(_fail, 'C3 claim returned false'); END IF;
  SELECT count(*) INTO _q1 FROM net.http_request_queue;
  SELECT count(*) INTO _n FROM public.user_notifications WHERE broadcast_id = _id;
  IF _n <> 1 THEN _fail := array_append(_fail, ('C3 bell rows for a one-member push: ' || _n)); END IF;
  SELECT count(*) INTO _n FROM public.user_notifications
   WHERE broadcast_id = _id AND user_id = _member AND type = 'admin_push' AND email_sent AND title = 'Probe 7850 {name}';
  IF _n <> 1 THEN _fail := array_append(_fail, 'C3 bell row wrong (member / type / email_sent / title)'); END IF;
  IF _q1 <> _q0 THEN _fail := array_append(_fail, ('C3 the bell row queued ' || (_q1 - _q0) || ' web call(s) — a second push?')); END IF;

  -- C4
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _member, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _member::text, true);
  SELECT * INTO _r FROM public.get_my_unread_notifications_grouped(100, '{}') g WHERE g.type = 'admin_push' AND g.title = 'Probe 7850 {name}';
  IF _r IS NULL THEN
    _fail := array_append(_fail, 'C4 the member''s bell does not show the push');
  ELSIF _r.title_color IS DISTINCT FROM '#22c55e' OR _r.body_color IS DISTINCT FROM '#facc15' OR _r.link IS DISTINCT FROM '/competitions' THEN
    _fail := array_append(_fail, 'C4 bell colours / link wrong');
  END IF;
  -- C4b the history list (what the bell panel + /notifications draw with the centre on)
  _r := NULL;
  SELECT * INTO _r FROM public.get_my_notifications_grouped(100, NULL) g WHERE g.type = 'admin_push' AND g.title = 'Probe 7850 {name}';
  IF _r IS NULL THEN
    _fail := array_append(_fail, 'C4b the member''s history list does not show the push');
  ELSIF _r.title_color IS DISTINCT FROM '#22c55e' OR _r.body_color IS DISTINCT FROM '#facc15' OR _r.link IS DISTINCT FROM '/competitions' OR _r.event_count <> 1 THEN
    _fail := array_append(_fail, 'C4b history colours / link / own line wrong');
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_my_notifications_grouped(integer,timestamp with time zone)', 'EXECUTE') THEN
    _fail := array_append(_fail, 'C4b members lost EXECUTE on the history list');
  END IF;

  -- C5
  SELECT count(*) INTO _n FROM pg_trigger t
   WHERE t.tgrelid = 'public.user_notifications'::regclass AND NOT t.tgisinternal
     AND t.tgname NOT IN ('aaa_notification_centre_gate', 'trg_send_notification_email', 'trg_push_on_notification');
  IF _n > 0 THEN _fail := array_append(_fail, ('C5 unchecked trigger(s) on user_notifications: ' || _n)); END IF;
  IF has_function_privilege('anon', 'public.push_colour_check(jsonb)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.push_colour_check(jsonb)', 'EXECUTE') THEN
    _fail := array_append(_fail, 'C5 push_colour_check callable by anon/authenticated');
  END IF;
  IF has_function_privilege('anon', 'public.get_my_unread_notifications_grouped(integer,text[])', 'EXECUTE') THEN
    _fail := array_append(_fail, 'C5 anon can call the bell');
  END IF;

  IF array_length(_fail, 1) > 0 THEN
    RAISE EXCEPTION '7850 PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE '7850 PROBE PASS — colours stored + listed; one bell row per member, no e-mail, no second push; bell returns colours + link';
END
$p$;

ROLLBACK;
