-- ROLLBACK · 20261129_7300. The four every-minute jobs again, exactly as they were before
-- (commands copied from 20261004_0002, 20261004_0006, 20261004_0007 and 20261113_0100), then
-- minute_ticks() is dropped. The ops alarm 'cron:minute-ticks' is closed if it was open.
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
SELECT cron.schedule('process-email-queue', '* * * * *', 'SELECT public.email_queue_tick();');
SELECT cron.schedule('publish-scheduled-posts', '* * * * *', 'SELECT public.publish_scheduled_posts_tick();');
SELECT cron.schedule('mention-groups-tick', '* * * * *', $cron$SELECT public.mention_groups_tick();$cron$);

SELECT public.ops_alarm_set('cron:minute-ticks', false, '', '{}'::jsonb);
DROP FUNCTION IF EXISTS public.minute_ticks();

DO $post$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE active AND schedule = '* * * * *'
        AND jobname IN ('process-post-jobs', 'process-email-queue', 'publish-scheduled-posts', 'mention-groups-tick')) <> 4 THEN
    RAISE EXCEPTION 'MT-7300-RB-001: the four every-minute jobs are not all back';
  END IF;
END
$post$;

COMMIT;
