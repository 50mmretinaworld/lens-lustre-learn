-- ═══════════════════════════════════════════════════════════════════════════
-- 20261203_7600 · A1 — LIVE DATABASE OUT OF MEMORY: spread the jobs, trim realtime.
-- Owner 3 Dec 2026: "go A1" (plan: _control\out\OWNER\A1-DATABASE-MEMORY-PLAN-2026-12-03.md).
--
-- MEASURED (production, 2–3 Dec; PROBE 7510 + 7302): Nano 0.5 GB, DB 132 MB,
-- 21 connections. Every 15 minutes up to 10 cron jobs START IN THE SAME MINUTE
-- (*/3, */5 ×3, */15 ×2, */30 and the two every-minute ones meet at :00/:30),
-- each a new database process → memory jump → swap → a few-second freeze.
-- 48 / 42 / 55 "active>=8" stall snapshots on 30 Nov / 1 Dec / 2 Dec.
--
--   1 SPREAD   same jobs, same command, same frequency — a different minute.
--              Worst minute 10 → 5 (10 minutes a day; otherwise ≤ 4); minutes
--              with 8+ jobs 96/day → 0. Seven jobs move. apply-scheduled-boosts
--              and autoscale-ad-traffic were created outside git and stay put
--              (J4: no cron.alter_job; a re-schedule must be a literal
--              cron.schedule of the job's git command).
--              PRE-CHECK first: every job must exist with its git command and
--              either the old or the new schedule — anything else refuses and
--              nothing changes.
--   2 TRIM     9 tables leave the supabase_realtime publication. Nothing listens
--              to them (src: no postgres_changes on them; realtimeCounts.test.ts
--              already forbids post_comments / post_shares). The 20 listened-to
--              tables stay.
--
-- No job removed, none less often, no function changed.
-- Rollback: supabase/rollback/20261203_7600_cron_stagger_realtime_trim_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261203_7600_cron_stagger_realtime_trim.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $pre$
DECLARE t record; _cmd text; _now text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
  FOR t IN SELECT * FROM (VALUES
      ('ops-monitor-tick',            '*/5 * * * *',  '1-59/5 * * * *',   'SELECT public.ops_monitor_tick()'),
      ('video-source-housekeeping',   '*/5 * * * *',  '2-59/5 * * * *',   'SELECT public.video_source_housekeeping()'),
      ('ops-video-alarms',            '*/15 * * * *', '4-59/15 * * * *',  'SELECT public.ops_video_alarms()'),
      ('notification-delivery-alarm', '*/15 * * * *', '14-59/15 * * * *', 'SELECT public.notification_delivery_alarm_tick()'),
      ('p1-backfill-last-seen',       '*/30 * * * *', '8,38 * * * *',     'SELECT public.backfill_last_seen()'),
      ('purge-cron-history',          '17 * * * *',   '26 * * * *',       'CALL public.purge_cron_run_details()'),
      ('first-post-reminders',        '17 * * * *',   '32 * * * *',       'SELECT public.first_post_reminders_tick()')
    ) AS v(job, old_s, new_s, cmd)
  LOOP
    SELECT schedule, regexp_replace(rtrim(btrim(command), ';'), '\s+', ' ', 'g') INTO _now, _cmd
      FROM cron.job WHERE jobname = t.job;
    IF _now IS NULL THEN
      RAISE EXCEPTION 'A1-7600-PRE-001: job % is not on this lane — nothing changed', t.job;
    ELSIF _now NOT IN (t.old_s, t.new_s) THEN
      RAISE EXCEPTION 'A1-7600-PRE-002: job % has schedule "%" (expected "%" or "%") — nothing changed', t.job, _now, t.old_s, t.new_s;
    ELSIF _cmd <> t.cmd THEN
      RAISE EXCEPTION 'A1-7600-PRE-003: job % runs "%" (git says "%") — nothing changed', t.job, _cmd, t.cmd;
    END IF;
    _now := NULL; _cmd := NULL;
  END LOOP;
END
$pre$;

-- ── 1 SPREAD: same name + same command = pg_cron updates that job's schedule ──
SELECT cron.schedule('ops-monitor-tick',            '1-59/5 * * * *',   'SELECT public.ops_monitor_tick()');
SELECT cron.schedule('video-source-housekeeping',   '2-59/5 * * * *',   'SELECT public.video_source_housekeeping();');
SELECT cron.schedule('ops-video-alarms',            '4-59/15 * * * *',  'SELECT public.ops_video_alarms()');
SELECT cron.schedule('notification-delivery-alarm', '14-59/15 * * * *', 'SELECT public.notification_delivery_alarm_tick();');
SELECT cron.schedule('p1-backfill-last-seen',       '8,38 * * * *',     'SELECT public.backfill_last_seen();');
SELECT cron.schedule('purge-cron-history',          '26 * * * *',       'CALL public.purge_cron_run_details();');
SELECT cron.schedule('first-post-reminders',        '32 * * * *',       'SELECT public.first_post_reminders_tick();');

-- ── 2 TRIM realtime ──────────────────────────────────────────────────────────
DO $trim$
DECLARE t text; _dropped text[] := '{}';
BEGIN
  FOREACH t IN ARRAY ARRAY['certificates','competitions','featured_artists','image_comments','image_reactions',
                           'journal_articles','photo_of_the_day','post_comments','post_shares']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t);
      _dropped := _dropped || t;
    END IF;
  END LOOP;
  RAISE NOTICE 'A1-7600 lane % · 7 jobs on their new minutes · realtime dropped: %',
    current_setting('p32.lane'), coalesce(nullif(array_to_string(_dropped, ', '), ''), '-');
END
$trim$;

COMMIT;
