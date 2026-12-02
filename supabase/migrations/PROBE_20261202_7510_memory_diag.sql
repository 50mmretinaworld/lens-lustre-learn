-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261202_7510 · WHAT HOLDS THE DATABASE MEMORY (A1, Owner 2 Dec).
-- READ ONLY (BEGIN READ ONLY … ROLLBACK). Prints NOTICEs only; changes nothing.
-- Live 2 Dec: Nano (0.5 GB RAM), memory commitment 1.3–1.7 GB SEVERE, swap
-- 550–600 MB before the 21:12 IST restart. This prints the numbers a plan needs:
--   1  server + memory settings (shared_buffers, work_mem, max_connections …)
--   2  connections grouped by role / app / type / state, with oldest start
--   3  replication slots + WAL they hold back; realtime publication + subscriptions
--   4  pg_net queue / response table rows; cron history rows
--   5  database size + 12 largest tables (total, incl. indexes + toast)
--   6  statements with the most disk reads and the most temp-file use
--   7  tables with the most dead rows (autovacuum behind?)
-- No member data: names, sizes, counts and masked statement text only.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;
SET LOCAL statement_timeout = '45s';

DO $p$
DECLARE r record; line text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  RAISE NOTICE 'MEM-0 lane % · now % · %', current_setting('p32.lane'), now(), version();

  line := '';
  FOR r IN SELECT name, setting, unit FROM pg_settings
            WHERE name IN ('shared_buffers','work_mem','maintenance_work_mem','autovacuum_work_mem','effective_cache_size',
                           'max_connections','max_worker_processes','max_parallel_workers','max_parallel_workers_per_gather',
                           'autovacuum_max_workers','wal_buffers','temp_buffers','max_wal_size','min_wal_size',
                           'max_replication_slots','max_wal_senders','max_slot_wal_keep_size','huge_pages',
                           'cron.max_running_jobs','pg_net.batch_size','pg_net.ttl','idle_session_timeout',
                           'idle_in_transaction_session_timeout','statement_timeout','jit','shared_preload_libraries')
            ORDER BY name LOOP
    line := line || format(E'\n  %s = %s %s', r.name, r.setting, coalesce(r.unit, ''));
  END LOOP;
  RAISE NOTICE 'MEM-1 settings:%', line;

  line := '';
  FOR r IN SELECT coalesce(usename::text, '-') AS u, left(coalesce(nullif(application_name, ''), '-'), 40) AS app,
                  backend_type AS bt, coalesce(state, '-') AS st, count(*) AS n,
                  to_char(min(backend_start) AT TIME ZONE 'Asia/Kolkata', 'MM-DD HH24:MI') AS oldest
             FROM pg_stat_activity
            GROUP BY 1, 2, 3, 4 ORDER BY n DESC, u LOOP
    line := line || format(E'\n  %3s  %-26s %-40s %-28s %-20s oldest %s IST', r.n, r.u, r.app, r.bt, r.st, r.oldest);
  END LOOP;
  RAISE NOTICE 'MEM-2 connections (% total):%', (SELECT count(*) FROM pg_stat_activity), line;

  line := '';
  FOR r IN SELECT slot_name, plugin, slot_type, active,
                  pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS held
             FROM pg_replication_slots LOOP
    line := line || format(E'\n  %s · %s · %s · active %s · WAL held %s', r.slot_name, r.plugin, r.slot_type, r.active, r.held);
  END LOOP;
  RAISE NOTICE 'MEM-3a replication slots:%', coalesce(nullif(line, ''), ' (none)');

  line := '';
  FOR r IN SELECT pubname, count(*) AS n, string_agg(schemaname || '.' || tablename, ', ' ORDER BY tablename) AS t
             FROM pg_publication_tables GROUP BY pubname LOOP
    line := line || format(E'\n  %s: %s tables — %s', r.pubname, r.n, left(r.t, 900));
  END LOOP;
  RAISE NOTICE 'MEM-3b publications:%', coalesce(nullif(line, ''), ' (none)');

  IF to_regclass('realtime.subscription') IS NOT NULL THEN
    line := '';
    FOR r IN EXECUTE $q$SELECT entity::regclass::text AS e, count(*) AS n FROM realtime.subscription GROUP BY 1 ORDER BY 2 DESC LIMIT 15$q$ LOOP
      line := line || format(E'\n  %s x%s', r.e, r.n);
    END LOOP;
    RAISE NOTICE 'MEM-3c realtime subscriptions (% rows):%',
      (SELECT count(*) FROM realtime.subscription), coalesce(nullif(line, ''), ' (none)');
  END IF;

  IF to_regclass('net.http_request_queue') IS NOT NULL THEN
    RAISE NOTICE 'MEM-4a pg_net queue % rows · responses % rows (%)',
      (SELECT count(*) FROM net.http_request_queue), (SELECT count(*) FROM net._http_response),
      pg_size_pretty(pg_total_relation_size('net._http_response'));
  END IF;
  RAISE NOTICE 'MEM-4b cron.job_run_details % rows (%)',
    (SELECT count(*) FROM cron.job_run_details), pg_size_pretty(pg_total_relation_size('cron.job_run_details'));

  line := '';
  FOR r IN SELECT n.nspname || '.' || c.relname AS t, pg_size_pretty(pg_total_relation_size(c.oid)) AS sz, c.reltuples::bigint AS est
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE c.relkind IN ('r', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
            ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12 LOOP
    line := line || format(E'\n  %-55s %10s  ~%s rows', r.t, r.sz, r.est);
  END LOOP;
  RAISE NOTICE 'MEM-5 database % · largest:%', pg_size_pretty(pg_database_size(current_database())), line;

  line := '';
  FOR r IN SELECT s.shared_blks_read AS rd, s.shared_blks_hit AS hit, s.calls, round(s.mean_exec_time::numeric, 1) AS ms,
                  left(regexp_replace(s.query, '\s+', ' ', 'g'), 110) AS q
             FROM pg_stat_statements s
            WHERE s.query !~* '(password|secret|token|apikey|api_key|vault|decrypted|jwt|bearer)'
            ORDER BY s.shared_blks_read DESC LIMIT 10 LOOP
    line := line || format(E'\n  read %s blk · hit %s · calls %s · mean %s ms | %s', r.rd, r.hit, r.calls, r.ms, r.q);
  END LOOP;
  RAISE NOTICE 'MEM-6a most disk reads:%', line;

  line := '';
  FOR r IN SELECT s.temp_blks_written AS tw, s.calls, left(regexp_replace(s.query, '\s+', ' ', 'g'), 110) AS q
             FROM pg_stat_statements s
            WHERE s.temp_blks_written > 0 AND s.query !~* '(password|secret|token|apikey|api_key|vault|decrypted|jwt|bearer)'
            ORDER BY s.temp_blks_written DESC LIMIT 6 LOOP
    line := line || format(E'\n  temp %s blk · calls %s | %s', r.tw, r.calls, r.q);
  END LOOP;
  RAISE NOTICE 'MEM-6b most temp-file use:%', coalesce(nullif(line, ''), ' (none)');

  line := '';
  FOR r IN SELECT schemaname || '.' || relname AS t, n_live_tup AS live, n_dead_tup AS dead,
                  to_char(greatest(last_autovacuum, last_vacuum) AT TIME ZONE 'Asia/Kolkata', 'MM-DD HH24:MI') AS vac
             FROM pg_stat_all_tables WHERE n_dead_tup > 0 ORDER BY n_dead_tup DESC LIMIT 10 LOOP
    line := line || format(E'\n  %-55s live %s dead %s · last vacuum %s IST', r.t, r.live, r.dead, coalesce(r.vac, 'never'));
  END LOOP;
  RAISE NOTICE 'MEM-7 dead rows:%', coalesce(nullif(line, ''), ' (none)');

  RAISE NOTICE 'RESULT: DONE (read only) · lane %', current_setting('p32.lane');
END
$p$;

ROLLBACK;
