-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7820 · C3 "Say hi" to a new friend. Lanes: staging, production.
--
-- Owner 4+5 Dec 2026 (push engagement plan v2, "build all"): when a friend request is
-- accepted, both people get one push an hour later — "You and Meera are now friends" /
-- "Say hi. Tap to open a chat" — unless one of them has already written to the other.
-- A tap opens the chat with that friend: the push carries data.link = /messages/with/<friend>,
-- which every app build since 1.2.50 opens (PN4, PushNotificationsGate), so no new build.
-- The "send a wave" button on the chat screen is a later screen change (Owner OK first).
--
-- HOW: a trigger on friendships (pending → accepted) queues ONE job chat.say_hi for an hour
-- later (key sayhi:<friendship>). When it runs, chat_say_hi_run() checks again:
--   still friends · no message between the two since the accept · per member: not an
--   admin, not suspended/banned, no block, push on, not in quiet hours
-- and queues push.send for each member who passes (key sayhi:<friendship>:<member>).
-- Once per friendship (unfriend + re-friend = a new friendship row = may say hi again).
-- Master switch system_flags.chat_say_hi (ON); OFF = no new jobs and queued ones send nothing.
-- The accept itself can never fail because of this (the trigger swallows its own errors).
--
-- Rollback: supabase/rollback/20261205_7820_chat_say_hi_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261205_7820_chat_say_hi.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF EXISTS (SELECT 1 FROM public.system_flags WHERE key = 'chat_say_hi')
     OR EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'chat.say_hi')
     OR to_regprocedure('public.chat_say_hi_run(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '7820-PRE-001: already applied — roll back first';
  END IF;
  IF to_regprocedure('public.job_enqueue(text,jsonb,text,timestamp with time zone)') IS NULL
     OR to_regprocedure('public.job_start(bigint)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'push.send' AND enabled) THEN
    RAISE EXCEPTION '7820-PRE-002: job engine pieces missing (job_enqueue / job_start / push.send)';
  END IF;
  IF to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL THEN
    RAISE EXCEPTION '7820-PRE-003: has_role missing';
  END IF;
END
$pre$;

-- ── 1. master switch (ON) ───────────────────────────────────────────────────
INSERT INTO public.system_flags (key, value) VALUES ('chat_say_hi', true);

-- ── 2. the run (one friendship, an hour after the accept) ───────────────────
CREATE FUNCTION public.chat_say_hi_run(_p jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _f      public.friendships%ROWTYPE;
  _since  timestamptz := coalesce((_p->>'accepted_at')::timestamptz, now() - interval '1 hour');
  _me     uuid;
  _other  uuid;
  _qh     public.notification_quiet_hours%ROWTYPE;
  _local  time;
  _name   text;
  _photo  text;
  _n      integer := 0;
BEGIN
  IF NOT (coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'chat_say_hi'), false)
          AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false)
          AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine_push'), false)) THEN
    RETURN 0;
  END IF;
  SELECT * INTO _f FROM public.friendships WHERE id = (_p->>'friendship_id')::uuid;
  IF NOT FOUND OR _f.status <> 'accepted' THEN RETURN 0; END IF;
  -- someone already said hi: a sent message between the two since the accept
  IF EXISTS (SELECT 1 FROM public.conversations c
               JOIN public.messages m ON m.conversation_id = c.id
              WHERE c.direct_key = least(_f.requester_id::text, _f.addressee_id::text) || ':' || greatest(_f.requester_id::text, _f.addressee_id::text)
                AND m.status = 'sent' AND m.created_at >= _since
                AND m.sender_id IN (_f.requester_id, _f.addressee_id)) THEN
    RETURN 0;
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_blocks b
              WHERE (b.blocker_id = _f.requester_id AND b.blocked_id = _f.addressee_id)
                 OR (b.blocker_id = _f.addressee_id AND b.blocked_id = _f.requester_id)) THEN
    RETURN 0;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p
              WHERE p.id IN (_f.requester_id, _f.addressee_id)
                AND (coalesce(p.is_suspended, false) OR coalesce(p.is_banned, false)))
     OR public.has_role(_f.requester_id, 'admin'::public.app_role)
     OR public.has_role(_f.addressee_id, 'admin'::public.app_role) THEN
    RETURN 0;
  END IF;

  FOREACH _me IN ARRAY ARRAY[_f.requester_id, _f.addressee_id] LOOP
    _other := CASE WHEN _me = _f.requester_id THEN _f.addressee_id ELSE _f.requester_id END;
    CONTINUE WHEN NOT coalesce((SELECT np.push_enabled FROM public.notification_preferences np WHERE np.user_id = _me), true);
    SELECT * INTO _qh FROM public.notification_quiet_hours q WHERE q.user_id = _me;
    IF FOUND THEN
      BEGIN
        _local := (now() AT TIME ZONE coalesce(nullif(_qh.tz, ''), 'UTC'))::time;
      EXCEPTION WHEN invalid_parameter_value OR data_exception THEN
        _local := (now() AT TIME ZONE 'UTC')::time;
      END;
      CONTINUE WHEN (_qh.starts < _qh.ends AND _local >= _qh.starts AND _local < _qh.ends)
                 OR (_qh.starts > _qh.ends AND (_local >= _qh.starts OR _local < _qh.ends));
    END IF;
    SELECT nullif(btrim(p.full_name), ''), nullif(btrim(p.avatar_url), '')
      INTO _name, _photo FROM public.profiles p WHERE p.id = _other;
    CONTINUE WHEN _name IS NULL;                                         -- no "You and Someone"
    PERFORM public.job_start(public.job_enqueue(
      'push.send',
      jsonb_build_object(
        'user_id', _me,
        'title', 'You and ' || _name || ' are now friends',
        'body', 'Say hi. Tap to open a chat',
        'data', jsonb_strip_nulls(jsonb_build_object('type', 'friend_accepted', 'reference_id', _other::text,
                                                     'link', '/messages/with/' || _other::text,
                                                     'sender_photo', _photo))),
      'sayhi:' || _f.id::text || ':' || _me::text));
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.chat_say_hi_run(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_say_hi_run(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('chat.say_hi', 'sql:public.chat_say_hi_run', 1, ARRAY[60], 30, 5,
        '7820: C3 say hi, queued 1 h after a friend request is accepted; 1 try (never twice)');

-- ── 3. the trigger: queue it on accept ──────────────────────────────────────
CREATE FUNCTION public.chat_say_hi_queue()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF OLD.status = 'pending' AND NEW.status = 'accepted'
     AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'chat_say_hi'), false)
     AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false) THEN
    BEGIN
      PERFORM public.job_enqueue('chat.say_hi',
                                 jsonb_build_object('friendship_id', NEW.id, 'accepted_at', now()),
                                 'sayhi:' || NEW.id::text, now() + interval '1 hour');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'chat_say_hi_queue: could not queue say-hi for friendship % (%)', NEW.id, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.chat_say_hi_queue() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER chat_say_hi_queue AFTER UPDATE OF status ON public.friendships
  FOR EACH ROW EXECUTE FUNCTION public.chat_say_hi_queue();

COMMIT;
