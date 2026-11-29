-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261129_7302 (evidence when the database struggles). READ ONLY, ROLLBACK.
--   1  minute_ticks() calls the evidence tick first; the every-minute job still succeeds
--   2  members cannot read the snapshots or call the tick
--   3  snapshots saved (last 7 days): count per day and reason; the newest one in full (queries are masked)
--   4  right now: connections / running / waiting / longest (what the tick sees)
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';

DO $p$
DECLARE r record; line text := ''; _bad int := 0; _def text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  _def := pg_get_functiondef('public.minute_ticks()'::regprocedure);
  IF _def ~ 'stall_evidence_tick\(\)' THEN RAISE NOTICE '1 PASS · minute_ticks() runs: %', substring(_def FROM 'Ticks: ([^\n]*)');
  ELSE RAISE NOTICE '1 FAIL · minute_ticks() does not call the evidence tick'; _bad := _bad + 1; END IF;
  SELECT count(*) AS n, count(*) FILTER (WHERE d.status = 'succeeded') AS ok INTO r
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
   WHERE j.jobname = 'process-post-jobs' AND d.start_time > now() - interval '15 minutes';
  RAISE NOTICE '1 % · last 15 min: % runs, % succeeded', CASE WHEN r.n > 0 AND r.n = r.ok THEN 'PASS' WHEN r.n = 0 THEN 'WAIT' ELSE 'FAIL' END, r.n, r.ok;
  IF r.n > 0 AND r.n <> r.ok THEN _bad := _bad + 1; END IF;

  IF has_table_privilege('anon', 'public.ops_stall_snapshots', 'SELECT') OR has_table_privilege('authenticated', 'public.ops_stall_snapshots', 'SELECT')
     OR has_function_privilege('anon', 'public.stall_evidence_tick()', 'EXECUTE') OR has_function_privilege('authenticated', 'public.stall_evidence_tick()', 'EXECUTE') THEN
    RAISE NOTICE '2 FAIL · members can read the snapshots or call the tick'; _bad := _bad + 1;
  ELSE RAISE NOTICE '2 PASS · members cannot read the snapshots or call the tick'; END IF;

  FOR r IN SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'MM-DD') AS d, reason, count(*) AS n
             FROM public.ops_stall_snapshots WHERE at > now() - interval '7 days' GROUP BY 1, 2 ORDER BY 1, 2 LOOP
    line := line || format(E'\n  %s IST  %-40s x%s', r.d, r.reason, r.n);
  END LOOP;
  RAISE NOTICE '3 · snapshots saved, last 7 days:%', coalesce(nullif(line, ''), E'\n  (none — no strain seen)');
  FOR r IN SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'MM-DD HH24:MI:SS') AS t, reason, total, active, idle_in_tx, lock_waits, longest_s,
                  by_wait::text AS w, left(top_queries::text, 1200) AS q
             FROM public.ops_stall_snapshots ORDER BY at DESC LIMIT 1 LOOP
    RAISE NOTICE E'3 · newest (% IST): % · connections % active % idle-in-tx % lock-waits % longest % s\n  waits %\n  queries %',
      r.t, r.reason, r.total, r.active, r.idle_in_tx, r.lock_waits, r.longest_s, r.w, r.q;
  END LOOP;

  SELECT count(*) AS total, count(*) FILTER (WHERE state = 'active') AS active,
         count(*) FILTER (WHERE wait_event_type = 'Lock') AS waits,
         round(coalesce(max(extract(epoch FROM (clock_timestamp() - query_start))) FILTER (WHERE state = 'active' AND backend_type = 'client backend' AND pid <> pg_backend_pid()), 0)::numeric, 1) AS longest
    INTO r FROM pg_stat_activity WHERE datname = current_database();
  RAISE NOTICE '4 · now: % connections, % running, % waiting on a lock, longest member query % s', r.total, r.active, r.waits, r.longest;

  RAISE NOTICE 'RESULT: % · lane %', CASE WHEN _bad = 0 THEN 'PASS' ELSE _bad || ' FAIL' END, current_setting('p32.lane');
END
$p$;

ROLLBACK;
