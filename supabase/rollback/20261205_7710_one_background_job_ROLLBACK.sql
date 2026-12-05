-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261205_7710 · one background job → the jobs this lane ran before.
-- Lanes: staging, production. Run through apply-migration.yml.
--
-- Every folded task goes back to its own cron job with the schedule it had before
-- (cron_tasks.schedule_before) and its command, exactly as copied from this lane's
-- cron.job; refresh-feed-scores back to every 3 minutes with a 6-hour window;
-- process-post-jobs back to SELECT public.minute_ticks(); ops-monitor-tick back to
-- its own command; purge-cron-history back to :26. Then the 7710 objects go.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $rb$
DECLARE
  r record;
  _n integer := 0;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  IF to_regclass('public.cron_tasks') IS NULL THEN
    RAISE EXCEPTION 'OB-7710-RB-001: public.cron_tasks does not exist — 7710 is not applied on this lane';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cron_tasks WHERE task <> 'minute-ticks' AND schedule_before IS NULL) THEN
    RAISE EXCEPTION 'OB-7710-RB-002: a task was added after 7710 (no schedule_before): % — decide by hand',
      (SELECT string_agg(task, ', ') FROM public.cron_tasks WHERE task <> 'minute-ticks' AND schedule_before IS NULL);
  END IF;
  FOR r IN SELECT task, schedule_before, command FROM public.cron_tasks WHERE task <> 'minute-ticks' ORDER BY task LOOP
    PERFORM cron.schedule(r.task, r.schedule_before, r.command);
    _n := _n + 1;
  END LOOP;
  RAISE NOTICE 'OB-7710-RB: % jobs scheduled again on lane %', _n, current_setting('p32.lane');
END
$rb$;

SELECT cron.schedule('process-post-jobs', '* * * * *', 'SELECT public.minute_ticks();');
SELECT cron.schedule('ops-monitor-tick', '1-59/5 * * * *', 'SELECT public.ops_monitor_tick()');
SELECT cron.schedule('purge-cron-history', '26 * * * *', 'CALL public.purge_cron_run_details();');

UPDATE public.feed_score_config SET value = 6, updated_at = now() WHERE key = 'window_hours';

DO $close$
BEGIN
  PERFORM public.ops_alarm_set('cron:dispatch', false, '', '{}'::jsonb);
  PERFORM public.ops_alarm_set('cron:dispatch-stale', false, '', '{}'::jsonb);
END
$close$;

DROP PROCEDURE public.cron_dispatch();
DROP FUNCTION public.cron_dispatch_watch();
DROP FUNCTION public.cron_dispatch_alarm();
DROP FUNCTION public.cron_task_run(text);
DROP TABLE public.cron_tasks;
DROP FUNCTION public.cron_tasks_engine_only();
DROP FUNCTION public.cron_next_due(text, timestamptz);
DROP FUNCTION public.cron_field_set(text, integer, integer);

DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-post-jobs' AND command = 'SELECT public.minute_ticks();')
     OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-feed-scores' AND schedule = '*/3 * * * *')
     OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'job-engine-tick') THEN
    RAISE EXCEPTION 'OB-7710-RB-POST: the old jobs are not back';
  END IF;
  RAISE NOTICE 'OB-7710-RB-POST lane %: % cron jobs', current_setting('p32.lane'), (SELECT count(*) FROM cron.job);
END
$post$;

COMMIT;
