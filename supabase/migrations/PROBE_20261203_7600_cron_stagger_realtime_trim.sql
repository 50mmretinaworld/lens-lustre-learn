-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261203_7600 (A1: spread cron jobs, trim realtime). READ ONLY, ROLLBACK.
--   C1  the 7 moved jobs exist, are active and have their NEW schedule
--   C2  the 9 unused tables are out of supabase_realtime (the 20 listened-to: reported, not judged)
--   C3  moved jobs: every run in the last 60 min succeeded (WAIT if none ran yet)
--   C4  evidence (not pass/fail): "active>=8" stall snapshots per day, last 3 days
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';

DO $p$
DECLARE r record; _bad int := 0; _line text := ''; _missing text[]; _extra text[];
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  FOR r IN SELECT v.job, v.new_s, j.schedule, j.active FROM (VALUES
      ('ops-monitor-tick','1-59/5 * * * *'),
      ('video-source-housekeeping','2-59/5 * * * *'), ('ops-video-alarms','4-59/15 * * * *'),
      ('notification-delivery-alarm','14-59/15 * * * *'), ('p1-backfill-last-seen','8,38 * * * *'),
      ('purge-cron-history','26 * * * *'), ('first-post-reminders','32 * * * *')
    ) AS v(job, new_s) LEFT JOIN cron.job j ON j.jobname = v.job
  LOOP
    IF r.schedule IS NULL THEN _line := _line || format(E'\n  %-30s MISSING', r.job); _bad := _bad + 1;
    ELSIF r.schedule = r.new_s AND r.active THEN _line := _line || format(E'\n  %-30s %s ok', r.job, r.schedule);
    ELSE _line := _line || format(E'\n  %-30s %s active=%s  EXPECTED %s', r.job, r.schedule, r.active, r.new_s); _bad := _bad + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'C1 % · schedules:%', CASE WHEN _bad = 0 THEN 'PASS' ELSE 'FAIL' END, _line;

  SELECT array_agg(t ORDER BY t) INTO _extra FROM unnest(ARRAY['certificates','competitions','featured_artists','image_comments',
      'image_reactions','journal_articles','photo_of_the_day','post_comments','post_shares']) t
   WHERE EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t);
  SELECT array_agg(t ORDER BY t) INTO _missing FROM unnest(ARRAY['competition_entries','competition_round_publish','competition_votes',
      'course_enrollments','courses','follows','friendships','gift_announcements','judge_activity_logs','judge_decisions','judge_scores',
      'judging_rounds','post_reactions','posts','profiles','scheduled_posts','support_tickets','user_badges','user_notifications','user_roles']) t
   WHERE to_regclass('public.' || t) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t);
  -- 7600 only REMOVES the 9; it never touches the 20 the site listens to. So C2 judges the 9, and reports the
  -- 20 as lane evidence (3 Dec: staging's publication holds none of them — a staging gap 7600 did not cause).
  IF _extra IS NULL THEN
    RAISE NOTICE 'C2 PASS · realtime: the 9 unused tables are out (% tables now)',
      (SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime');
  ELSE
    RAISE NOTICE 'C2 FAIL · still in: %', _extra; _bad := _bad + 1;
  END IF;
  RAISE NOTICE 'C2 evidence · listened-to tables NOT in the publication on this lane: %', coalesce(array_to_string(_missing, ', '), 'none');

  SELECT count(*) AS n, count(*) FILTER (WHERE d.status = 'succeeded') AS ok INTO r
    FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
   WHERE j.jobname IN ('ops-monitor-tick','video-source-housekeeping','ops-video-alarms',
                       'notification-delivery-alarm','p1-backfill-last-seen','purge-cron-history','first-post-reminders')
     AND d.start_time > now() - interval '60 minutes';
  RAISE NOTICE 'C3 % · moved jobs, last 60 min: % runs, % succeeded',
    CASE WHEN r.n = 0 THEN 'WAIT' WHEN r.n = r.ok THEN 'PASS' ELSE 'FAIL' END, r.n, r.ok;
  IF r.n > 0 AND r.n <> r.ok THEN _bad := _bad + 1; END IF;

  _line := '';
  IF to_regclass('public.ops_stall_snapshots') IS NOT NULL THEN
    FOR r IN SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'MM-DD') AS d, count(*) AS n
               FROM public.ops_stall_snapshots WHERE at > now() - interval '3 days' AND reason = 'active>=8'
              GROUP BY 1 ORDER BY 1 LOOP
      _line := _line || format(' %s IST: %s;', r.d, r.n);
    END LOOP;
  END IF;
  RAISE NOTICE 'C4 evidence · "active>=8" snapshots per day:%', coalesce(nullif(_line, ''), ' none');

  RAISE NOTICE 'RESULT: % · lane %', CASE WHEN _bad = 0 THEN 'PROBE PASS' ELSE _bad || ' FAIL' END, current_setting('p32.lane');
END
$p$;

ROLLBACK;
