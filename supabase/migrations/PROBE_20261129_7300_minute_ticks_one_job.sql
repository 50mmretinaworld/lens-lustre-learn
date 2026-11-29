-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261129_7300 (four every-minute jobs → one). READ ONLY, ROLLBACK.
--   1  process-post-jobs runs minute_ticks() once a minute; the three old jobs are gone
--   2  minute_ticks is not callable by anon / authenticated
--   3  its last runs (cron.job_run_details, last 15 min): count, all succeeded, longest
--   4  the 'cron:minute-ticks' alarm is not open
--   5  every-minute jobs now active (expected 2), and run starts in the last hour by job
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';

DO $p$
DECLARE r record; line text := ''; _bad int := 0;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  IF (SELECT count(*) FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND schedule = '* * * * *'
        AND command = 'SELECT public.minute_ticks();') = 1 THEN
    RAISE NOTICE '1 PASS · process-post-jobs runs minute_ticks() once a minute';
  ELSE RAISE NOTICE '1 FAIL · process-post-jobs is not minute_ticks once a minute'; _bad := _bad + 1; END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname IN ('process-email-queue', 'publish-scheduled-posts', 'mention-groups-tick')) THEN
    RAISE NOTICE '1 FAIL · an old every-minute job is still scheduled'; _bad := _bad + 1;
  ELSE RAISE NOTICE '1 PASS · the three old jobs are gone'; END IF;

  IF has_function_privilege('anon', 'public.minute_ticks()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.minute_ticks()', 'EXECUTE') THEN
    RAISE NOTICE '2 FAIL · minute_ticks is callable by anon/authenticated'; _bad := _bad + 1;
  ELSE RAISE NOTICE '2 PASS · minute_ticks is not callable by anon/authenticated'; END IF;

  SELECT count(*) AS n, count(*) FILTER (WHERE d.status = 'succeeded') AS ok,
         max(extract(epoch FROM (d.end_time - d.start_time))) AS longest_s,
         string_agg(DISTINCT d.status, ',') AS statuses
    INTO r
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
   WHERE j.jobname = 'process-post-jobs' AND d.start_time > now() - interval '15 minutes';
  RAISE NOTICE '3 % · last 15 min: % runs, % succeeded, statuses %, longest % s',
    CASE WHEN r.n > 0 AND r.n = r.ok THEN 'PASS' WHEN r.n = 0 THEN 'WAIT (no run yet)' ELSE 'FAIL' END,
    r.n, r.ok, coalesce(r.statuses, '-'), round(coalesce(r.longest_s, 0)::numeric, 1);
  IF r.n > 0 AND r.n <> r.ok THEN _bad := _bad + 1; END IF;

  IF EXISTS (SELECT 1 FROM public.ops_alarms WHERE alarm_key = 'cron:minute-ticks' AND closed_at IS NULL) THEN
    RAISE NOTICE '4 FAIL · alarm cron:minute-ticks is open: %',
      (SELECT detail::text FROM public.ops_alarms WHERE alarm_key = 'cron:minute-ticks' AND closed_at IS NULL LIMIT 1);
    _bad := _bad + 1;
  ELSE RAISE NOTICE '4 PASS · no minute-ticks alarm'; END IF;

  FOR r IN SELECT j.jobname, count(d.*) AS starts
             FROM cron.job j LEFT JOIN cron.job_run_details d ON d.jobid = j.jobid AND d.start_time > now() - interval '60 minutes'
            WHERE j.active AND j.schedule = '* * * * *' GROUP BY j.jobname ORDER BY j.jobname LOOP
    line := line || format(E'\n  %-22s starts in the last hour: %s', r.jobname, r.starts);
  END LOOP;
  RAISE NOTICE '5 · every-minute jobs active: % %', (SELECT count(*) FROM cron.job WHERE active AND schedule = '* * * * *'), line;

  RAISE NOTICE 'RESULT: % · lane %', CASE WHEN _bad = 0 THEN 'PASS' ELSE _bad || ' FAIL' END, current_setting('p32.lane');
END
$p$;

ROLLBACK;
