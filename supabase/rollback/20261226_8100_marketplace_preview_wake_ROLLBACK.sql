-- ROLLBACK · 20261226_8100 marketplace preview wake.
-- Removes the 5-minute task, its job kind and jobs, the functions, the state row and the GitHub key in the vault, and
-- closes the two alarms. The preview job then starts only by GitHub's own (late) timer or by hand, as before 8100.
-- The key itself stays valid on GitHub: delete it there too if it is not used again.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.mp_preview_wake_state') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8100 REFUSED: 8100 is not applied';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DELETE FROM public.cron_tasks WHERE task = 'market-preview-wake';
DELETE FROM public.jobs       WHERE kind = 'cron.market-preview-wake';
DELETE FROM public.job_kinds  WHERE kind = 'cron.market-preview-wake';
DROP FUNCTION public.admin_mp_preview_start();
DROP FUNCTION public.admin_mp_preview_key_set(text);
DROP FUNCTION public.admin_mp_preview_wake_status();
DROP FUNCTION public.mp_preview_wake(jsonb);
DROP FUNCTION public.mp_preview_wake_run(boolean);
DROP TABLE public.mp_preview_wake_state;
DELETE FROM vault.secrets WHERE name = 'market:preview-wake-key';
SELECT public.ops_alarm_set('market:preview-wake', false, '', '{}'::jsonb),
       public.ops_alarm_set('market:preview-late', false, '', '{}'::jsonb);

COMMIT;
