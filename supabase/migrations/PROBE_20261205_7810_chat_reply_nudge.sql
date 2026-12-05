-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7810 C1 reply nudge. One transaction, ROLLBACK: nothing is kept, no push leaves
-- (pg_net only sends committed requests). FAILS before apply.
-- PASS = in a test chat between two ordinary members: no nudge while the message is under 3 h old;
-- one nudge after (right title, opens the chat); never twice in one unread stretch; none when the
-- chat is muted, the switch is off, it is quiet hours, the chat is a request, or a block exists;
-- a new stretch after reading nudges again; a reply turns the nudge round to the other member;
-- the background task runs through the job engine (cron_run → done).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  _a uuid; _b uuid; _conv uuid;
  _m1 bigint; _m2 bigint; _m3 bigint;
  _real integer; _cnt integer; _job bigint;
  _j public.jobs;
  _name text;
  _now_utc timestamp := (now() AT TIME ZONE 'UTC');
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.chat_reply_nudges') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.system_flags WHERE key = 'chat_reply_nudge') THEN
    RAISE EXCEPTION 'PROBE FAIL: 7810 not applied (table / switch chat_reply_nudge missing)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'chat-reply-nudge' AND enabled
                   AND schedule = '7-59/15 * * * *' AND command = 'SELECT public.cron_run(''chat-reply-nudge'');') THEN
    _fail := array_append(_fail, 'task chat-reply-nudge missing / disabled / not on cron_run');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.chat-reply-nudge' AND enabled
                   AND handler = 'sql:public.chat_reply_nudge_run') THEN
    _fail := array_append(_fail, 'job kind cron.chat-reply-nudge missing / disabled');
  END IF;
  RAISE NOTICE 'switch chat_reply_nudge on this lane = %',
    (SELECT value FROM public.system_flags WHERE key = 'chat_reply_nudge');

  -- inside this transaction only: engine + switch on, no push of the test messages themselves
  UPDATE public.system_flags SET value = true
   WHERE key IN ('job_engine', 'job_engine_push', 'job_engine_cron_http', 'chat_reply_nudge', 'message_push_text');
  PERFORM set_config('messages.skip_push', 'on', true);

  -- what a run would send on this lane right now (real chats; rolled back, nothing leaves)
  SELECT public.chat_reply_nudge_run('{}'::jsonb) INTO _real;
  RAISE NOTICE 'real members this run would nudge now: %', _real;

  -- two ordinary members
  SELECT p.id INTO _a FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT coalesce(p.is_suspended, false) AND NOT coalesce(p.is_banned, false)
     AND NOT public.has_role(p.id, 'admin'::public.app_role) ORDER BY p.created_at LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT coalesce(p.is_suspended, false) AND NOT coalesce(p.is_banned, false)
     AND NOT public.has_role(p.id, 'admin'::public.app_role) AND p.id <> _a ORDER BY p.created_at LIMIT 1;
  IF _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need two ordinary members to test with'; END IF;
  SELECT coalesce(nullif(btrim(full_name), ''), 'Someone') INTO _name FROM public.profiles WHERE id = _a;

  DELETE FROM public.notification_preferences WHERE user_id IN (_a, _b);
  DELETE FROM public.notification_quiet_hours WHERE user_id IN (_a, _b);
  DELETE FROM public.user_blocks WHERE (blocker_id = _a AND blocked_id = _b) OR (blocker_id = _b AND blocked_id = _a);
  DELETE FROM public.conversations WHERE direct_key = least(_a::text, _b::text) || ':' || greatest(_a::text, _b::text);
  INSERT INTO public.conversations (kind, direct_key, created_by, last_message_at)
  VALUES ('direct', least(_a::text, _b::text) || ':' || greatest(_a::text, _b::text), _a, now())
  RETURNING id INTO _conv;
  INSERT INTO public.conversation_members (conversation_id, user_id, folder) VALUES (_conv, _a, 'inbox'), (_conv, _b, 'inbox');

  -- N1 a message under 3 h old: no nudge
  INSERT INTO public.messages (conversation_id, sender_id, kind, body, client_msg_id, created_at)
  VALUES (_conv, _a, 'text', 'PROBE 7810 hello', gen_random_uuid(), now() - interval '1 hour') RETURNING id INTO _m1;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m1 || ':' || _b) THEN
    _fail := array_append(_fail, 'N1 nudged under 3 h');
  END IF;

  -- N2 10 h old: one nudge, right title, opens the chat
  -- (timeline the test simulates: m1 −10 h · nudge −7 h · b reads −6 h · m2 −4 h · b replies −3.5 h)
  UPDATE public.messages SET created_at = now() - interval '10 hours' WHERE id = _m1;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  SELECT * INTO _j FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m1 || ':' || _b;
  IF NOT FOUND THEN
    _fail := array_append(_fail, 'N2 no nudge after 5 h');
  ELSE
    IF _j.payload->>'title' IS DISTINCT FROM _name || ' is waiting for your reply' THEN
      _fail := array_append(_fail, 'N2 title is ' || coalesce(_j.payload->>'title', '<null>'));
    END IF;
    IF _j.payload->>'body' IS DISTINCT FROM 'PROBE 7810 hello'
       OR _j.payload->'data'->>'type' IS DISTINCT FROM 'new_message'
       OR _j.payload->'data'->>'reference_id' IS DISTINCT FROM _conv::text
       OR _j.payload->>'user_id' IS DISTINCT FROM _b::text THEN
      _fail := array_append(_fail, 'N2 payload wrong (body / type / chat / member)');
    END IF;
  END IF;

  -- N3 the next run: still one
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  SELECT count(*) INTO _cnt FROM public.chat_reply_nudges WHERE conversation_id = _conv AND user_id = _b;
  IF _cnt <> 1 THEN _fail := array_append(_fail, 'N3 nudged ' || _cnt || ' times'); END IF;
  -- the nudge row carries this transaction's now(); place it where it would really be (m1 + 3 h)
  UPDATE public.chat_reply_nudges SET created_at = now() - interval '7 hours' WHERE conversation_id = _conv AND user_id = _b;

  -- N4 another unread message in the same stretch: no second nudge
  INSERT INTO public.messages (conversation_id, sender_id, kind, body, client_msg_id, created_at)
  VALUES (_conv, _a, 'text', 'PROBE 7810 again', gen_random_uuid(), now() - interval '4 hours') RETURNING id INTO _m2;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N4 nudged twice in one unread stretch');
  END IF;

  -- b read the chat after the nudge, before m2 → a new stretch. Each blocker alone must stop it:
  UPDATE public.conversation_members SET last_read_at = now() - interval '6 hours'
   WHERE conversation_id = _conv AND user_id = _b;
  -- N5 muted
  UPDATE public.conversation_members SET muted = true WHERE conversation_id = _conv AND user_id = _b;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  UPDATE public.conversation_members SET muted = false WHERE conversation_id = _conv AND user_id = _b;
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N5 muted chat nudged');
  END IF;
  -- N6 switch off
  UPDATE public.system_flags SET value = false WHERE key = 'chat_reply_nudge';
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  UPDATE public.system_flags SET value = true WHERE key = 'chat_reply_nudge';
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N6 switch OFF still nudged');
  END IF;
  -- N7 quiet hours now (UTC, an hour either side)
  INSERT INTO public.notification_quiet_hours (user_id, starts, ends, tz)
  VALUES (_b, (_now_utc - interval '1 hour')::time, (_now_utc + interval '1 hour')::time, 'UTC');
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  DELETE FROM public.notification_quiet_hours WHERE user_id = _b;
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N7 nudged in quiet hours');
  END IF;
  -- N8 a message request
  UPDATE public.conversation_members SET folder = 'requests' WHERE conversation_id = _conv AND user_id = _b;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  UPDATE public.conversation_members SET folder = 'inbox' WHERE conversation_id = _conv AND user_id = _b;
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N8 message request nudged');
  END IF;
  -- N9 a block
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (_b, _a);
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  DELETE FROM public.user_blocks WHERE blocker_id = _b AND blocked_id = _a;
  IF EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N9 nudged across a block');
  END IF;
  -- N10 nothing in the way: the new stretch nudges
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m2 || ':' || _b) THEN
    _fail := array_append(_fail, 'N10 new unread stretch not nudged');
  END IF;

  -- N11 b replies (newest message is b's): now a is the one waited on; b gets nothing new
  INSERT INTO public.messages (conversation_id, sender_id, kind, body, client_msg_id, created_at)
  VALUES (_conv, _b, 'text', 'PROBE 7810 reply', gen_random_uuid(), now() - interval '3 hours 30 minutes') RETURNING id INTO _m3;
  PERFORM public.chat_reply_nudge_run('{}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'nudge:' || _m3 || ':' || _a) THEN
    _fail := array_append(_fail, 'N11 the other member was not nudged after the reply');
  END IF;
  SELECT count(*) INTO _cnt FROM public.chat_reply_nudges WHERE conversation_id = _conv AND user_id = _b;
  IF _cnt <> 2 THEN _fail := array_append(_fail, 'N11 the replier has ' || _cnt || ' nudges (want 2)'); END IF;

  -- N12 the background task path: cron_run → job kind → done
  _job := public.cron_run('chat-reply-nudge');
  IF _job IS NULL OR NOT EXISTS (SELECT 1 FROM public.jobs WHERE id = _job AND kind = 'cron.chat-reply-nudge' AND status = 'done') THEN
    _fail := array_append(_fail, 'N12 cron_run did not finish a cron.chat-reply-nudge job: ' ||
      coalesce((SELECT status || ' ' || coalesce(last_error, '') FROM public.jobs WHERE id = _job), 'no job'));
  END IF;

  IF array_length(_fail, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE 'PROBE PASS: 7810 reply nudge — 3 h wait, once per unread stretch, muted/switch/quiet hours/request/block respected, reply turns it round, engine task runs';
END
$p$;

ROLLBACK;
