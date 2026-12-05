-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7820 C3 say hi. One transaction, ROLLBACK: nothing is kept, no push leaves
-- (pg_net only sends committed requests). FAILS before apply.
-- PASS = accepting a friend request queues one say-hi job for an hour later; when it runs, both
-- people get "You and <name> are now friends" opening the chat with the other; never twice;
-- nothing when one already wrote after the accept; quiet hours skip that member only;
-- switch OFF = nothing queued.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  _a uuid; _b uuid; _fid uuid; _conv uuid;
  _an text; _bn text;
  _j public.jobs;
  _cnt integer;
  _now_utc timestamp := (now() AT TIME ZONE 'UTC');
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.system_flags WHERE key = 'chat_say_hi')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'chat_say_hi_queue' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'PROBE FAIL: 7820 not applied (switch chat_say_hi / trigger missing)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'chat.say_hi' AND enabled AND handler = 'sql:public.chat_say_hi_run') THEN
    _fail := array_append(_fail, 'job kind chat.say_hi missing / disabled');
  END IF;
  RAISE NOTICE 'switch chat_say_hi on this lane = %', (SELECT value FROM public.system_flags WHERE key = 'chat_say_hi');

  UPDATE public.system_flags SET value = true WHERE key IN ('job_engine', 'job_engine_push', 'chat_say_hi');
  PERFORM set_config('messages.skip_push', 'on', true);

  -- two ordinary members with names
  SELECT p.id, btrim(p.full_name) INTO _a, _an FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT coalesce(p.is_suspended, false) AND NOT coalesce(p.is_banned, false) AND nullif(btrim(p.full_name), '') IS NOT NULL
     AND NOT public.has_role(p.id, 'admin'::public.app_role) ORDER BY p.created_at LIMIT 1;
  SELECT p.id, btrim(p.full_name) INTO _b, _bn FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT coalesce(p.is_suspended, false) AND NOT coalesce(p.is_banned, false) AND nullif(btrim(p.full_name), '') IS NOT NULL
     AND NOT public.has_role(p.id, 'admin'::public.app_role) AND p.id <> _a ORDER BY p.created_at LIMIT 1;
  IF _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need two ordinary named members to test with'; END IF;

  DELETE FROM public.notification_preferences WHERE user_id IN (_a, _b);
  DELETE FROM public.notification_quiet_hours WHERE user_id IN (_a, _b);
  DELETE FROM public.user_blocks WHERE (blocker_id = _a AND blocked_id = _b) OR (blocker_id = _b AND blocked_id = _a);
  DELETE FROM public.friendships WHERE (requester_id = _a AND addressee_id = _b) OR (requester_id = _b AND addressee_id = _a);
  DELETE FROM public.conversations WHERE direct_key = least(_a::text, _b::text) || ':' || greatest(_a::text, _b::text);

  -- S1 accept queues one job, an hour later
  INSERT INTO public.friendships (requester_id, addressee_id, status) VALUES (_a, _b, 'pending') RETURNING id INTO _fid;
  UPDATE public.friendships SET status = 'accepted' WHERE id = _fid;
  SELECT * INTO _j FROM public.jobs WHERE kind = 'chat.say_hi' AND idempotency_key = 'sayhi:' || _fid;
  IF NOT FOUND THEN
    _fail := array_append(_fail, 'S1 accept queued no say-hi job');
  ELSIF _j.status <> 'queued' OR _j.run_at < now() + interval '55 minutes' OR _j.run_at > now() + interval '65 minutes' THEN
    _fail := array_append(_fail, 'S1 job not queued for +1 h (' || _j.status || ' ' || _j.run_at || ')');
  END IF;

  -- S2 the run: both get it, right words, opens the chat with the other
  PERFORM public.chat_say_hi_run(jsonb_build_object('friendship_id', _fid, 'accepted_at', now()));
  SELECT * INTO _j FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'sayhi:' || _fid || ':' || _a;
  IF NOT FOUND THEN
    _fail := array_append(_fail, 'S2 requester got no say-hi push');
  ELSIF _j.payload->>'title' IS DISTINCT FROM 'You and ' || _bn || ' are now friends'
     OR _j.payload->'data'->>'link' IS DISTINCT FROM '/messages/with/' || _b::text
     OR _j.payload->>'user_id' IS DISTINCT FROM _a::text THEN
    _fail := array_append(_fail, 'S2 requester push wrong: ' || coalesce(_j.payload->>'title', '') || ' ' || coalesce(_j.payload->'data'->>'link', ''));
  END IF;
  SELECT * INTO _j FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'sayhi:' || _fid || ':' || _b;
  IF NOT FOUND THEN
    _fail := array_append(_fail, 'S2 accepter got no say-hi push');
  ELSIF _j.payload->>'title' IS DISTINCT FROM 'You and ' || _an || ' are now friends'
     OR _j.payload->'data'->>'link' IS DISTINCT FROM '/messages/with/' || _a::text THEN
    _fail := array_append(_fail, 'S2 accepter push wrong');
  END IF;

  -- S3 never twice
  PERFORM public.chat_say_hi_run(jsonb_build_object('friendship_id', _fid, 'accepted_at', now()));
  SELECT count(*) INTO _cnt FROM public.jobs WHERE kind = 'push.send' AND idempotency_key LIKE 'sayhi:' || _fid || ':%';
  IF _cnt <> 2 THEN _fail := array_append(_fail, 'S3 ' || _cnt || ' say-hi pushes (want 2)'); END IF;

  -- S4 a new friendship where a already wrote after the accept: nothing
  DELETE FROM public.friendships WHERE id = _fid;
  INSERT INTO public.friendships (requester_id, addressee_id, status) VALUES (_b, _a, 'pending') RETURNING id INTO _fid;
  UPDATE public.friendships SET status = 'accepted' WHERE id = _fid;
  INSERT INTO public.conversations (kind, direct_key, created_by, last_message_at)
  VALUES ('direct', least(_a::text, _b::text) || ':' || greatest(_a::text, _b::text), _a, now()) RETURNING id INTO _conv;
  INSERT INTO public.conversation_members (conversation_id, user_id) VALUES (_conv, _a), (_conv, _b);
  INSERT INTO public.messages (conversation_id, sender_id, kind, body, client_msg_id)
  VALUES (_conv, _a, 'text', 'PROBE 7820 hi', gen_random_uuid());
  PERFORM public.chat_say_hi_run(jsonb_build_object('friendship_id', _fid, 'accepted_at', now() - interval '1 minute'));
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key LIKE 'sayhi:' || _fid || ':%') THEN
    _fail := array_append(_fail, 'S4 say-hi sent although one already wrote');
  END IF;

  -- S5 quiet hours for b: only a gets it
  DELETE FROM public.conversations WHERE id = _conv;
  DELETE FROM public.friendships WHERE id = _fid;
  INSERT INTO public.friendships (requester_id, addressee_id, status) VALUES (_a, _b, 'pending') RETURNING id INTO _fid;
  UPDATE public.friendships SET status = 'accepted' WHERE id = _fid;
  INSERT INTO public.notification_quiet_hours (user_id, starts, ends, tz)
  VALUES (_b, (_now_utc - interval '1 hour')::time, (_now_utc + interval '1 hour')::time, 'UTC');
  PERFORM public.chat_say_hi_run(jsonb_build_object('friendship_id', _fid, 'accepted_at', now()));
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'sayhi:' || _fid || ':' || _a)
     OR EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'sayhi:' || _fid || ':' || _b) THEN
    _fail := array_append(_fail, 'S5 quiet hours not respected per member');
  END IF;
  DELETE FROM public.notification_quiet_hours WHERE user_id = _b;

  -- S6 switch OFF: an accept queues nothing
  UPDATE public.system_flags SET value = false WHERE key = 'chat_say_hi';
  DELETE FROM public.friendships WHERE id = _fid;
  INSERT INTO public.friendships (requester_id, addressee_id, status) VALUES (_b, _a, 'pending') RETURNING id INTO _fid;
  UPDATE public.friendships SET status = 'accepted' WHERE id = _fid;
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'chat.say_hi' AND idempotency_key = 'sayhi:' || _fid) THEN
    _fail := array_append(_fail, 'S6 switch OFF still queued');
  END IF;

  IF array_length(_fail, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE 'PROBE PASS: 7820 say hi — queued +1 h on accept, both pushed with chat link, never twice, skipped after a hi, quiet hours per member, switch works';
END
$p$;

ROLLBACK;
