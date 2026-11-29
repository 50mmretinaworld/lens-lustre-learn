-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261129_7301 (mention tick back inside minute_ticks). READ ONLY, ROLLBACK.
--   1  minute_ticks() calls the mention tick; process-post-jobs runs it once a minute; no separate job
--   2  its runs in the last 15 min all succeeded; no 'cron:minute-ticks' alarm open
--   3  @mention group jobs: rows by status (the queue that waited is being worked off)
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
  IF _def ~ 'mention_groups_tick\(\)' THEN RAISE NOTICE '1 PASS · minute_ticks() calls the mention tick (%)', substring(_def FROM 'Ticks: ([^\n]*)');
  ELSE RAISE NOTICE '1 FAIL · minute_ticks() does not call the mention tick'; _bad := _bad + 1; END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND command = 'SELECT public.minute_ticks();') = 1
     AND NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mention-groups-tick') THEN
    RAISE NOTICE '1 PASS · one job runs it once a minute, no separate mention job';
  ELSE RAISE NOTICE '1 FAIL · job layout is not as expected'; _bad := _bad + 1; END IF;

  SELECT count(*) AS n, count(*) FILTER (WHERE d.status = 'succeeded') AS ok,
         max(extract(epoch FROM (d.end_time - d.start_time))) AS longest_s
    INTO r
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
   WHERE j.jobname = 'process-post-jobs' AND d.start_time > now() - interval '15 minutes';
  RAISE NOTICE '2 % · last 15 min: % runs, % succeeded, longest % s',
    CASE WHEN r.n > 0 AND r.n = r.ok THEN 'PASS' WHEN r.n = 0 THEN 'WAIT' ELSE 'FAIL' END, r.n, r.ok, round(coalesce(r.longest_s, 0)::numeric, 1);
  IF r.n > 0 AND r.n <> r.ok THEN _bad := _bad + 1; END IF;
  IF EXISTS (SELECT 1 FROM public.ops_alarms WHERE alarm_key = 'cron:minute-ticks' AND closed_at IS NULL) THEN
    RAISE NOTICE '2 FAIL · alarm cron:minute-ticks is open: %',
      (SELECT detail::text FROM public.ops_alarms WHERE alarm_key = 'cron:minute-ticks' AND closed_at IS NULL LIMIT 1);
    _bad := _bad + 1;
  ELSE RAISE NOTICE '2 PASS · no minute-ticks alarm'; END IF;

  FOR r IN EXECUTE $q$SELECT coalesce(to_jsonb(j)->>'status', '(no status column)') AS s, count(*) AS n
                        FROM public.mention_group_jobs j GROUP BY 1 ORDER BY 2 DESC$q$ LOOP
    line := line || format(E'\n  %-20s %s', r.s, r.n);
  END LOOP;
  RAISE NOTICE '3 · @mention group jobs by status:%', coalesce(nullif(line, ''), E'\n  (none)');

  RAISE NOTICE 'RESULT: % · lane %', CASE WHEN _bad = 0 THEN 'PASS' ELSE _bad || ' FAIL' END, current_setting('p32.lane');
END
$p$;

ROLLBACK;
