-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7830 — welcome message ON, with push. One transaction, ROLLBACK.
-- Before 7830: FAIL (W1 welcome off). After: PASS.
--   W1  message_welcome: enabled, push, text not empty, sender is an admin
--   W2  the path is live: trigger on profiles enabled, job kind message.welcome enabled,
--       job_engine + job_engine_push on, trigger body queues message.welcome
--   W3  a real member (no welcome yet, has chat): message_welcome_send → exactly ONE welcome
--       message from the sender, a second call adds nothing, and a push.send job is queued
--       for the member (key message:<msg id>:<member>) with the welcome text
--   W4  facts: welcome jobs / messages so far, newest profiles (did any join since 7830?)
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  w     public.message_welcome;
  _u    uuid;
  _msg  text;
  _n    int;
  _job  jsonb;
  _r    record;
  _push_on boolean;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  RAISE NOTICE '7830 PROBE lane %', current_setting('p32.lane', true);

  -- W1
  SELECT * INTO w FROM public.message_welcome WHERE id;
  RAISE NOTICE 'W1 welcome: enabled=% push=% sender=% (admin=%) text=% chars, saved %',
    w.enabled, w.push, w.sender_id, public.has_role(w.sender_id, 'admin'::public.app_role), char_length(w.body), w.updated_at;
  IF NOT coalesce(w.enabled, false) THEN _fail := array_append(_fail, 'W1 welcome is OFF'); END IF;
  IF NOT coalesce(w.push, false) THEN _fail := array_append(_fail, 'W1 welcome push is OFF'); END IF;
  IF btrim(coalesce(w.body, '')) = '' THEN _fail := array_append(_fail, 'W1 welcome text is empty'); END IF;
  IF w.sender_id IS NULL OR NOT public.has_role(w.sender_id, 'admin'::public.app_role) THEN _fail := array_append(_fail, 'W1 sender is not an admin'); END IF;

  -- W2
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'messages_welcome_queue_insert' AND tgrelid = 'public.profiles'::regclass AND tgenabled <> 'D') THEN
    _fail := array_append(_fail, 'W2 new-profile trigger missing or disabled');
  END IF;
  IF NOT coalesce((SELECT enabled FROM public.job_kinds WHERE kind = 'message.welcome'), false) THEN _fail := array_append(_fail, 'W2 job kind message.welcome missing / disabled'); END IF;
  IF NOT coalesce((SELECT value FROM public.system_flags WHERE key = 'job_engine'), false) THEN _fail := array_append(_fail, 'W2 job_engine is off'); END IF;
  -- phone pushes through the job engine: required on production; staging may have it off (then no push job is expected)
  _push_on := coalesce((SELECT value FROM public.system_flags WHERE key = 'job_engine_push'), false);
  RAISE NOTICE 'W2 job_engine_push on this lane = %', _push_on;
  IF NOT _push_on AND current_setting('p32.lane', true) = 'production' THEN _fail := array_append(_fail, 'W2 job_engine_push is off on production'); END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.messages_welcome_queue()'::regprocedure) NOT LIKE '%job_enqueue(''message.welcome''%' THEN
    _fail := array_append(_fail, 'W2 trigger body no longer queues message.welcome');
  END IF;

  -- W3 (only when W1 passed: the sender must be valid)
  IF array_length(_fail, 1) IS NULL THEN
    SELECT p.id INTO _u
      FROM public.profiles p JOIN auth.users u ON u.id = p.id
     WHERE p.id <> w.sender_id
       AND NOT public.has_role(p.id, 'admin'::public.app_role)
       AND public.account_can_act(p.id) AND public.message_control_allows(p.id)
       AND coalesce((SELECT np.push_enabled FROM public.notification_preferences np WHERE np.user_id = p.id), true)
       AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.sender_id = w.sender_id AND m.client_msg_id = md5('welcome:' || p.id::text)::uuid)
       AND NOT EXISTS (SELECT 1 FROM public.user_blocks ub WHERE (ub.blocker_id = w.sender_id AND ub.blocked_id = p.id) OR (ub.blocker_id = p.id AND ub.blocked_id = w.sender_id))
       AND NOT EXISTS (SELECT 1 FROM public.conversations cv JOIN public.conversation_members cm ON cm.conversation_id = cv.id AND cm.user_id = p.id
                        WHERE cv.direct_key = least(w.sender_id::text, p.id::text) || ':' || greatest(w.sender_id::text, p.id::text)
                          AND (cm.folder = 'declined' OR cm.muted))
     ORDER BY p.created_at DESC LIMIT 1;
    -- staging (small test copy): no natural candidate → give one plain member the chat facility inside
    -- this ROLLBACK transaction, the way PROBE 3600 does. Production must have a real one.
    IF _u IS NULL AND current_setting('p32.lane', true) = 'staging' THEN
      SELECT p.id INTO _u FROM public.profiles p JOIN auth.users u ON u.id = p.id
       WHERE p.id <> w.sender_id AND NOT public.has_role(p.id, 'admin'::public.app_role) AND public.account_can_act(p.id)
         AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.sender_id = w.sender_id AND m.client_msg_id = md5('welcome:' || p.id::text)::uuid)
       ORDER BY p.created_at DESC LIMIT 1;
      IF _u IS NOT NULL THEN
        UPDATE public.message_control SET mode = 'allowed_selected' WHERE true;
        DELETE FROM public.message_control_members WHERE true;
        INSERT INTO public.message_control_members (user_id) VALUES (_u);
        DELETE FROM public.user_blocks WHERE (blocker_id = w.sender_id AND blocked_id = _u) OR (blocker_id = _u AND blocked_id = w.sender_id);
        DELETE FROM public.notification_preferences WHERE user_id = _u;
        UPDATE public.conversation_members SET folder = 'inbox', muted = false
         WHERE user_id = _u AND conversation_id IN (SELECT cv.id FROM public.conversations cv
               WHERE cv.direct_key = least(w.sender_id::text, _u::text) || ':' || greatest(w.sender_id::text, _u::text));
        RAISE NOTICE 'W3 staging: test member given the chat facility inside this rolled-back transaction';
      END IF;
    END IF;
    IF _u IS NULL THEN
      _fail := array_append(_fail, 'W3 no member to test with');
    ELSE
      PERFORM public.message_welcome_send(jsonb_build_object('user_id', _u));
      PERFORM public.message_welcome_send(jsonb_build_object('user_id', _u));
      SELECT count(*) INTO _n FROM public.messages m WHERE m.sender_id = w.sender_id AND m.client_msg_id = md5('welcome:' || _u::text)::uuid;
      IF _n <> 1 THEN _fail := array_append(_fail, ('W3 expected exactly one welcome message, found ' || _n)); END IF;
      SELECT m.id::text INTO _msg FROM public.messages m WHERE m.sender_id = w.sender_id AND m.client_msg_id = md5('welcome:' || _u::text)::uuid;
      IF _msg IS NOT NULL AND (SELECT m.body FROM public.messages m WHERE m.id::text = _msg) <> w.body THEN _fail := array_append(_fail, 'W3 the message text differs from the saved welcome'); END IF;
      SELECT j.payload INTO _job FROM public.jobs j WHERE j.kind = 'push.send' AND j.idempotency_key = 'message:' || _msg::text || ':' || _u::text;
      IF _job IS NULL AND NOT _push_on THEN
        RAISE NOTICE 'W3 no push job (job_engine_push off on this lane) — message part checked only';
      ELSIF _job IS NULL THEN
        _fail := array_append(_fail, 'W3 no push.send job queued for the welcome');
      ELSE
        RAISE NOTICE 'W3 push job: title "%" body "%" data %', _job ->> 'title', left(_job ->> 'body', 80), _job -> 'data';
        IF (_job -> 'data' ->> 'type') <> 'new_message' THEN _fail := array_append(_fail, 'W3 push does not open the chat (type <> new_message)'); END IF;
      END IF;
    END IF;
  END IF;

  -- W4 facts
  SELECT count(*) INTO _n FROM public.jobs WHERE kind = 'message.welcome';
  RAISE NOTICE 'W4 message.welcome jobs in the record book: % (queued %, done %, failed %)', _n,
    (SELECT count(*) FROM public.jobs WHERE kind = 'message.welcome' AND status = 'queued'),
    (SELECT count(*) FROM public.jobs WHERE kind = 'message.welcome' AND status = 'done'),
    (SELECT count(*) FROM public.jobs WHERE kind = 'message.welcome' AND status = 'failed');
  RAISE NOTICE 'W4 welcome messages delivered so far: %',
    (SELECT count(*) FROM public.messages m WHERE m.sender_id = w.sender_id AND m.body = w.body);
  FOR _r IN SELECT p.created_at, EXISTS (SELECT 1 FROM public.jobs j WHERE j.kind = 'message.welcome' AND j.idempotency_key = 'welcome:' || p.id::text) AS queued
              FROM public.profiles p ORDER BY p.created_at DESC LIMIT 5 LOOP
    RAISE NOTICE 'W4 newest profile % welcome queued=%', _r.created_at, _r.queued;
  END LOOP;

  IF array_length(_fail, 1) > 0 THEN
    RAISE EXCEPTION '7830 PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE '7830 PROBE PASS — welcome ON with push; a new member gets one welcome chat message and a push that opens it';
END
$p$;

ROLLBACK;
