-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261203_7600 (A1: spread cron jobs, trim realtime).
-- Puts each moved job back on its old schedule (only if it still has the new
-- one) and puts the 9 tables back into supabase_realtime (only if missing).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $rb$
DECLARE t record; _id bigint; _now text; _done text[] := '{}';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;

  FOR t IN SELECT * FROM (VALUES
      ('ops-monitor-tick',            '*/5 * * * *',  '1-59/5 * * * *'),
      ('apply-scheduled-boosts',      '*/5 * * * *',  '2-59/5 * * * *'),
      ('video-source-housekeeping',   '*/5 * * * *',  '4-59/5 * * * *'),
      ('ops-video-alarms',            '*/15 * * * *', '5-59/15 * * * *'),
      ('notification-delivery-alarm', '*/15 * * * *', '10-59/15 * * * *'),
      ('p1-backfill-last-seen',       '*/30 * * * *', '13,43 * * * *'),
      ('purge-cron-history',          '17 * * * *',   '29 * * * *'),
      ('first-post-reminders',        '17 * * * *',   '31 * * * *'),
      ('autoscale-ad-traffic',        '0 */6 * * *',  '7 */6 * * *')
    ) AS v(job, old_s, new_s)
  LOOP
    SELECT jobid, schedule INTO _id, _now FROM cron.job WHERE jobname = t.job;
    IF _id IS NOT NULL AND _now = t.new_s THEN
      PERFORM cron.alter_job(job_id := _id, schedule := t.old_s);
      _done := _done || t.job;
    END IF;
    _id := NULL; _now := NULL;
  END LOOP;

  FOR t IN SELECT unnest(ARRAY['certificates','competitions','featured_artists','image_comments','image_reactions',
                               'journal_articles','photo_of_the_day','post_comments','post_shares']) AS tbl
  LOOP
    IF to_regclass('public.' || t.tbl) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t.tbl) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t.tbl);
      _done := _done || ('realtime+' || t.tbl);
    END IF;
  END LOOP;

  RAISE NOTICE 'A1-7600 ROLLBACK lane % · restored: %', current_setting('p32.lane'), coalesce(nullif(array_to_string(_done, ', '), ''), '-');
END
$rb$;

COMMIT;
