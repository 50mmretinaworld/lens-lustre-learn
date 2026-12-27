-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261227_8130 admin work desk. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS =
--   · grants: no API role reads the new tables; a member and a visitor are refused by every admin call;
--   · two members report one post → ONE open case with 2 people, ONE unread alert; the reports survive the post's removal;
--   · a decision without a reason is refused; a second decision is refused; hide puts the privacy away and back;
--   · a comment, an automatic, a chat and a member report arrive; a chat report closed in Messages closes its case;
--   · automatic hiding is OFF, and when switched on hides at the number, counting only accounts older than 7 days;
--   · a member may report a member once a week and five a day, never themself; warn and suspend work, an admin is refused;
--   · numbers count the open cases; alert choices are saved; a push job is made for an admin, and one only for a quiet night.
-- People and posts are made inside this transaction and rolled back. Prints counts only.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '120s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

CREATE FUNCTION pg_temp.as_user(_u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', CASE WHEN _u IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', _u, 'role', 'authenticated')::text END, true),
         set_config('request.jwt.claim.sub', coalesce(_u::text, ''), true);
$f$;
CREATE FUNCTION pg_temp.expect(_sql text, _code text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE _e text;
BEGIN
  BEGIN EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF _e LIKE '%' || _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 110), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 110), _code;
END
$f$;
CREATE FUNCTION pg_temp.ok(_b boolean, _what text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN IF _b IS DISTINCT FROM true THEN RAISE EXCEPTION 'PROBE FAIL: %', _what; END IF; END
$f$;
CREATE FUNCTION pg_temp.person(_name text, _age interval) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
  VALUES (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'probe8130-' || _id || '@example.invalid', '', now(), now() - _age, now(),
          '{}'::jsonb, jsonb_build_object('full_name', _name));
  INSERT INTO public.profiles (id, full_name) VALUES (_id, _name) ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
  RETURN _id;
END
$f$;

DO $probe$
DECLARE
  _t text; _admin uuid; _a uuid; _b uuid; _c uuid; _new uuid; _v uuid[] := '{}'; _post uuid; _post2 uuid; _com uuid; _case uuid; _case2 uuid;
  _j jsonb; _n bigint; _jobs bigint; _priv text; _conv uuid; _i integer; _now time := (now() AT TIME ZONE 'Asia/Kolkata')::time;
BEGIN
  FOREACH _t IN ARRAY ARRAY['member_reports', 'admin_report_cases', 'admin_report_items', 'post_hides', 'moderation_settings', 'admin_alert_prefs'] LOOP
    PERFORM pg_temp.ok(NOT has_table_privilege('authenticated', 'public.' || _t, 'SELECT') AND NOT has_table_privilege('anon', 'public.' || _t, 'SELECT'), _t || ' is readable');
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['admin_work_counts()', 'admin_report_case(uuid)', 'admin_report_cases_list(text,text,integer,integer)', 'admin_report_decide(uuid,text,text,integer,boolean)',
      'admin_report_undo(uuid)', 'admin_alert_settings()', 'admin_alert_settings_save(text[],boolean,time,time)', 'admin_auto_hide_save(boolean,integer)', 'member_report(uuid,text,text)'] LOOP
    PERFORM pg_temp.ok(NOT has_function_privilege('anon', 'public.' || _t, 'EXECUTE') AND has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE'), 'grants of ' || _t);
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['report_case_add(text,text,uuid,uuid,jsonb,text,text,uuid,text,text,timestamptz,boolean)', 'post_hide_set(uuid,boolean,boolean,uuid)', 'admin_alert_push(uuid,text)', 'admin_alert(text,uuid,text,text)'] LOOP
    PERFORM pg_temp.ok(NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE'), _t || ' is callable by a member');
  END LOOP;

  _a := pg_temp.person('Probe Author', '60 days'); _b := pg_temp.person('Probe Reporter', '60 days'); _c := pg_temp.person('Probe Second', '60 days');
  _new := pg_temp.person('Probe Newcomer', '1 day');
  _admin := pg_temp.person('Probe Admin', '60 days'); INSERT INTO public.user_roles (user_id, role) VALUES (_admin, 'admin');
  PERFORM pg_temp.as_user(_a);
  INSERT INTO public.posts (user_id, content, privacy) VALUES (_a, 'Probe 8130 first post', 'friends') RETURNING id INTO _post;
  PERFORM pg_temp.as_user(NULL);
  INSERT INTO public.posts (user_id, content, privacy) VALUES (_a, 'Probe 8130 second post', 'public') RETURNING id INTO _post2;

  -- members and visitors are refused
  PERFORM pg_temp.as_user(_b);
  PERFORM pg_temp.expect('SELECT public.admin_work_counts()', 'DESK-001');
  PERFORM pg_temp.expect('SELECT public.admin_report_cases_list()', 'DESK-001');
  PERFORM pg_temp.expect('SELECT public.admin_auto_hide_save(true, 3)', 'DESK-001');

  -- two reports, one case, one alert
  INSERT INTO public.admin_alert_prefs (user_id, groups, quiet_on) VALUES (_admin, ARRAY['reports'], false);
  SELECT count(*) INTO _jobs FROM public.jobs WHERE payload ->> 'user_id' = _admin::text;
  INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _b, 'Spam');
  PERFORM pg_temp.as_user(_c);
  INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _c, 'Hate Speech');
  SELECT id INTO _case FROM public.admin_report_cases WHERE target_id = _post AND status = 'open' AND people = 2 AND snap ->> 'text' = 'Probe 8130 first post' AND member_id = _a;
  PERFORM pg_temp.ok(_case IS NOT NULL, 'two reports did not make one case with 2 people');
  SELECT count(*) INTO _n FROM public.admin_notifications WHERE reference_id = _case AND NOT is_read AND type = 'post_report' AND title LIKE '2 people%';
  PERFORM pg_temp.ok(_n = 1, 'alerts for one case: ' || _n);
  IF coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine_push'), false) AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false) THEN
    SELECT count(*) - _jobs INTO _n FROM public.jobs WHERE payload ->> 'user_id' = _admin::text;
    PERFORM pg_temp.ok(_n = 1, 'push jobs for two reports of one post: ' || _n);
    UPDATE public.admin_alert_prefs SET quiet_on = true, quiet_from = _now - interval '1 hour', quiet_to = _now + interval '1 hour' WHERE user_id = _admin;
    PERFORM public.admin_alert('post_report', gen_random_uuid(), 'Probe night 1', 'x'); PERFORM public.admin_alert('post_report', gen_random_uuid(), 'Probe night 2', 'x');
    SELECT count(*) - _jobs INTO _n FROM public.jobs WHERE payload ->> 'user_id' = _admin::text;
    PERFORM pg_temp.ok(_n = 2, 'quiet hours: expected one waiting push, total ' || _n);
    PERFORM pg_temp.ok((SELECT run_at > now() FROM public.jobs WHERE idempotency_key LIKE 'admin-quiet:' || _admin || '%'), 'the quiet push does not wait');
  ELSE RAISE NOTICE 'push part skipped: the push switch is off on this lane'; END IF;

  -- decisions
  PERFORM pg_temp.as_user(_admin);
  _j := public.admin_report_cases_list('open', 'post', 100, 0);
  PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(_j -> 'rows') r WHERE r ->> 'id' = _case::text AND (r ->> 'exists')::boolean), 'the case is not in the list');
  PERFORM pg_temp.ok(jsonb_array_length(public.admin_report_case(_case) -> 'reports') = 2, 'the case does not show both reports');
  PERFORM pg_temp.ok((SELECT (x ->> 'n')::int >= 1 FROM jsonb_array_elements(public.admin_work_counts()) x WHERE x ->> 'key' = 'reports'), 'no number for reports');
  PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''remove'', '' '')', _case), 'DESK-006');
  PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''burn'', ''because'')', _case), 'DESK-005');
  PERFORM public.admin_report_decide(_case, 'hide', 'Probe: hide it');
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'private', 'hidden post has privacy ' || _priv);
  PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''keep'', ''again'')', _case), 'DESK-003');
  PERFORM public.admin_report_undo(_case);
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'friends', 'shown post has privacy ' || _priv);
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.admin_notifications WHERE reference_id = _case AND NOT is_read), 'the alert stayed unread after the decision');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.user_notifications WHERE type = 'report_checked' AND user_id IN (_b, _c)) = 2, 'the reporters were not thanked');

  -- the case outlives the post
  PERFORM pg_temp.as_user(_b); INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post2, _b, 'Violence');
  SELECT id INTO _case2 FROM public.admin_report_cases WHERE target_id = _post2 AND status = 'open';
  PERFORM pg_temp.as_user(_admin); PERFORM public.admin_report_decide(_case2, 'remove', 'Probe: remove it');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.posts WHERE id = _post2), 'the post is still there');
  PERFORM pg_temp.ok((SELECT status = 'done' AND decision = 'remove' AND decided_by = _admin AND decision_reason = 'Probe: remove it' FROM public.admin_report_cases WHERE id = _case2)
    AND (SELECT count(*) FROM public.admin_report_items WHERE case_id = _case2) = 1, 'the case or its report went away with the post');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.admin_report_cases WHERE photo_url IS DISTINCT FROM snap ->> 'large' OR thumb_url IS DISTINCT FROM snap ->> 'photo'), 'the kept photo is not named in a column');

  -- comment
  PERFORM pg_temp.as_user(_a); INSERT INTO public.post_comments (post_id, user_id, content) VALUES (_post, _a, 'Lovely light in this frame') RETURNING id INTO _com;
  PERFORM pg_temp.as_user(_b); INSERT INTO public.comment_reports (post_comment_id, reporter_id, reason) VALUES (_com, _b, 'Abusive');
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'post_comment:' || _com AND snap ->> 'text' = 'Lovely light in this frame' AND snap ->> 'post_id' = _post::text;
  PERFORM pg_temp.ok(_case IS NOT NULL, 'the comment report did not arrive');
  -- the automatic check writes under an id that is no member (moderate-comment)
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.sub', '', true);
  INSERT INTO public.comment_reports (post_comment_id, reporter_id, reason, source) VALUES (_com, '00000000-0000-0000-0000-000000000001', 'ai_flag', 'ai');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.admin_report_items WHERE case_id = _case) = 2 AND EXISTS (SELECT 1 FROM public.admin_report_items
    WHERE case_id = _case AND reporter_id IS NULL AND reason = 'Flagged by the automatic check'), 'the automatic report did not arrive');
  PERFORM pg_temp.as_user(_admin); PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''hide'', ''because'')', _case), 'DESK-005');
  PERFORM public.admin_report_decide(_case, 'remove', 'Probe: rude');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.post_comments WHERE id = _com), 'the comment is still there');
  -- a photo comment the word filter holds back arrives, and "keep" shows it again
  PERFORM pg_temp.as_user(_a); INSERT INTO public.image_comments (image_type, image_id, user_id, content) VALUES ('portfolio', gen_random_uuid(), _a, 'Probe held comment') RETURNING id INTO _com;
  UPDATE public.image_comments SET is_flagged = true, flag_reason = 'probe' WHERE id = _com AND NOT is_flagged;
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'image_comment:' || _com AND status = 'open' AND people = 1;
  PERFORM pg_temp.ok(_case IS NOT NULL, 'the comment held back by the word filter did not arrive');
  PERFORM pg_temp.as_user(_admin); PERFORM public.admin_report_decide(_case, 'keep', 'Probe: harmless');
  PERFORM pg_temp.ok((SELECT NOT is_flagged FROM public.image_comments WHERE id = _com), 'a kept comment stayed hidden');

  -- chat: closed on its own page
  INSERT INTO public.conversations (kind, title, created_by) VALUES ('group', 'Probe 8130', _a) RETURNING id INTO _conv;
  PERFORM pg_temp.as_user(NULL); INSERT INTO public.message_reports (reporter_id, conversation_id, reported_user_id, reason) VALUES (_b, _conv, _a, 'abuse');
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'chat:' || _conv AND status = 'open'; PERFORM pg_temp.ok(_case IS NOT NULL, 'the chat report did not arrive');
  PERFORM pg_temp.as_user(_admin); PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''keep'', ''because'')', _case), 'DESK-004');
  UPDATE public.message_reports SET status = 'done' WHERE conversation_id = _conv;
  PERFORM pg_temp.ok((SELECT decision = 'elsewhere' FROM public.admin_report_cases WHERE id = _case), 'the chat case stayed open');

  -- member reports member
  PERFORM pg_temp.as_user(_b);
  PERFORM pg_temp.expect(format('SELECT public.member_report(%L, ''spam'')', _b), 'MRP-002');
  PERFORM pg_temp.expect(format('SELECT public.member_report(%L, ''ugly'')', _a), 'MRP-003');
  PERFORM pg_temp.ok(public.member_report(_a, 'stolen_photos', 'Probe') = 'sent' AND public.member_report(_a, 'spam') = 'already', 'member_report: sent, then already');
  FOR _i IN 1..6 LOOP _v := _v || pg_temp.person('Probe Voter ' || _i, '30 days'); END LOOP;
  FOR _i IN 1..4 LOOP PERFORM public.member_report(_v[_i], 'spam'); END LOOP;
  PERFORM pg_temp.expect(format('SELECT public.member_report(%L, ''spam'')', _v[5]), 'MRP-004');
  PERFORM pg_temp.as_user(_admin);
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'member:' || _a AND status = 'open'; PERFORM pg_temp.ok(_case IS NOT NULL, 'the member report did not arrive');
  PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''remove'', ''because'')', _case), 'DESK-005');
  PERFORM public.admin_report_decide(_case, 'suspend', 'Probe: copies photos', 7);
  PERFORM pg_temp.ok((SELECT is_suspended AND suspended_until > now() + interval '6 days' FROM public.profiles WHERE id = _a), 'the member is not suspended');
  PERFORM public.admin_report_undo(_case);
  PERFORM pg_temp.ok((SELECT NOT is_suspended FROM public.profiles WHERE id = _a), 'the suspension was not lifted');
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'member:' || _v[1] AND status = 'open';
  PERFORM public.admin_report_decide(_case, 'warn', 'Please do not send links to everyone.');
  PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM public.user_notifications WHERE user_id = _v[1] AND type = 'admin_warning' AND message = 'Please do not send links to everyone.'), 'the warning did not reach the member');
  INSERT INTO public.user_roles (user_id, role) VALUES (_v[2], 'admin');
  SELECT id INTO _case FROM public.admin_report_cases WHERE target = 'member:' || _v[2] AND status = 'open';
  PERFORM pg_temp.expect(format('SELECT public.admin_report_decide(%L, ''suspend'', ''because'')', _case), 'DESK-008');

  -- automatic hiding: off, then on at 3
  PERFORM pg_temp.ok((SELECT NOT auto_hide FROM public.moderation_settings) OR current_setting('p32.lane', true) IS NOT NULL, 'settings row is missing');
  UPDATE public.moderation_settings SET auto_hide = false;
  PERFORM pg_temp.as_user(NULL);
  FOR _i IN 1..3 LOOP INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _v[_i], 'Spam'); END LOOP;
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'friends', 'a post was hidden although the rule is off');
  PERFORM pg_temp.as_user(_admin); PERFORM public.admin_auto_hide_save(true, 5); PERFORM pg_temp.as_user(NULL);
  INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _v[4], 'Spam');
  INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _new, 'Spam');
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'friends', 'an account of 1 day counted');
  INSERT INTO public.post_reports (post_id, reporter_id, reason) VALUES (_post, _v[5], 'Spam');
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'private', 'five grown accounts did not hide the post');
  PERFORM pg_temp.as_user(_admin); SELECT id INTO _case FROM public.admin_report_cases WHERE target_id = _post AND status = 'open';
  PERFORM public.admin_report_decide(_case, 'keep', 'Probe: nothing wrong');
  SELECT privacy INTO _priv FROM public.posts WHERE id = _post; PERFORM pg_temp.ok(_priv = 'friends', 'keep did not bring the post back');

  -- settings
  PERFORM public.admin_alert_settings_save(ARRAY['shop'], false, '23:00', '06:00'); _j := public.admin_alert_settings();
  PERFORM pg_temp.ok(_j -> 'groups' = '["shop"]'::jsonb AND _j ->> 'quiet_from' = '23:00' AND (_j ->> 'auto_hide_people')::int = 5, 'settings came back as ' || _j::text);
  PERFORM pg_temp.expect('SELECT public.admin_auto_hide_save(true, 1)', 'moderation_settings');
  PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'admin_notifications'), 'admin_notifications is not live');
  RAISE NOTICE 'PROBE 8130: PASS — % open case(s) on the desk before this probe''s own', (SELECT count(*) FROM public.admin_report_cases WHERE status = 'open' AND first_at < now());
END
$probe$;
ROLLBACK;
