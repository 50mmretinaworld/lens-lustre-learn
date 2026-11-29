-- ROLLBACK · 20261129_7300. The every-minute jobs this lane ran before, exactly as they were (commands
-- copied from 20261004_0002, 20261004_0006, 20261004_0007 and 20261113_0100). A job comes back only if
-- 7300 merged it on THIS lane — read from the "Ticks:" line 7300 wrote into minute_ticks() — so staging
-- never gains a job it did not run (it has email_queue_tick() but never had process-email-queue).
-- Then minute_ticks() is dropped and the 'cron:minute-ticks' alarm is closed.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SELECT cron.schedule('process-post-jobs', '* * * * *',
                     $cmd$SELECT public.drain_post_jobs(100, interval '20 seconds');$cmd$);

DO $restore$
DECLARE
  _merged text := '';
BEGIN
  IF to_regprocedure('public.minute_ticks()') IS NOT NULL THEN
    _merged := coalesce(substring(pg_get_functiondef('public.minute_ticks()'::regprocedure) FROM 'Ticks: ([^\n]*)'), '');
  END IF;
  RAISE NOTICE 'MT-7300-RB: 7300 merged on this lane: %', nullif(_merged, '');
  IF _merged ~ '\mprocess-email-queue\M' THEN
    PERFORM cron.schedule('process-email-queue', '* * * * *', 'SELECT public.email_queue_tick();');
  END IF;
  IF _merged ~ '\mpublish-scheduled-posts\M' THEN
    PERFORM cron.schedule('publish-scheduled-posts', '* * * * *', 'SELECT public.publish_scheduled_posts_tick();');
  END IF;
  IF _merged ~ '\mmention-groups-tick\M' THEN
    PERFORM cron.schedule('mention-groups-tick', '* * * * *', 'SELECT public.mention_groups_tick();');
  END IF;
END
$restore$;

SELECT public.ops_alarm_set('cron:minute-ticks', false, '', '{}'::jsonb);
DROP FUNCTION IF EXISTS public.minute_ticks();

DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND command ~* 'drain_post_jobs') THEN
    RAISE EXCEPTION 'MT-7300-RB-001: process-post-jobs is not back on drain_post_jobs';
  END IF;
  RAISE NOTICE 'MT-7300-RB: every-minute jobs active now: %',
    (SELECT string_agg(jobname, ', ' ORDER BY jobname) FROM cron.job WHERE active AND schedule = '* * * * *');
END
$post$;

COMMIT;
