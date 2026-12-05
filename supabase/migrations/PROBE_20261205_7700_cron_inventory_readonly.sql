-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7700 · BACKGROUND-JOB INVENTORY before memory plan 2 (A1b).
-- Owner 5 Dec 2026: plan 2 = one background job instead of ~30, and the For-you
-- learning (refresh-feed-scores) every 8 hours instead of every 3 minutes.
-- READ ONLY (BEGIN READ ONLY … ROLLBACK). Prints NOTICEs only; changes nothing.
-- Prints what the plan-2 migration must be built from, per lane:
--   INV-1  cron settings + the job owners' statement_timeout
--   INV-2  every cron job: schedule, active, owner, command, runs + time (72 h)
--   INV-3  what each command calls: procedure? COMMIT inside? SECURITY DEFINER?
--   INV-4  starts per day from the schedules; most jobs started in one minute (72 h)
--   INV-5  For-you learning: config, watermark lag, rows per 8 h per source (7 d)
-- No member data: job names, schedules, commands, counts and timings only.
-- No secrets: a command or error text that mentions http or a credential word
-- is replaced by its length; quoted text over 40 characters is masked.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

DO $p$
DECLARE r record; line text; _n bigint; _src text; _sql text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  RAISE NOTICE 'INV-0 lane % · now %', current_setting('p32.lane'), now();

  -- INV-1 settings
  line := '';
  FOR r IN SELECT name, setting FROM pg_settings
            WHERE name IN ('cron.timezone', 'cron.use_background_workers', 'cron.max_running_jobs',
                           'cron.log_run', 'max_worker_processes', 'statement_timeout')
            ORDER BY name LOOP
    line := line || format(E'\n  %s = %s', r.name, r.setting);
  END LOOP;
  FOR r IN SELECT DISTINCT j.username, coalesce(array_to_string(ro.rolconfig, ' | '), '-') AS cfg
             FROM cron.job j LEFT JOIN pg_roles ro ON ro.rolname = j.username LOOP
    line := line || format(E'\n  job owner %s · rolconfig %s', r.username, r.cfg);
  END LOOP;
  RAISE NOTICE 'INV-1 settings:%', line;

  -- INV-2 every job with its last 72 h
  line := '';
  FOR r IN
    SELECT j.jobid, j.jobname, j.schedule, j.active, j.username,
           -- old commands carried secrets (PROBE_j4): anything that looks like one is NOT printed
           CASE WHEN j.command ~* '(https?:|bearer|authori[sz]ation|apikey|api_key|secret|token|password|eyJ[A-Za-z0-9_-]{8})'
                THEN format('[not printed: %s chars, mentions http/credential words]', length(j.command))
                ELSE left(regexp_replace(regexp_replace(btrim(j.command), '\s+', ' ', 'g'), '''[^'']{41,}''', '''<long text>''', 'g'), 160)
           END AS cmd,
           count(d.runid) AS runs,
           count(d.runid) FILTER (WHERE d.status = 'succeeded') AS ok,
           count(d.runid) FILTER (WHERE d.status = 'failed') AS bad,
           round(avg(extract(epoch FROM d.end_time - d.start_time) * 1000)) AS avg_ms,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM d.end_time - d.start_time) * 1000)) AS p95_ms,
           round(max(extract(epoch FROM d.end_time - d.start_time) * 1000)) AS max_ms,
           max(d.start_time) AS last_start
      FROM cron.job j
      LEFT JOIN cron.job_run_details d ON d.jobid = j.jobid AND d.start_time > now() - interval '72 hours'
     GROUP BY j.jobid ORDER BY j.jobname
  LOOP
    line := line || format(E'\n  %s | %s | active=%s | %s | runs72h=%s ok=%s fail=%s | avg %s ms p95 %s max %s | last %s\n      %s',
      r.jobname, r.schedule, r.active, r.username, r.runs, r.ok, r.bad,
      coalesce(r.avg_ms::text, '-'), coalesce(r.p95_ms::text, '-'), coalesce(r.max_ms::text, '-'),
      coalesce(to_char(r.last_start AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), '-'), r.cmd);
  END LOOP;
  RAISE NOTICE 'INV-2 jobs (% total):%', (SELECT count(*) FROM cron.job), line;

  -- failure texts (last 72 h, newest 3 per job)
  line := '';
  FOR r IN
    SELECT jobname,
           CASE WHEN coalesce(return_message, '') ~* '(https?:|bearer|authori[sz]ation|apikey|api_key|secret|token|password|eyJ[A-Za-z0-9_-]{8})'
                THEN '[not printed: mentions http/credential words]'
                ELSE left(regexp_replace(regexp_replace(coalesce(return_message, ''), '\s+', ' ', 'g'), '''[^'']{41,}''', '''<long text>''', 'g'), 140)
           END AS msg, start_time
      FROM (SELECT j.jobname, d.return_message, d.start_time,
                   row_number() OVER (PARTITION BY j.jobname ORDER BY d.start_time DESC) AS rn
              FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
             WHERE d.status = 'failed' AND d.start_time > now() - interval '72 hours') x
     WHERE rn <= 3 ORDER BY jobname, start_time DESC
  LOOP
    line := line || format(E'\n  %s %s · %s', r.jobname, to_char(r.start_time AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), r.msg);
  END LOOP;
  RAISE NOTICE 'INV-2b failures 72 h:%', coalesce(nullif(line, ''), ' none');

  -- INV-3 what each command calls
  line := '';
  FOR r IN
    SELECT j.jobname, p.oid::regprocedure::text AS fn, p.prokind, p.prosecdef,
           coalesce(array_to_string(p.proconfig, ' '), '-') AS cfg,
           (p.prosrc ~* '\mCOMMIT\M') AS has_commit,
           (p.prosrc ~* 'pg_try_advisory') AS has_lock,
           length(p.prosrc) AS len
      FROM cron.job j
      JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace
                    AND j.command ~* ('public\.' || p.proname || '\s*\(')
     ORDER BY j.jobname, fn
  LOOP
    line := line || format(E'\n  %s → %s kind=%s definer=%s commit=%s lock=%s cfg=%s len=%s',
      r.jobname, r.fn, r.prokind, r.prosecdef, r.has_commit, r.has_lock, r.cfg, r.len);
  END LOOP;
  RAISE NOTICE 'INV-3 called functions:%', line;
  FOR r IN SELECT p.oid::regprocedure::text AS fn, (p.prosrc ~* '\mCOMMIT\M') AS c, p.prosecdef
             FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('minute_ticks', 'job_tick', 'cron_run', 'cron_http_call', 'drain_post_jobs') LOOP
    RAISE NOTICE 'INV-3b % commit=% definer=%', r.fn, r.c, r.prosecdef;
  END LOOP;

  -- INV-4 how many started together (72 h, per minute)
  SELECT count(*) INTO _n FROM cron.job_run_details WHERE start_time > now() - interval '24 hours';
  line := '';
  FOR r IN
    SELECT c, count(*) AS minutes FROM (
      SELECT date_trunc('minute', start_time) AS m, count(*) AS c
        FROM cron.job_run_details WHERE start_time > now() - interval '72 hours' GROUP BY 1) x
     GROUP BY c ORDER BY c
  LOOP
    line := line || format(' %s→%s', r.c, r.minutes);
  END LOOP;
  RAISE NOTICE 'INV-4 starts last 24 h: % · minutes by jobs-started (72 h) jobs→minutes:%', _n, line;

  -- INV-5 For-you learning
  line := '';
  FOR r IN SELECT key, value FROM public.feed_score_config ORDER BY key LOOP
    line := line || format(' %s=%s', r.key, r.value);
  END LOOP;
  RAISE NOTICE 'INV-5 feed_score_config:%', line;
  line := '';
  FOR r IN SELECT source, now() - wm_at AS lag, last_run_at, last_rows FROM public.feed_score_watermarks ORDER BY source LOOP
    line := line || format(E'\n  %s lag %s · last run %s · rows %s', r.source, date_trunc('second', r.lag),
                           to_char(r.last_run_at AT TIME ZONE 'UTC', 'MM-DD HH24:MI'), r.last_rows);
  END LOOP;
  RAISE NOTICE 'INV-5b watermarks:%', line;
  line := '';
  FOREACH _src IN ARRAY ARRAY['feed_events', 'feed_signal_events', 'post_reactions', 'post_comments',
                              'post_shares', 'follows', 'feed_hidden_posts'] LOOP
    IF to_regclass('public.' || _src) IS NULL THEN CONTINUE; END IF;
    _sql := format($q$SELECT coalesce(max(c), 0) FROM (SELECT count(*) AS c FROM public.%I
                       WHERE created_at > now() - interval '7 days'
                       GROUP BY date_bin(interval '8 hours', created_at, timestamptz '2000-01-01')) x$q$, _src);
    EXECUTE _sql INTO _n;
    line := line || format(' %s=%s', _src, _n);
  END LOOP;
  SELECT coalesce(max(c), 0) INTO _n FROM (SELECT count(DISTINCT post_id) AS c FROM public.feed_events
     WHERE created_at > now() - interval '7 days'
     GROUP BY date_bin(interval '8 hours', created_at, timestamptz '2000-01-01')) x;
  RAISE NOTICE 'INV-5c most rows in one 8 h window (7 d):% · distinct viewed posts=% · quality queue now=%',
    line, _n, (SELECT count(*) FROM public.feed_post_quality_queue);

  RAISE NOTICE 'RESULT: PROBE DONE (read only) · lane %', current_setting('p32.lane');
END
$p$;

ROLLBACK;
