-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7830 · Switch ON the welcome chat message for NEW members, WITH a push.
-- Lanes: staging, production.
--
-- Owner 5 Dec 2026 (question box, push plan C6): welcome message for new members —
-- "Yes, with a push too".
--
-- Nothing new is built: M26 (20261118_3600) already has
--   message_welcome (one row: enabled, body, push, sender_id)
--   trigger messages_welcome_queue_insert on profiles → job message.welcome 5 min later
--   message_welcome_send → one direct chat message from the admin who wrote the text
--     (key welcome:<user>, never twice; only members with the chat facility);
--   messages_push() → push "50mm Retina World" + the message text (when push = true).
-- This file only flips enabled + push on the existing row. The text and the sender stay
-- exactly as the admin saved them in Admin → Messages → Welcome.
--   production: refuses when the text is empty or the sender is not an admin (nothing changes).
--   staging   : a test copy; an empty text gets a test line so the PROBE can run.
-- Old members get nothing: the trigger fires only on a NEW profile.
--
-- Switch off (no SQL): Admin → Messages → Welcome → untick, or apply the rollback.
-- Rollback: supabase/rollback/20261205_7830_welcome_message_on_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261205_7830_welcome_message_on.sql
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

DO $on$
DECLARE
  _lane  text := current_setting('p32.lane', true);
  w      public.message_welcome;
  _admin uuid;
BEGIN
  IF to_regclass('public.message_welcome') IS NULL
     OR to_regprocedure('public.message_welcome_send(jsonb)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'messages_welcome_queue_insert' AND tgrelid = 'public.profiles'::regclass)
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'message.welcome') THEN
    RAISE EXCEPTION '7830-PRE-001: the M26 welcome machinery (table / sender / trigger / job kind) is missing';
  END IF;

  SELECT * INTO w FROM public.message_welcome WHERE id;
  IF NOT FOUND THEN RAISE EXCEPTION '7830-PRE-002: message_welcome has no row'; END IF;

  IF btrim(w.body) = '' OR w.sender_id IS NULL OR NOT public.has_role(w.sender_id, 'admin'::public.app_role) THEN
    IF _lane = 'production' THEN
      RAISE EXCEPTION '7830-PRE-003: production welcome text is empty or its sender is not an admin (body % chars, sender %) — write it in Admin → Messages → Welcome first',
        char_length(btrim(w.body)), coalesce(w.sender_id::text, 'none');
    END IF;
    SELECT r.user_id INTO _admin FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id
     WHERE r.role::text = 'admin' ORDER BY r.user_id LIMIT 1;
    IF _admin IS NULL THEN RAISE EXCEPTION '7830-PRE-004: staging has no admin to send the welcome'; END IF;
    UPDATE public.message_welcome
       SET body = CASE WHEN btrim(body) = '' THEN 'Welcome to 50mm Retina World (staging test text)' ELSE body END,
           sender_id = CASE WHEN sender_id IS NULL OR NOT public.has_role(sender_id, 'admin'::public.app_role) THEN _admin ELSE sender_id END
     WHERE id;
    RAISE NOTICE '7830 staging: test text / sender filled in';
  END IF;

  UPDATE public.message_welcome SET enabled = true, push = true, updated_at = now() WHERE id;

  SELECT * INTO w FROM public.message_welcome WHERE id;
  RAISE NOTICE '7830 % welcome ON: enabled=% push=% sender=% text=% chars',
    _lane, w.enabled, w.push, w.sender_id, char_length(w.body);
END
$on$;

COMMIT;
