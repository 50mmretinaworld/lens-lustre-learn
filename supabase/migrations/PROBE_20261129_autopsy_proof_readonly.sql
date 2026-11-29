-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · slowness autopsy, the "not proven" items (Owner 29 Nov 2026: "whatever
-- not proven you have to check first"). READ ONLY, ROLLBACK. Counts and ms only,
-- never who.
--   A  server time of the slow member requests (pg_stat_statements), so phone
--      time = server time + distance + phone waiting can be split
--   B  which tables send live updates (Realtime publication), and their size
--   C  the slowest website profile first opens: when, which build, how long
--   D  when the statement counters were last reset (so totals have a date)
--   E  the background jobs: how often each runs (pg_cron schedule)
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;

DO $p$
DECLARE r record; line text := '';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  IF to_regclass('extensions.pg_stat_statements') IS NOT NULL THEN
    FOR r IN
      SELECT s.calls, round(s.mean_exec_time::numeric, 1) AS mean_ms, round(s.max_exec_time::numeric) AS max_ms,
             round((s.total_exec_time / 1000)::numeric) AS total_s,
             (regexp_match(s.query, '(get_feed_stories_bar|get_feed_page|get_broadcast_feed|get_public_roles_for_users|get_personal_feed|get_post_view_counts|message_my_conversations|message_unread_counts|resolve_custom_url|get_premium_members)'))[1] AS fn
        FROM extensions.pg_stat_statements s
       WHERE s.query ~ '(get_feed_stories_bar|get_feed_page|get_broadcast_feed|get_public_roles_for_users|get_personal_feed|get_post_view_counts|message_my_conversations|message_unread_counts|resolve_custom_url|get_premium_members)'
       ORDER BY s.total_exec_time DESC
       LIMIT 20
    LOOP
      line := line || format(E'\n  %-28s calls=%-8s mean=%-8s max=%-7s total_s=%s', r.fn, r.calls, r.mean_ms, r.max_ms, r.total_s);
    END LOOP;
    RAISE NOTICE 'A · SERVER TIME of member requests (lane %):%', current_setting('p32.lane'), coalesce(nullif(line, ''), E'\n  (none)');
    line := '';
    FOR r IN SELECT stats_reset FROM extensions.pg_stat_statements_info LOOP
      RAISE NOTICE 'D · statement counters last reset: %', r.stats_reset;
    END LOOP;
  ELSE
    RAISE NOTICE 'A · pg_stat_statements not installed';
  END IF;

  FOR r IN
    SELECT p.pubname, t.schemaname || '.' || t.tablename AS tbl,
           pg_size_pretty(pg_total_relation_size(format('%I.%I', t.schemaname, t.tablename)::regclass)) AS size,
           coalesce(st.n_tup_ins + st.n_tup_upd + st.n_tup_del, 0) AS writes
      FROM pg_publication p
      JOIN pg_publication_tables t ON t.pubname = p.pubname
      LEFT JOIN pg_stat_user_tables st ON st.schemaname = t.schemaname AND st.relname = t.tablename
     WHERE p.pubname LIKE 'supabase_realtime%'
     ORDER BY writes DESC
  LOOP
    line := line || format(E'\n  %-22s %-44s size=%-9s writes_since_reset=%s', r.pubname, r.tbl, r.size, r.writes);
  END LOOP;
  RAISE NOTICE 'B · TABLES SENDING LIVE UPDATES:%', coalesce(nullif(line, ''), E'\n  (none)');
  line := '';

  FOR r IN
    SELECT (c.created_at AT TIME ZONE 'Asia/Kolkata') AS at_ist, c.app_build, c.duration_ms, c.ok
      FROM public.client_telemetry c
     WHERE c.kind = 'timing' AND c.metric IN ('screen.profile.cold', 'screen.feed.cold') AND c.platform = 'web'
       AND c.created_at >= now() - interval '7 days' AND c.duration_ms >= 5000
     ORDER BY c.duration_ms DESC
     LIMIT 15
  LOOP
    line := line || format(E'\n  %s build=%-12s %s ms ok=%s', to_char(r.at_ist, 'MM-DD HH24:MI'), r.app_build, r.duration_ms, r.ok);
  END LOOP;
  RAISE NOTICE 'C · WEBSITE FIRST OPENS OVER 5 s (IST, last 7 days):%', coalesce(nullif(line, ''), E'\n  (none)');
  line := '';

  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR r IN SELECT jobid, schedule, active,
                    CASE WHEN command ~* '(bearer|token|secret|password|authorization|apikey|api_key|service_role)'
                         THEN '[text hidden: carries a credential-like word]'
                         ELSE left(regexp_replace(command, '\s+', ' ', 'g'), 70) END AS cmd
               FROM cron.job ORDER BY jobid LOOP
      line := line || format(E'\n  job %-4s %-14s active=%-5s %s', r.jobid, r.schedule, r.active, r.cmd);
    END LOOP;
    RAISE NOTICE 'E · BACKGROUND JOBS (pg_cron):%', coalesce(nullif(line, ''), E'\n  (none)');
  END IF;
END
$p$;

ROLLBACK;
