-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7810 · C1 reply nudge: "<name> is waiting for your reply". Lanes: staging, production.
--
-- Owner 4+5 Dec 2026 (push engagement plan, "build all"): when a friend's chat message
-- sits unread, one gentle push a few hours later brings the member back to answer.
--
-- WHO GETS ONE (every 15 minutes, background task chat-reply-nudge):
--   a member of a one-to-one chat (conversations.kind = 'direct'), chat in their INBOX
--   (not message requests, not declined), chat not muted by them, whose NEWEST sent
--   message in that chat is from the other member, is unread by them, and is
--   3 to 24 hours old. Not when:
--     · the message came from an admin (the brand) or from a broadcast;
--     · either member blocked the other, or either is suspended / banned;
--     · the member turned push off (notification_preferences.push_enabled);
--     · it is the member's quiet hours now (they get it on a later run, if still <24 h);
--     · they were already nudged since they last opened the chat (once per unread stretch).
--   Opening the chat (last_read_at moves) starts a new stretch.
-- SAME push as a new message (messages_push, 20261126_6800): type new_message,
--   reference_id = the chat, sender photo, so a tap opens the chat. Body = the message
--   text (160 characters) when system_flags.message_push_text is on, else "Tap to reply".
-- Master switch system_flags.chat_reply_nudge (ON). OFF = no nudges at once, no new build.
-- Runs through the job engine: cron_tasks row 'chat-reply-nudge' = SELECT public.cron_run(..)
--   → job kind cron.chat-reply-nudge → sql:public.chat_reply_nudge_run. At most 500 a run.
-- public.chat_reply_nudges keeps one row per nudge (who, which chat, which message) for
--   30 days: it is the "never twice" record and the count for the later 3-a-day limit.
--
-- Rollback: supabase/rollback/20261205_7810_chat_reply_nudge_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261205_7810_chat_reply_nudge.sql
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
  IF to_regclass('public.chat_reply_nudges') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.system_flags WHERE key = 'chat_reply_nudge') THEN
    RAISE EXCEPTION '7810-PRE-001: already applied — roll back first';
  END IF;
  IF to_regclass('public.cron_tasks') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cron_tasks_engine_only' AND NOT tgisinternal) THEN
    RAISE EXCEPTION '7810-PRE-002: public.cron_tasks (20261205_7710) is not applied on this lane';
  END IF;
  IF to_regprocedure('public.cron_run(text)') IS NULL
     OR to_regprocedure('public.job_enqueue(text,jsonb,text,timestamp with time zone)') IS NULL
     OR to_regprocedure('public.job_start(bigint)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'push.send' AND enabled) THEN
    RAISE EXCEPTION '7810-PRE-003: job engine pieces missing (cron_run / job_enqueue / job_start / push.send)';
  END IF;
  -- cron_run only goes through the engine with both switches on; otherwise it would call
  -- cron_http_call(''chat-reply-nudge''), which has no target, and the task would fail.
  IF (SELECT count(*) FROM public.system_flags WHERE key IN ('job_engine', 'job_engine_cron_http') AND value) <> 2 THEN
    RAISE EXCEPTION '7810-PRE-004: system_flags job_engine / job_engine_cron_http are not both ON on this lane';
  END IF;
  IF to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL THEN
    RAISE EXCEPTION '7810-PRE-005: public.has_role(uuid, app_role) missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.chat-reply-nudge')
     OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'chat-reply-nudge') THEN
    RAISE EXCEPTION '7810-PRE-006: job kind or task chat-reply-nudge exists already';
  END IF;
END
$pre$;

-- ── 1. the record of nudges sent ────────────────────────────────────────────
CREATE TABLE public.chat_reply_nudges (
  id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id  uuid        NOT NULL,
  user_id          uuid        NOT NULL,           -- the member who was nudged
  message_id       bigint      NOT NULL,           -- the unread message the nudge was about
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_reply_nudges_once UNIQUE (conversation_id, user_id, message_id)
);
-- P28: chat_reply_nudges · at most one row per unread chat stretch, kept 30 days (hundreds) · the run asks "nudged in this chat since last read?" by (conversation_id, user_id) = the UNIQUE index's leading columns
-- P28: chat_reply_nudges · same table · the 30-day clean-up and the later 3-a-day count read by created_at
CREATE INDEX chat_reply_nudges_created_idx ON public.chat_reply_nudges (created_at);
COMMENT ON TABLE public.chat_reply_nudges IS
  '20261205_7810: one row per "X is waiting for your reply" push (C1). Written only by chat_reply_nudge_run(); rows older than 30 days are removed by it. No client access.';
ALTER TABLE public.chat_reply_nudges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_reply_nudges FROM PUBLIC, anon, authenticated;

-- ── 2. master switch (ON) ───────────────────────────────────────────────────
INSERT INTO public.system_flags (key, value) VALUES ('chat_reply_nudge', true);

-- ── 3. the run ─────────────────────────────────────────────────────────────
CREATE FUNCTION public.chat_reply_nudge_run(_p jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _r      record;
  _qh     public.notification_quiet_hours%ROWTYPE;
  _local  time;
  _name   text;
  _photo  text;
  _line   text;
  _text   boolean := coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'message_push_text'), false);
  _n      integer := 0;
BEGIN
  IF NOT (coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'chat_reply_nudge'), false)
          AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false)
          AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine_push'), false)) THEN
    RETURN 0;
  END IF;

  DELETE FROM public.chat_reply_nudges WHERE created_at < now() - interval '30 days';

  FOR _r IN
    SELECT c.id AS conversation_id, m.user_id, lm.id AS message_id, lm.sender_id, lm.kind, lm.body
      FROM public.conversations c
      CROSS JOIN LATERAL (
        SELECT x.id, x.sender_id, x.kind, x.body, x.created_at
          FROM public.messages x
         WHERE x.conversation_id = c.id AND x.status = 'sent'
         ORDER BY x.id DESC LIMIT 1) lm
      JOIN public.conversation_members m
        ON m.conversation_id = c.id AND m.user_id <> lm.sender_id
     WHERE c.kind = 'direct'
       AND NOT c.announcement_only
       AND c.last_message_at > now() - interval '24 hours'          -- cheap first cut; exact age below
       AND lm.created_at BETWEEN now() - interval '24 hours' AND now() - interval '3 hours'
       AND lm.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
       AND m.folder = 'inbox'
       AND NOT m.muted
       AND NOT public.has_role(lm.sender_id, 'admin'::public.app_role)  -- the brand never nudges
       AND NOT EXISTS (SELECT 1 FROM public.message_broadcast_recipients br WHERE br.message_id = lm.id)
       AND NOT EXISTS (SELECT 1 FROM public.user_blocks b
                        WHERE (b.blocker_id = m.user_id AND b.blocked_id = lm.sender_id)
                           OR (b.blocker_id = lm.sender_id AND b.blocked_id = m.user_id))
       AND NOT EXISTS (SELECT 1 FROM public.profiles p
                        WHERE p.id IN (m.user_id, lm.sender_id)
                          AND (coalesce(p.is_suspended, false) OR coalesce(p.is_banned, false)))
       AND coalesce((SELECT np.push_enabled FROM public.notification_preferences np WHERE np.user_id = m.user_id), true)
       AND NOT EXISTS (SELECT 1 FROM public.chat_reply_nudges n
                        WHERE n.conversation_id = c.id AND n.user_id = m.user_id
                          AND n.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz))
     ORDER BY lm.created_at
     LIMIT 500
  LOOP
    -- quiet hours: same rule as the notification centre; skipped now, picked up later while < 24 h
    SELECT * INTO _qh FROM public.notification_quiet_hours q WHERE q.user_id = _r.user_id;
    IF FOUND THEN
      BEGIN
        _local := (now() AT TIME ZONE coalesce(nullif(_qh.tz, ''), 'UTC'))::time;
      EXCEPTION WHEN invalid_parameter_value OR data_exception THEN
        _local := (now() AT TIME ZONE 'UTC')::time;
      END;
      CONTINUE WHEN (_qh.starts < _qh.ends AND _local >= _qh.starts AND _local < _qh.ends)
                 OR (_qh.starts > _qh.ends AND (_local >= _qh.starts OR _local < _qh.ends));
    END IF;

    SELECT coalesce(nullif(btrim(p.full_name), ''), 'Someone'), nullif(btrim(p.avatar_url), '')
      INTO _name, _photo FROM public.profiles p WHERE p.id = _r.sender_id;
    _name := coalesce(_name, 'Someone');
    _line := 'Tap to reply';
    IF _text THEN
      _line := btrim(regexp_replace(coalesce(_r.body, ''), '\s+', ' ', 'g'));
      IF _line = '' THEN
        _line := CASE WHEN _r.kind = 'photo' THEN 'sent you a photo' ELSE 'Tap to reply' END;
      ELSIF char_length(_line) > 160 THEN
        _line := left(_line, 159) || '…';
      END IF;
    END IF;

    INSERT INTO public.chat_reply_nudges (conversation_id, user_id, message_id)
    VALUES (_r.conversation_id, _r.user_id, _r.message_id)
    ON CONFLICT ON CONSTRAINT chat_reply_nudges_once DO NOTHING;
    CONTINUE WHEN NOT FOUND;

    PERFORM public.job_start(public.job_enqueue(
      'push.send',
      jsonb_build_object(
        'user_id', _r.user_id,
        'title', _name || ' is waiting for your reply',
        'body', _line,
        'data', jsonb_strip_nulls(jsonb_build_object('type', 'new_message', 'reference_id', _r.conversation_id::text,
                                                     'sender_photo', _photo))),
      'nudge:' || _r.message_id::text || ':' || _r.user_id::text));
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.chat_reply_nudge_run(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_reply_nudge_run(jsonb) TO service_role;

-- ── 4. job kind + background task (every 15 minutes, at :07 :22 :37 :52) ─────
INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.chat-reply-nudge', 'sql:public.chat_reply_nudge_run', 1, ARRAY[60], 60, 1,
        '7810: C1 reply nudge, cron task chat-reply-nudge every 15 min; 1 try (the next run catches up, never twice)');

INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('chat-reply-nudge', 10, '7-59/15 * * * *', 'SELECT public.cron_run(''chat-reply-nudge'');',
        public.cron_next_due('7-59/15 * * * *', now()));

COMMIT;
