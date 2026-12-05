-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7710 · ONE BACKGROUND JOB INSTEAD OF ~30 (memory plan 2; Owner
-- "go plan 2" + "every 8 hours" 5 Dec 2026; page 3i1Q5eL3Sx8YbuhiEFYQLD).
-- Lanes: staging, production.
--
-- MEASURED 5 Dec (PROBE 7700, read only): production 32 cron jobs, 4,672 job
-- starts a day, 3–5 starting in the same minute; staging 30 jobs, 4,691 starts.
-- 0 failures in 72 h on either lane. Every start is a new database process; the
-- free-plan database is short of memory (commitment SEVERE, swap ~450 MB).
--
-- WHAT CHANGES
--   1. public.cron_tasks holds the folded jobs — copied from THIS lane's
--      cron.job (each lane keeps exactly what it ran: the 7300 rule), each with
--      its own schedule, command, next-due time and last result.
--   2. The allow-listed job 'process-post-jobs' (J4: no new job name) now runs
--      CALL public.cron_dispatch(); once a minute. The procedure runs every due
--      task in order (job engine first, then the every-minute ticks, then the
--      rest), each in its own sub-transaction (one failing never stops the
--      others), and COMMITs after each task. It stops starting tasks after 40 s;
--      what is left stays due for the next minute.
--   3. These stay separate jobs, with a reason:
--        purge-cron-history  CALL with COMMIT per batch (P6) · moves :26 → :28 so
--                            it never starts with ops-monitor-tick (1-59/5)
--        p26-audit-retention CALL with COMMIT per batch, once a day
--        ops-monitor-tick    the independent watchdog; it now also raises
--                            'cron:dispatch-stale' if the one job stops starting
--        judging-invariants-nightly  untouched (judging work is stopped, Owner)
--   4. "For you" learning (refresh-feed-scores) runs at 00:30, 08:30 and 16:30
--      UTC (06:00 / 14:00 / 22:00 IST) instead of every 3 minutes, and may read
--      12 hours per run (was 6). Freshness is computed when the feed is read, so
--      a new post still shows at once. Largest 8-hour volume in 7 days
--      (production): 301 rows per source — far below the 10,000 batch cap.
--   5. A failing task raises ops alarm 'cron:dispatch' (the cron run itself now
--      reports success). A new task may only be added through the job engine
--      (command SELECT public.cron_run('<task>');) — a trigger refuses anything
--      else, so the J4 ratchet holds inside the table too.
-- RESULT: ~1,754 starts a day instead of ~4,670 (−62 %), at most 2 at once.
--
-- Not re-runnable (PRE-001). Rollback (the jobs this lane ran, exactly as they were):
--   supabase/rollback/20261205_7710_one_background_job_ROLLBACK.sql
-- PROBE: supabase/migrations/PROBE_20261205_7710_one_background_job.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE
  r record;
  _fold text[] := ARRAY[
    'apply-scheduled-boosts', 'autoscale-ad-traffic', 'backup-reminder', 'competition-fullsize-retire',
    'emit-birthday-notifications', 'expire-gift-credits', 'first-post-reminders', 'job-engine-tick',
    'magazine-sweep', 'mark-expiring-post-drafts', 'notification-delivery-alarm',
    'notification-stray-writer-check', 'notification-weekly-summary', 'ops-video-alarms',
    'p1-backfill-last-seen', 'prune-client-errors', 'prune-old-notifications', 'purge-client-telemetry',
    'purge-feed-signals', 'purge-user-block-notices', 'refresh-feed-scores', 'rollup-engagement-daily',
    'send-reengagement-emails', 'stories-cleanup', 'video-housekeeping', 'video-orphan-sweep',
    'video-source-housekeeping', 'video-source-unposted-cleanup'];
  _stay text[] := ARRAY['process-post-jobs', 'purge-cron-history', 'p26-audit-retention',
                        'ops-monitor-tick', 'judging-invariants-nightly'];
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  IF to_regclass('public.cron_tasks') IS NOT NULL THEN
    RAISE EXCEPTION 'OB-7710-PRE-001: public.cron_tasks exists already — this file runs once';
  END IF;
  IF coalesce(current_setting('cron.timezone', true), 'GMT') NOT IN ('GMT', 'UTC') THEN
    RAISE EXCEPTION 'OB-7710-PRE-002: cron.timezone is % — cron_next_due() reads schedules in UTC', current_setting('cron.timezone', true);
  END IF;
  IF to_regprocedure('public.ops_alarm_set(text, boolean, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'OB-7710-PRE-003: public.ops_alarm_set is missing on this lane';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND schedule = '* * * * *'
                   AND btrim(command) = 'SELECT public.minute_ticks();') THEN
    RAISE EXCEPTION 'OB-7710-PRE-004: process-post-jobs is not "SELECT public.minute_ticks();" once a minute';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-cron-history' AND active AND schedule = '26 * * * *'
                   AND btrim(command) = 'CALL public.purge_cron_run_details();') THEN
    RAISE EXCEPTION 'OB-7710-PRE-005: purge-cron-history is not as in git (26 * * * *, CALL public.purge_cron_run_details();)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ops-monitor-tick' AND active AND schedule = '1-59/5 * * * *'
                   AND btrim(command) ~ '^SELECT public\.ops_monitor_tick\(\);?$') THEN
    RAISE EXCEPTION 'OB-7710-PRE-006: ops-monitor-tick is not as in git (1-59/5, SELECT public.ops_monitor_tick())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-feed-scores' AND active AND schedule = '*/3 * * * *'
                   AND btrim(command) ~ '^SELECT public\.feed_scores_refresh\(\);?$') THEN
    RAISE EXCEPTION 'OB-7710-PRE-007: refresh-feed-scores is not as in git (*/3, SELECT public.feed_scores_refresh())';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feed_score_config WHERE key = 'window_hours' AND value = 6) THEN
    RAISE EXCEPTION 'OB-7710-PRE-008: feed_score_config window_hours is not 6';
  END IF;
  -- every other job must be one we fold, active, and a plain single SELECT of a public function
  -- (no CALL, no COMMIT, no second statement, no HTTP or vault in the command) — otherwise change nothing.
  FOR r IN SELECT jobname, schedule, active, command FROM cron.job WHERE NOT (jobname = ANY (_stay)) LOOP
    IF NOT (r.jobname = ANY (_fold)) THEN
      RAISE EXCEPTION 'OB-7710-PRE-009: job % is not on this file''s fold list — nothing changed', r.jobname;
    END IF;
    IF NOT r.active THEN
      RAISE EXCEPTION 'OB-7710-PRE-010: job % is paused on this lane — nothing changed', r.jobname;
    END IF;
    -- rollup-engagement-daily runs two SELECTs (yesterday, then today): a command may be 1–3 plain SELECTs,
    -- each of a public function; cron_task_run() runs them in order, all-or-nothing as pg_cron did.
    -- (blank = only spaces, tabs or line breaks: btrim() trims spaces only, and this command starts with a line break)
    IF EXISTS (SELECT 1 FROM unnest(regexp_split_to_array(r.command, ';')) AS s(stmt)
                WHERE stmt !~ '^\s*$' AND stmt !~* '^\s*SELECT\s+public\.[a-z_][a-z0-9_]*\s*\(')
       OR (SELECT count(*) FROM unnest(regexp_split_to_array(r.command, ';')) AS s(stmt) WHERE stmt !~ '^\s*$') NOT BETWEEN 1 AND 3
       OR r.command ~* '\m(CALL|COMMIT|ROLLBACK)\M' OR r.command ~* 'net\s*\.\s*http_|vault\s*\.' THEN
      RAISE EXCEPTION 'OB-7710-PRE-011: job % is not 1–3 plain SELECTs of public functions — nothing changed', r.jobname;
    END IF;
  END LOOP;
END
$pre$;

-- ── 1 · the task table ──────────────────────────────────────────────────────
CREATE TABLE public.cron_tasks (
  task             text        PRIMARY KEY,
  ord              integer     NOT NULL,
  schedule         text        NOT NULL,
  command          text        NOT NULL,
  enabled          boolean     NOT NULL DEFAULT true,
  next_due_at      timestamptz NOT NULL,
  schedule_before  text,
  last_started_at  timestamptz,
  last_ms          integer,
  last_ok          boolean,
  last_error       text,
  runs             bigint      NOT NULL DEFAULT 0,
  fails            bigint      NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- P28: cron_tasks · ~28 rows, one per folded background job · primary key only, read once a minute by cron_dispatch(); reviewed 2026-12-05.
COMMENT ON TABLE public.cron_tasks IS
'20261205_7710: the background jobs run by the one cron job process-post-jobs (CALL public.cron_dispatch()). schedule_before = the cron schedule the job had before (rollback). No client access.';
ALTER TABLE public.cron_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cron_tasks FROM PUBLIC, anon, authenticated;

-- ── 2 · five-field cron in UTC: the set of one field, and the next due minute ─
CREATE FUNCTION public.cron_field_set(_f text, _lo integer, _hi integer)
RETURNS integer[]
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $fn$
-- Digits, *, ranges a-b, steps /n and lists only (what every job here uses). 'a/n' = a-hi/n (vixie).
DECLARE
  _part text;
  _m text[];
  _a integer;
  _b integer;
  _st integer;
  _out integer[] := '{}';
BEGIN
  IF _f IS NULL OR _f !~ '^[0-9*,/-]+$' THEN
    RAISE EXCEPTION 'cron_field_set: field "%" is not supported', _f USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOREACH _part IN ARRAY string_to_array(_f, ',') LOOP
    _m := regexp_match(_part, '^(\*|[0-9]+(?:-[0-9]+)?)(?:/([0-9]+))?$');
    IF _m IS NULL THEN
      RAISE EXCEPTION 'cron_field_set: "%" is not a cron field part', _part USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _st := coalesce(_m[2]::integer, 1);
    IF _m[1] = '*' THEN
      _a := _lo; _b := _hi;
    ELSIF position('-' IN _m[1]) > 0 THEN
      _a := split_part(_m[1], '-', 1)::integer; _b := split_part(_m[1], '-', 2)::integer;
    ELSE
      _a := _m[1]::integer; _b := CASE WHEN _m[2] IS NULL THEN _a ELSE _hi END;
    END IF;
    IF _st < 1 OR _a < _lo OR _b > _hi OR _a > _b THEN
      RAISE EXCEPTION 'cron_field_set: "%" is outside %-%', _part, _lo, _hi USING ERRCODE = 'invalid_parameter_value';
    END IF;
    FOR i IN _a.._b BY _st LOOP
      _out := _out || i;
    END LOOP;
  END LOOP;
  RETURN (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(_out) AS x);
END
$fn$;

CREATE FUNCTION public.cron_next_due(_expr text, _after timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $fn$
-- The first whole minute strictly after _after that matches the five-field cron _expr, read in UTC
-- (cron.timezone is GMT on both lanes; PRE-002). Day rule as pg_cron/vixie: when day-of-month and
-- day-of-week are both restricted (neither starts with *), a day matches either; otherwise both.
DECLARE
  _f text[] := regexp_split_to_array(btrim(_expr), '\s+');
  _mins integer[];
  _hrs integer[];
  _doms integer[];
  _mons integer[];
  _dows integer[];
  _dom_star boolean;
  _dow_star boolean;
  _t timestamp;
  _d date;
  _ok boolean;
  _h integer;
  _mi integer;
BEGIN
  IF array_length(_f, 1) <> 5 THEN
    RAISE EXCEPTION 'cron_next_due: "%" is not a five-field cron schedule', _expr USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _mins := public.cron_field_set(_f[1], 0, 59);
  _hrs  := public.cron_field_set(_f[2], 0, 23);
  _doms := public.cron_field_set(_f[3], 1, 31);
  _mons := public.cron_field_set(_f[4], 1, 12);
  _dows := (SELECT array_agg(DISTINCT CASE WHEN x = 7 THEN 0 ELSE x END) FROM unnest(public.cron_field_set(_f[5], 0, 7)) AS x);
  _dom_star := left(_f[3], 1) = '*';
  _dow_star := left(_f[5], 1) = '*';
  _t := date_trunc('minute', _after AT TIME ZONE 'UTC') + interval '1 minute';
  _d := _t::date;
  FOR i IN 0..2930 LOOP
    _ok := extract(month FROM _d)::integer = ANY (_mons) AND CASE
             WHEN _dom_star AND _dow_star THEN true
             WHEN _dom_star THEN extract(dow FROM _d)::integer = ANY (_dows)
             WHEN _dow_star THEN extract(day FROM _d)::integer = ANY (_doms)
             ELSE extract(day FROM _d)::integer = ANY (_doms) OR extract(dow FROM _d)::integer = ANY (_dows)
           END;
    IF _ok THEN
      FOREACH _h IN ARRAY _hrs LOOP
        CONTINUE WHEN _d = _t::date AND _h < extract(hour FROM _t)::integer;
        FOREACH _mi IN ARRAY _mins LOOP
          CONTINUE WHEN _d = _t::date AND _h = extract(hour FROM _t)::integer AND _mi < extract(minute FROM _t)::integer;
          RETURN (_d + make_time(_h, _mi, 0)) AT TIME ZONE 'UTC';
        END LOOP;
      END LOOP;
    END IF;
    _d := _d + 1;
  END LOOP;
  RETURN NULL;
END
$fn$;

-- self-test (5 Dec 2026 is a Saturday): a wrong answer refuses the whole file
DO $selftest$
DECLARE
  v record;
  _got timestamptz;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('* * * * *',        '2026-12-05 07:20:00.3+00', '2026-12-05 07:21:00+00'),
      ('1-59/5 * * * *',   '2026-12-05 07:16:00+00',   '2026-12-05 07:21:00+00'),
      ('2-59/5 * * * *',   '2026-12-05 07:57:10+00',   '2026-12-05 08:02:00+00'),
      ('*/3 * * * *',      '2026-12-05 07:18:30+00',   '2026-12-05 07:21:00+00'),
      ('14-59/15 * * * *', '2026-12-05 07:14:00+00',   '2026-12-05 07:29:00+00'),
      ('8,38 * * * *',     '2026-12-05 07:38:00+00',   '2026-12-05 08:08:00+00'),
      ('0 */6 * * *',      '2026-12-05 06:00:00+00',   '2026-12-05 12:00:00+00'),
      ('30 0,8,16 * * *',  '2026-12-05 07:20:00+00',   '2026-12-05 08:30:00+00'),
      ('30 0,8,16 * * *',  '2026-12-05 16:30:00+00',   '2026-12-06 00:30:00+00'),
      ('10 4 * * *',       '2026-12-31 05:00:00+00',   '2027-01-01 04:10:00+00'),
      ('41 2-8 * * 1',     '2026-12-05 07:20:00+00',   '2026-12-07 02:41:00+00'),
      ('41 2-8 * * 1',     '2026-12-07 02:41:00+00',   '2026-12-07 03:41:00+00'),
      ('0 8 * * 1',        '2026-12-05 07:20:00+00',   '2026-12-07 08:00:00+00'),
      ('0 0 * * 7',        '2026-12-05 07:20:00+00',   '2026-12-06 00:00:00+00'),
      ('0 0 1 * 1',        '2026-12-05 07:20:00+00',   '2026-12-07 00:00:00+00'),
      ('0 0 29 2 *',       '2026-12-05 07:20:00+00',   '2028-02-29 00:00:00+00')
    ) AS t(expr, after_at, want)
  LOOP
    _got := public.cron_next_due(v.expr, v.after_at::timestamptz);
    IF _got IS DISTINCT FROM v.want::timestamptz THEN
      RAISE EXCEPTION 'OB-7710-SELFTEST: cron_next_due(%, %) = %, expected %', v.expr, v.after_at, _got, v.want;
    END IF;
  END LOOP;
END
$selftest$;

-- ── 3 · run one task (own sub-transaction, result recorded) ──────────────────
CREATE FUNCTION public.cron_task_run(_task text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  _r public.cron_tasks;
  _t0 timestamptz := clock_timestamp();
  _ok boolean := true;
  _err text;
  _stmt text;
BEGIN
  SELECT * INTO _r FROM public.cron_tasks WHERE task = _task FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('lock_timeout', '10s', true);
  BEGIN
    -- 1–3 plain SELECTs (checked at copy time, PRE-011), in order; one failing undoes all of them.
    FOREACH _stmt IN ARRAY regexp_split_to_array(_r.command, ';') LOOP
      CONTINUE WHEN _stmt ~ '^\s*$';
      EXECUTE _stmt;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    _ok := false;
    _err := SQLSTATE || ' ' || left(SQLERRM, 300);
  END;
  UPDATE public.cron_tasks
     SET last_started_at = _t0,
         last_ms         = round(extract(epoch FROM clock_timestamp() - _t0) * 1000)::integer,
         last_ok         = _ok,
         last_error      = CASE WHEN _ok THEN NULL ELSE _err END,
         runs            = runs + 1,
         fails           = fails + CASE WHEN _ok THEN 0 ELSE 1 END,
         next_due_at     = coalesce(public.cron_next_due(schedule, _t0), _t0 + interval '1 day')
   WHERE task = _task;
  RETURN _ok;
END
$fn$;

-- ── 4 · alarms: a failed task, and (from the watchdog) the one job not starting ─
CREATE FUNCTION public.cron_dispatch_alarm()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  _bad jsonb;
BEGIN
  SELECT coalesce(jsonb_object_agg(task, last_error), '{}'::jsonb) INTO _bad
    FROM public.cron_tasks WHERE last_ok = false;
  PERFORM public.ops_alarm_set('cron:dispatch', _bad <> '{}'::jsonb,
    format('%s background task(s) failed on their last run', (SELECT count(*) FROM jsonb_object_keys(_bad))),
    _bad);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cron_dispatch_alarm: %', SQLERRM;
END
$fn$;

CREATE FUNCTION public.cron_dispatch_watch()
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
-- Called by ops-monitor-tick (its own cron job). Never throws.
DECLARE
  _last timestamptz;
BEGIN
  SELECT coalesce(max(last_started_at), min(created_at)) INTO _last
    FROM public.cron_tasks WHERE task IN ('job-engine-tick', 'minute-ticks');
  PERFORM public.ops_alarm_set('cron:dispatch-stale', _last < now() - interval '10 minutes',
    'The one background job (process-post-jobs) has not started the every-minute tasks for 10 minutes',
    jsonb_build_object('last_started_at', _last));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'cron_dispatch_watch: %', SQLERRM;
END
$fn$;

-- ── 5 · the dispatcher (a PROCEDURE: no SET clause, not SECURITY DEFINER, so it may COMMIT;
--        the same shape as purge_cron_run_details, which pg_cron CALLs every hour) ──
CREATE PROCEDURE public.cron_dispatch()
LANGUAGE plpgsql
AS $fn$
DECLARE
  _t0 timestamptz := clock_timestamp();
  _task text;
  _done text[] := '{}';
BEGIN
  IF NOT pg_catalog.pg_try_advisory_lock(2026120577) THEN
    RETURN;   -- a run is still going
  END IF;
  LOOP
    EXIT WHEN pg_catalog.clock_timestamp() - _t0 > interval '40 seconds';
    _task := NULL;
    SELECT c.task INTO _task FROM public.cron_tasks c
     WHERE c.enabled AND c.next_due_at <= pg_catalog.clock_timestamp() AND NOT (c.task = ANY (_done))
     ORDER BY c.ord, c.task
     LIMIT 1;
    EXIT WHEN _task IS NULL;
    _done := _done || _task;
    PERFORM public.cron_task_run(_task);
    COMMIT;
  END LOOP;
  PERFORM public.cron_dispatch_alarm();
  COMMIT;
  PERFORM pg_catalog.pg_advisory_unlock(2026120577);
END
$fn$;

REVOKE ALL ON FUNCTION public.cron_field_set(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_next_due(text, timestamptz)      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_task_run(text)                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_dispatch_alarm()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_dispatch_watch()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON PROCEDURE public.cron_dispatch()                      FROM PUBLIC, anon, authenticated;

-- ── 6 · copy this lane's jobs into the table ────────────────────────────────
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at, schedule_before)
VALUES ('minute-ticks', 2, '* * * * *', 'SELECT public.minute_ticks();',
        public.cron_next_due('* * * * *', now()), NULL);

INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at, schedule_before)
SELECT j.jobname,
       CASE WHEN j.jobname = 'job-engine-tick' THEN 1 ELSE 10 END,
       CASE WHEN j.jobname = 'refresh-feed-scores' THEN '30 0,8,16 * * *' ELSE j.schedule END,
       j.command,
       public.cron_next_due(CASE WHEN j.jobname = 'refresh-feed-scores' THEN '30 0,8,16 * * *' ELSE j.schedule END, now()),
       j.schedule
  FROM cron.job j
 WHERE j.jobname NOT IN ('process-post-jobs', 'purge-cron-history', 'p26-audit-retention',
                         'ops-monitor-tick', 'judging-invariants-nightly');

-- from now on a task is added only through the job engine (J4 inside the table)
CREATE FUNCTION public.cron_tasks_engine_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.task = OLD.task AND NEW.command = OLD.command THEN
    RETURN NEW;
  END IF;
  IF NEW.command = format('SELECT public.cron_run(%L);', NEW.task) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'J4: a new background task goes through the job engine — its command must be SELECT public.cron_run(''%'');', NEW.task
    USING ERRCODE = 'check_violation';
END
$fn$;
REVOKE ALL ON FUNCTION public.cron_tasks_engine_only() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER cron_tasks_engine_only BEFORE INSERT OR UPDATE OF task, command ON public.cron_tasks
  FOR EACH ROW EXECUTE FUNCTION public.cron_tasks_engine_only();

-- ── 7 · "For you" learning every 8 hours reads up to 12 hours per run ────────
UPDATE public.feed_score_config SET value = 12, updated_at = now() WHERE key = 'window_hours';

-- ── 8 · the cron jobs: one runs the tasks; the folded ones go ───────────────
SELECT cron.schedule('process-post-jobs', '* * * * *', 'CALL public.cron_dispatch();');

DO $unschedule$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'apply-scheduled-boosts') THEN PERFORM cron.unschedule('apply-scheduled-boosts'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'autoscale-ad-traffic') THEN PERFORM cron.unschedule('autoscale-ad-traffic'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'backup-reminder') THEN PERFORM cron.unschedule('backup-reminder'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'competition-fullsize-retire') THEN PERFORM cron.unschedule('competition-fullsize-retire'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'emit-birthday-notifications') THEN PERFORM cron.unschedule('emit-birthday-notifications'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expire-gift-credits') THEN PERFORM cron.unschedule('expire-gift-credits'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'first-post-reminders') THEN PERFORM cron.unschedule('first-post-reminders'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'job-engine-tick') THEN PERFORM cron.unschedule('job-engine-tick'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep') THEN PERFORM cron.unschedule('magazine-sweep'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mark-expiring-post-drafts') THEN PERFORM cron.unschedule('mark-expiring-post-drafts'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notification-delivery-alarm') THEN PERFORM cron.unschedule('notification-delivery-alarm'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notification-stray-writer-check') THEN PERFORM cron.unschedule('notification-stray-writer-check'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notification-weekly-summary') THEN PERFORM cron.unschedule('notification-weekly-summary'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ops-video-alarms') THEN PERFORM cron.unschedule('ops-video-alarms'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'p1-backfill-last-seen') THEN PERFORM cron.unschedule('p1-backfill-last-seen'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-client-errors') THEN PERFORM cron.unschedule('prune-client-errors'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'prune-old-notifications') THEN PERFORM cron.unschedule('prune-old-notifications'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-client-telemetry') THEN PERFORM cron.unschedule('purge-client-telemetry'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-feed-signals') THEN PERFORM cron.unschedule('purge-feed-signals'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-user-block-notices') THEN PERFORM cron.unschedule('purge-user-block-notices'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'refresh-feed-scores') THEN PERFORM cron.unschedule('refresh-feed-scores'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rollup-engagement-daily') THEN PERFORM cron.unschedule('rollup-engagement-daily'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'send-reengagement-emails') THEN PERFORM cron.unschedule('send-reengagement-emails'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'stories-cleanup') THEN PERFORM cron.unschedule('stories-cleanup'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'video-housekeeping') THEN PERFORM cron.unschedule('video-housekeeping'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'video-orphan-sweep') THEN PERFORM cron.unschedule('video-orphan-sweep'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'video-source-housekeeping') THEN PERFORM cron.unschedule('video-source-housekeeping'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'video-source-unposted-cleanup') THEN PERFORM cron.unschedule('video-source-unposted-cleanup'); END IF;
END
$unschedule$;

-- the watchdog also watches the one job; the history purge moves off a watchdog minute
SELECT cron.schedule('ops-monitor-tick', '1-59/5 * * * *', 'SELECT public.cron_dispatch_watch(); SELECT public.ops_monitor_tick();');
SELECT cron.schedule('purge-cron-history', '28 * * * *', 'CALL public.purge_cron_run_details();');

-- ── 9 · POST ────────────────────────────────────────────────────────────────
DO $post$
DECLARE
  _jobs text;
  _n integer;
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND schedule = '* * * * *'
        AND command = 'CALL public.cron_dispatch();') <> 1 THEN
    RAISE EXCEPTION 'OB-7710-POST-001: process-post-jobs does not CALL cron_dispatch once a minute';
  END IF;
  SELECT string_agg(jobname, ', ' ORDER BY jobname) INTO _jobs FROM cron.job
   WHERE jobname NOT IN ('process-post-jobs', 'purge-cron-history', 'p26-audit-retention',
                         'ops-monitor-tick', 'judging-invariants-nightly');
  IF _jobs IS NOT NULL THEN
    RAISE EXCEPTION 'OB-7710-POST-002: still scheduled as own jobs: %', _jobs;
  END IF;
  SELECT count(*) INTO _n FROM public.cron_tasks;
  IF _n < 20 OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE next_due_at IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'job-engine-tick' AND ord = 1)
     OR NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'refresh-feed-scores' AND schedule = '30 0,8,16 * * *'
                      AND schedule_before = '*/3 * * * *') THEN
    RAISE EXCEPTION 'OB-7710-POST-003: cron_tasks is not complete (% rows)', _n;
  END IF;
  IF has_function_privilege('anon', 'public.cron_task_run(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cron_task_run(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cron_dispatch()', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.cron_tasks', 'SELECT') THEN
    RAISE EXCEPTION 'OB-7710-POST-004: a member could reach the background tasks';
  END IF;
  RAISE NOTICE 'OB-7710-POST lane %: % tasks folded; cron jobs now: %', current_setting('p32.lane'), _n,
    (SELECT string_agg(jobname || ' [' || schedule || ']', ', ' ORDER BY jobname) FROM cron.job);
END
$post$;

COMMIT;
