-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261203_7600 (A1: spread cron jobs, trim realtime).
-- The 7 jobs back on their old minutes (same names, same commands) and the 9
-- tables back into supabase_realtime (only those missing).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
END
$lane$;

SELECT cron.schedule('ops-monitor-tick',            '*/5 * * * *',  'SELECT public.ops_monitor_tick()');
SELECT cron.schedule('video-source-housekeeping',   '*/5 * * * *',  'SELECT public.video_source_housekeeping();');
SELECT cron.schedule('ops-video-alarms',            '*/15 * * * *', 'SELECT public.ops_video_alarms()');
SELECT cron.schedule('notification-delivery-alarm', '*/15 * * * *', 'SELECT public.notification_delivery_alarm_tick();');
SELECT cron.schedule('p1-backfill-last-seen',       '*/30 * * * *', 'SELECT public.backfill_last_seen();');
SELECT cron.schedule('purge-cron-history',          '17 * * * *',   'CALL public.purge_cron_run_details();');
SELECT cron.schedule('first-post-reminders',        '17 * * * *',   'SELECT public.first_post_reminders_tick();');

DO $rb$
DECLARE t text; _done text[] := '{}';
BEGIN
  FOREACH t IN ARRAY ARRAY['certificates','competitions','featured_artists','image_comments','image_reactions',
                           'journal_articles','photo_of_the_day','post_comments','post_shares']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      _done := _done || t;
    END IF;
  END LOOP;
  RAISE NOTICE 'A1-7600 ROLLBACK lane % · jobs on old minutes · realtime re-added: %',
    current_setting('p32.lane'), coalesce(nullif(array_to_string(_done, ', '), ''), '-');
END
$rb$;

COMMIT;
