-- ═══════════════════════════════════════════════════════════════════════════
-- 20261203_7600 · A1 — LIVE DATABASE OUT OF MEMORY: spread the jobs, trim realtime.
-- Owner 3 Dec 2026: "go A1" (plan: _control\out\OWNER\A1-DATABASE-MEMORY-PLAN-2026-12-03.md).
--
-- MEASURED (production, 2–3 Dec; PROBE 7510 + 7302): Nano 0.5 GB, DB 132 MB,
-- 21 connections. Every 15 minutes up to 10 cron jobs START IN THE SAME MINUTE
-- (*/3, */5 ×3, */15 ×2, */30 and the two every-minute ones all meet at :00/:30),
-- each a new database process → memory jump → swap → a few-second freeze.
-- 48 / 42 / 55 "active>=8" stall snapshots on 30 Nov / 1 Dec / 2 Dec.
--
--   1 SPREAD   same jobs, same frequency, different minute. Worst minute 10 → 5
--              (twice a day; otherwise ≤ 4); minutes with 8+ jobs 96/day → 0.
--              A job is moved ONLY if it still has the schedule written below
--              as "old"; already moved = left; anything else = refuse (nothing changes).
--   2 TRIM     9 tables leave the supabase_realtime publication. Nothing listens
--              to them (src: no postgres_changes on them; realtimeCounts.test.ts
--              already forbids post_comments / post_shares). Less WAL decoding on
--              every like, comment and share. The 20 listened-to tables stay.
--
-- No job removed, no job less often, no function changed.
-- Rollback: supabase/rollback/20261203_7600_cron_stagger_realtime_trim_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261203_7600_cron_stagger_realtime_trim.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $a1$
DECLARE
  t record;
  _id bigint;
  _now text;
  _moved text[] := '{}';
  _kept text[] := '{}';
  _absent text[] := '{}';
  _dropped text[] := '{}';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;

  -- ── 1 SPREAD ───────────────────────────────────────────────────────────────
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
    IF _id IS NULL THEN
      _absent := _absent || t.job;                      -- this lane never ran it
    ELSIF _now = t.new_s THEN
      _kept := _kept || t.job;                          -- already moved (re-run)
    ELSIF _now = t.old_s THEN
      PERFORM cron.alter_job(job_id := _id, schedule := t.new_s);
      _moved := _moved || format('%s %s→%s', t.job, t.old_s, t.new_s);
    ELSE
      RAISE EXCEPTION 'A1-7600-PRE-001: job % has schedule "%" (expected "%" or "%") — nothing changed', t.job, _now, t.old_s, t.new_s;
    END IF;
    _id := NULL; _now := NULL;
  END LOOP;

  -- ── 2 TRIM realtime ────────────────────────────────────────────────────────
  FOR t IN SELECT unnest(ARRAY['certificates','competitions','featured_artists','image_comments','image_reactions',
                               'journal_articles','photo_of_the_day','post_comments','post_shares']) AS tbl
  LOOP
    IF EXISTS (SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t.tbl) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', t.tbl);
      _dropped := _dropped || t.tbl;
    END IF;
  END LOOP;

  RAISE NOTICE 'A1-7600 lane % · moved: % · already: % · not on this lane: % · realtime dropped: %',
    current_setting('p32.lane'),
    coalesce(nullif(array_to_string(_moved, '; '), ''), '-'),
    coalesce(nullif(array_to_string(_kept, ', '), ''), '-'),
    coalesce(nullif(array_to_string(_absent, ', '), ''), '-'),
    coalesce(nullif(array_to_string(_dropped, ', '), ''), '-');
END
$a1$;

COMMIT;
