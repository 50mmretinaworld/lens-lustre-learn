-- ROLLBACK · 20261205_7800 push friends only. Lanes: staging, production.
-- Takes the friends-only block out of push_on_notification() (restores the body byte for byte),
-- drops notification_types.push_friends_only and the system_flags row.
-- Quicker, no SQL: set system_flags.push_friends_only = false (pushes return to today's at once).
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DO $undo$
DECLARE
  _def text := pg_get_functiondef('public.push_on_notification()'::regprocedure);
  _block constant text := '
  -- 7800 (Owner 5 Dec 2026): a push about someone else''s post goes to friends only.
  IF coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = ''push_friends_only''), false)
     AND coalesce((SELECT nt.push_friends_only FROM public.notification_types nt WHERE nt.type = NEW.type), false)
     AND NOT coalesce(public.are_friends(NEW.user_id, NEW.actor_id), false) THEN
    RETURN NEW;
  END IF;';
BEGIN
  IF position(_block IN _def) = 0 THEN
    RAISE EXCEPTION '7800-RB-001: the friends-only block was not found — nothing changed';
  END IF;
  EXECUTE replace(_def, _block, '');
END
$undo$;
REVOKE ALL ON FUNCTION public.push_on_notification() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.notification_types DROP COLUMN push_friends_only;
DELETE FROM public.system_flags WHERE key = 'push_friends_only';

COMMIT;
