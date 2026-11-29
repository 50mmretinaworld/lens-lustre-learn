-- ═══════════════════════════════════════════════════════════════════════════
-- 20261129_7302 · EVIDENCE WHEN THE DATABASE STRUGGLES (item 28, speed step 4;
-- Owner "go" 29 Nov 2026).
--
-- WHY: the 27 Nov stall (12:12–13:02 IST) could be described from the logs but
-- not explained — what ran out is shown only by Supabase's charts, and the free
-- plan keeps them 24 hours. This keeps our own record, in our own database.
--
-- WHAT: public.stall_evidence_tick() reads pg_stat_activity once a minute (one
-- cheap query, from the existing every-minute job — no new cron job). Only when
-- the database is under strain does it save one row in public.ops_stall_snapshots:
--   · 8 or more queries running at once, or
--   · 3 or more waiting on a lock, or
--   · a member query running longer than 10 s, or
--   · 45 or more connections (the free plan allows 60).
-- The row holds the counts by state and wait, and the 8 longest running queries
-- with every quoted value and number MASKED (no member data). Rows older than
-- 30 days are removed once an hour. Members and the website can never read it.
--
-- minute_ticks() is rewritten for this lane with the ticks it already runs (its
-- own "Ticks:" line, the 7300/7301 rule) plus this one, placed FIRST so it sees
-- the database before the other ticks add their own work.
--
-- Rollback: supabase/rollback/20261129_7302_stall_evidence_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261129_7302_stall_evidence.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $pre$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  -- Checked by NAME (pg_proc), never by an exact argument list — the 7300 lesson.
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname = 'minute_ticks') THEN
    RAISE EXCEPTION 'MT-7302-PRE-001: minute_ticks() is missing — 7300/7301 not applied on this lane';
  END IF;
  IF to_regclass('public.ops_stall_snapshots') IS NOT NULL THEN
    RAISE EXCEPTION 'MT-7302-PRE-002: public.ops_stall_snapshots exists already';
  END IF;
END
$pre$;

CREATE TABLE public.ops_stall_snapshots (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  reason      text NOT NULL,
  total       integer NOT NULL,
  active      integer NOT NULL,
  idle_in_tx  integer NOT NULL,
  lock_waits  integer NOT NULL,
  longest_s   numeric,
  by_wait     jsonb NOT NULL DEFAULT '{}'::jsonb,
  top_queries jsonb NOT NULL DEFAULT '[]'::jsonb
);
-- P28: ops_stall_snapshots · 0 rows in normal use, at most 1 per minute of strain, kept 30 days · serves the hourly 30-day purge (at < …) and the PROBE's newest-first read; reviewed 2026-11-29.
CREATE INDEX ops_stall_snapshots_at_idx ON public.ops_stall_snapshots (at);
ALTER TABLE public.ops_stall_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_stall_snapshots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.ops_stall_snapshots_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.stall_evidence_tick()
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  s record;
  _reason text := '';
BEGIN
  SELECT count(*)                                                        AS total,
         count(*) FILTER (WHERE a.state = 'active')                      AS active,
         count(*) FILTER (WHERE a.state LIKE 'idle in transaction%')     AS idle_in_tx,
         count(*) FILTER (WHERE a.wait_event_type = 'Lock')              AS lock_waits,
         max(extract(epoch FROM (clock_timestamp() - a.query_start)))
           FILTER (WHERE a.state = 'active' AND a.backend_type = 'client backend'
                     AND a.pid <> pg_backend_pid())                     AS longest_s
    INTO s
    FROM pg_catalog.pg_stat_activity a
   WHERE a.datname = current_database();

  IF s.active >= 8 THEN _reason := _reason || 'active>=8 '; END IF;
  IF s.lock_waits >= 3 THEN _reason := _reason || 'lock_waits>=3 '; END IF;
  IF coalesce(s.longest_s, 0) > 10 THEN _reason := _reason || 'query>10s '; END IF;
  IF s.total >= 45 THEN _reason := _reason || 'connections>=45 '; END IF;

  IF _reason <> '' THEN
    INSERT INTO public.ops_stall_snapshots (reason, total, active, idle_in_tx, lock_waits, longest_s, by_wait, top_queries)
    SELECT trim(_reason), s.total, s.active, s.idle_in_tx, s.lock_waits, round(coalesce(s.longest_s, 0)::numeric, 1),
           coalesce((SELECT jsonb_object_agg(k, n) FROM (
              SELECT coalesce(a.state, '?') || ':' || coalesce(a.wait_event_type, '-') || '/' || coalesce(a.wait_event, '-') AS k, count(*) AS n
                FROM pg_catalog.pg_stat_activity a WHERE a.datname = current_database() GROUP BY 1) w), '{}'::jsonb),
           coalesce((SELECT jsonb_agg(q) FROM (
              SELECT round(extract(epoch FROM (clock_timestamp() - a.query_start))::numeric, 1) AS secs,
                     a.state, a.wait_event_type AS wait_type, a.wait_event AS wait, a.usename AS db_user,
                     left(a.application_name, 40) AS app,
                     left(regexp_replace(regexp_replace(a.query, '''[^'']*''', '?', 'g'), '[0-9]+', '#', 'g'), 200) AS query
                FROM pg_catalog.pg_stat_activity a
               WHERE a.datname = current_database() AND a.state <> 'idle' AND a.pid <> pg_backend_pid()
               ORDER BY a.query_start NULLS LAST
               LIMIT 8) q), '[]'::jsonb);
  END IF;

  IF extract(minute FROM now()) = 7 THEN
    DELETE FROM public.ops_stall_snapshots WHERE at < now() - interval '30 days';
  END IF;
  RETURN nullif(trim(_reason), '');
END
$fn$;
REVOKE ALL ON FUNCTION public.stall_evidence_tick() FROM PUBLIC, anon, authenticated;

-- minute_ticks(): this lane's ticks (its own "Ticks:" line) with the evidence tick FIRST.
DO $build$
DECLARE
  _merged text;
  _ticks text[] := ARRAY['stall-evidence']::text[];
  _calls text;
  t record;
BEGIN
  _merged := coalesce(substring(pg_get_functiondef('public.minute_ticks()'::regprocedure) FROM 'Ticks: ([^\n]*)'), '');
  IF _merged !~ '\mprocess-post-jobs\M' THEN
    RAISE EXCEPTION 'MT-7302-PRE-003: minute_ticks() does not read as 7300/7301 wrote it (Ticks: %)', _merged;
  END IF;
  _calls := E'  BEGIN\n    PERFORM public.stall_evidence_tick();\n  EXCEPTION WHEN OTHERS THEN\n    _failed := _failed || jsonb_build_object(''stall-evidence'', SQLSTATE || '' '' || left(SQLERRM, 200));\n  END;\n';
  FOR t IN SELECT * FROM (VALUES
      (1, 'process-email-queue',     'PERFORM public.email_queue_tick();'),
      (2, 'publish-scheduled-posts', 'PERFORM public.publish_scheduled_posts_tick();'),
      (3, 'mention-groups-tick',     'PERFORM public.mention_groups_tick();'),
      (4, 'process-post-jobs',       'PERFORM public.drain_post_jobs(100, interval ''20 seconds'');')
    ) AS v(ord, job, call) ORDER BY ord
  LOOP
    IF _merged ~ ('\m' || t.job || '\M') THEN
      _ticks := _ticks || t.job;
      _calls := _calls || format(E'  BEGIN\n    %s\n  EXCEPTION WHEN OTHERS THEN\n    _failed := _failed || jsonb_build_object(%L, SQLSTATE || '' '' || left(SQLERRM, 200));\n  END;\n',
                                 t.call, t.job);
    END IF;
  END LOOP;

  EXECUTE format($f$
CREATE OR REPLACE FUNCTION public.minute_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
-- Written by 20261129_7300/7301, evidence tick added by 20261129_7302, for this lane. Ticks: %s
DECLARE
  _t0 timestamptz := clock_timestamp();
  _failed jsonb := '{}'::jsonb;
BEGIN
%s
  BEGIN
    PERFORM public.ops_alarm_set('cron:minute-ticks', _failed <> '{}'::jsonb,
      format('%%s of the every-minute background ticks failed', (SELECT count(*) FROM jsonb_object_keys(_failed))),
      _failed);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'minute_ticks: alarm could not be written: %%', SQLERRM;
  END;
  RETURN jsonb_build_object('failed', _failed, 'ms', round(extract(epoch FROM clock_timestamp() - _t0) * 1000));
END
$fn$;$f$, array_to_string(_ticks, ', '), _calls);

  RAISE NOTICE 'MT-7302: minute_ticks() on lane % now runs: %', current_setting('p32.lane'), array_to_string(_ticks, ', ');
END
$build$;
REVOKE ALL ON FUNCTION public.minute_ticks() FROM PUBLIC, anon, authenticated;

DO $post$
DECLARE _def text := pg_get_functiondef('public.minute_ticks()'::regprocedure); _r text;
BEGIN
  IF _def !~ 'stall_evidence_tick\(\)' THEN RAISE EXCEPTION 'MT-7302-POST-001: minute_ticks() does not call the evidence tick'; END IF;
  IF has_table_privilege('anon', 'public.ops_stall_snapshots', 'SELECT')
     OR has_table_privilege('authenticated', 'public.ops_stall_snapshots', 'SELECT') THEN
    RAISE EXCEPTION 'MT-7302-POST-002: members could read ops_stall_snapshots';
  END IF;
  IF has_function_privilege('anon', 'public.stall_evidence_tick()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.stall_evidence_tick()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MT-7302-POST-003: stall_evidence_tick must not be callable by anon/authenticated';
  END IF;
  _r := public.stall_evidence_tick();   -- runs once now: proves it works (saves a row only if under strain)
  RAISE NOTICE 'MT-7302-POST: evidence tick ran now, strain: %', coalesce(_r, 'none');
END
$post$;

COMMIT;
