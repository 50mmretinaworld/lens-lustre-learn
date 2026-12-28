-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261201_7410 Magazine sweep schedule. Lanes: staging, production.
-- Stops the hourly sweep: cron job removed, job kind DISABLED (kept, so its job history stays readable).
-- Pending moves / purges simply wait; nothing is deleted by this file.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $rb$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep') THEN
    PERFORM cron.unschedule('magazine-sweep');
  END IF;
  UPDATE public.job_kinds SET enabled = false WHERE kind = 'cron.magazine-sweep';
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep')
     OR EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.magazine-sweep' AND enabled) THEN
    RAISE EXCEPTION 'MAG-7410-RB-POST: sweep still scheduled or enabled';
  END IF;
  RAISE NOTICE 'MAG-7410 rollback: magazine-sweep unscheduled, job kind disabled';
END
$rb$;

COMMIT;
