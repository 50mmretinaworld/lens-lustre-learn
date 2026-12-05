-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7800 · A push about someone's post goes to FRIENDS ONLY. Lanes: staging, production.
--
-- Owner 5 Dec 2026: "stop giving all push msg like some shared photo push showing to all,
-- that won't be, it will only friends not for all".
--
-- Today "X shared a post" (new_post_from_following) can push to every follower:
--   * the old rule's CASE starts with `np.user_id IS NULL THEN true`, so a member with no
--     notification_preferences row gets it although push_new_posts defaults to false;
--   * with the notification-centre group live for a member, the centre decides from the
--     registry, where this type is default_on with a push channel.
-- ONE central place for both paths: push_on_notification(), right after it decides "push".
--   notification_types.push_friends_only  — per type (registry; on for new_post_from_following).
--   system_flags.push_friends_only        — master switch, ON. OFF = exactly today's pushes.
--   public.are_friends(recipient, actor)  — the one friend rule (accepted friendships).
-- A non-friend follower keeps the in-app row (bell + feed); only the phone push is dropped.
-- Pushes about the member themself (comments, likes, tags, mentions, messages, friend
-- requests) are untouched: their types are not marked.
--
-- Rollback: supabase/rollback/20261205_7800_push_friends_only_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261205_7800_push_friends_only.sql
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
DECLARE _src text := (SELECT prosrc FROM pg_proc WHERE oid = 'public.push_on_notification()'::regprocedure);
BEGIN
  IF to_regprocedure('public.are_friends(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION '7800-PRE-001: public.are_friends(uuid,uuid) missing';
  END IF;
  IF _src LIKE '%push_friends_only%' THEN
    RAISE EXCEPTION '7800-PRE-002: push_on_notification already has the friends-only rule — not re-applying';
  END IF;
  IF (length(_src) - length(replace(_src, 'IF _allow IS DISTINCT FROM true THEN RETURN NEW; END IF;', '')))
     <> length('IF _allow IS DISTINCT FROM true THEN RETURN NEW; END IF;') THEN
    RAISE EXCEPTION '7800-PRE-003: the push decision line was not found exactly once — nothing patched';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notification_types WHERE type = 'new_post_from_following') THEN
    RAISE EXCEPTION '7800-PRE-004: registry row new_post_from_following missing';
  END IF;
END
$pre$;

-- 1. registry column + the one marked type
ALTER TABLE public.notification_types
  ADD COLUMN push_friends_only boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.notification_types.push_friends_only IS
  '7800: true = this type pushes only when the actor is the recipient''s friend (are_friends). In-app row unaffected. Master switch system_flags.push_friends_only.';
UPDATE public.notification_types SET push_friends_only = true, updated_at = now()
 WHERE type = 'new_post_from_following';

-- 2. master switch (ON)
INSERT INTO public.system_flags (key, value) VALUES ('push_friends_only', true);

-- 3. the rule, spliced into the live body right after the push decision
DO $patch$
DECLARE
  _def text := pg_get_functiondef('public.push_on_notification()'::regprocedure);
  _old constant text := 'IF _allow IS DISTINCT FROM true THEN RETURN NEW; END IF;';
  _new constant text := 'IF _allow IS DISTINCT FROM true THEN RETURN NEW; END IF;
  -- 7800 (Owner 5 Dec 2026): a push about someone else''s post goes to friends only.
  IF coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = ''push_friends_only''), false)
     AND coalesce((SELECT nt.push_friends_only FROM public.notification_types nt WHERE nt.type = NEW.type), false)
     AND NOT coalesce(public.are_friends(NEW.user_id, NEW.actor_id), false) THEN
    RETURN NEW;
  END IF;';
BEGIN
  EXECUTE replace(_def, _old, _new);
END
$patch$;
REVOKE ALL ON FUNCTION public.push_on_notification() FROM PUBLIC, anon, authenticated;

COMMIT;
