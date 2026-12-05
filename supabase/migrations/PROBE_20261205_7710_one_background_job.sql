-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7710 one background job (READ ONLY, ROLLBACK). Run a few
-- minutes after the apply, and again after 24 h for the day's numbers.
--   O1  cron.job = process-post-jobs (CALL cron_dispatch) + the 4 that stay
--   O2  every task: schedule, runs, fails, last result, next due — no task overdue
--       by more than 5 minutes; the every-minute tasks started in the last 3 min
--   O3  no task failing (last_ok false) — errors printed (masked to 120 letters)
--   O4  process-post-jobs runs in the last 60 min: count, failed, avg/max ms
--   O5  job starts in the last 60 min (all jobs) and per-day estimate
--   O6  guard trigger present; members cannot reach the tasks; feed window 12 h
-- Commands are never printed.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
DO $p$
DECLARE
  r record;
  _fail text[] := '{}';
  _line text := '';
  _age interval;
  _n integer;
  _f text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.cron_tasks') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL O0: public.cron_tasks missing — 7710 not applied on this lane';
  END IF;
  SELECT now() - min(created_at) INTO _age FROM public.cron_tasks;
  RAISE NOTICE 'O0 lane % · applied % ago', current_setting('p32.lane'), date_trunc('second', _age);

  -- O1
  SELECT string_agg(jobname || ' [' || schedule || ']', ', ' ORDER BY jobname) INTO _line FROM cron.job;
  RAISE NOTICE 'O1 cron jobs: %', _line;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND schedule = '* * * * *'
                   AND command = 'CALL public.cron_dispatch();') THEN
    _fail := _fail || 'O1 process-post-jobs does not CALL cron_dispatch once a minute'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname NOT IN ('process-post-jobs', 'purge-cron-history',
               'p26-audit-retention', 'ops-monitor-tick', 'judging-invariants-nightly')) THEN
    _fail := _fail || 'O1 a folded job is scheduled again as its own job'::text;
  END IF;

  -- O2 / O3
  _line := '';
  FOR r IN SELECT task, ord, schedule, enabled, runs, fails, last_ok, last_ms, last_started_at, next_due_at,
                  left(regexp_replace(coalesce(last_error, ''), '''[^'']*''', '''…''', 'g'), 120) AS err
             FROM public.cron_tasks ORDER BY ord, task LOOP
    _line := _line || format(E'\n  %s | %s | on=%s | runs=%s fails=%s | last %s %s ms at %s | next %s',
      r.task, r.schedule, r.enabled, r.runs, r.fails, coalesce(r.last_ok::text, '-'), coalesce(r.last_ms::text, '-'),
      coalesce(to_char(r.last_started_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI:SS'), '-'),
      to_char(r.next_due_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI'));
    IF r.enabled AND r.next_due_at < now() - interval '5 minutes' THEN
      _fail := _fail || format('O2 %s is overdue since %s', r.task, r.next_due_at);
    END IF;
    IF r.last_ok = false THEN
      _fail := _fail || format('O3 %s failed on its last run: %s', r.task, r.err);
    END IF;
  END LOOP;
  RAISE NOTICE 'O2 tasks (UTC):%', _line;
  IF _age > interval '3 minutes' AND EXISTS (
       SELECT 1 FROM public.cron_tasks WHERE task IN ('job-engine-tick', 'minute-ticks')
          AND coalesce(last_started_at, '-infinity') < now() - interval '3 minutes') THEN
    _fail := _fail || 'O2 an every-minute task did not start in the last 3 minutes'::text;
  END IF;

  -- O4 / O5
  SELECT format('runs=%s failed=%s avg %s ms max %s ms',
                count(*), count(*) FILTER (WHERE d.status <> 'succeeded'),
                round(avg(extract(epoch FROM d.end_time - d.start_time) * 1000)),
                round(max(extract(epoch FROM d.end_time - d.start_time) * 1000)))
    INTO _line
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
   WHERE j.jobname = 'process-post-jobs' AND d.start_time > greatest(now() - interval '60 minutes', now() - _age);
  RAISE NOTICE 'O4 process-post-jobs since apply (max 60 min): %', _line;
  IF EXISTS (SELECT 1 FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
              WHERE j.jobname = 'process-post-jobs' AND d.status = 'failed'
                AND d.start_time > greatest(now() - interval '60 minutes', now() - _age)) THEN
    _fail := _fail || 'O4 a process-post-jobs run failed'::text;
  END IF;
  SELECT count(*) INTO _n FROM cron.job_run_details WHERE start_time > now() - interval '60 minutes';
  RAISE NOTICE 'O5 job starts last 60 min: % (≈ % a day; before 7710 ≈ 4,670)', _n, _n * 24;

  -- O6
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cron_tasks_engine_only'
                   AND tgrelid = 'public.cron_tasks'::regclass AND NOT tgisinternal) THEN
    _fail := _fail || 'O6 guard trigger cron_tasks_engine_only is missing'::text;
  END IF;
  IF has_table_privilege('authenticated', 'public.cron_tasks', 'SELECT')
     OR has_table_privilege('anon', 'public.cron_tasks', 'SELECT')
     OR has_function_privilege('authenticated', 'public.cron_task_run(text)', 'EXECUTE') THEN
    _fail := _fail || 'O6 a member could reach the background tasks'::text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feed_score_config WHERE key = 'window_hours' AND value = 12) THEN
    _fail := _fail || 'O6 feed window_hours is not 12'::text;
  END IF;
  SELECT string_agg(alarm_key || ' since ' || to_char(opened_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), ', ') INTO _line
    FROM public.ops_alarms WHERE closed_at IS NULL AND alarm_key LIKE 'cron:%';
  RAISE NOTICE 'O6 open cron alarms: %', coalesce(_line, 'none');

  IF cardinality(_fail) > 0 THEN
    FOREACH _f IN ARRAY _fail LOOP RAISE NOTICE 'FAIL item: %', _f; END LOOP;
    RAISE EXCEPTION 'PROBE FAIL 7710 (lane %) — % item(s)', current_setting('p32.lane'), cardinality(_fail);
  END IF;
  RAISE NOTICE 'RESULT: PROBE PASS 7710 (lane %)', current_setting('p32.lane');
END
$p$;
ROLLBACK;
