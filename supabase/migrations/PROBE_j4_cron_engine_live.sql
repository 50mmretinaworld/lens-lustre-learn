-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · J4 — the live half of the cron-engine ratchet (READ-ONLY).
-- The CI check (scripts/db-j4-cron-engine-check.mjs) sees only jobs written in
-- git; this reads cron.job on the lane itself, so a job made by hand is seen.
--   K1  every cron job is on the engine (SELECT public.cron_run('<job>');,
--       or job-engine-tick → job_tick) or on the frozen list below
--   K2  every cron_run job has its cron.<job> job kind (else switch ON would
--       quietly fall back to the old call)
--   K3  no cron job runs net.http_* or reads the vault in its own command
--   K4  (after 20261205_7710) public.cron_tasks keeps its engine-only trigger;
--       K2/K3 also apply to its tasks
-- Commands are never printed (old ones carried secrets) — names only.
-- The list between the J4-ALLOW markers must equal
-- scripts/db-j4-cron-engine-allow.json "jobs" + "outside_git" (CI R6).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '30s';
DO $p$
DECLARE
  _allow text[] := ARRAY[
-- J4-ALLOW-BEGIN
    'judging-invariants-nightly',
    'ops-monitor-tick',
    'p26-audit-retention',
    'process-post-jobs',
    'purge-cron-history'
-- J4-ALLOW-END
  ];
  _fail text[] := '{}';
  r record;
  _eng int := 0; _old int := 0; _f text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  FOR r IN SELECT jobname, command FROM cron.job ORDER BY jobname LOOP
    IF btrim(r.command) = format('SELECT public.cron_run(%L);', r.jobname)
       OR (r.jobname = 'job-engine-tick' AND btrim(r.command) ~* '^select public\.job_tick\(\);?$') THEN
      _eng := _eng + 1;
      IF r.jobname <> 'job-engine-tick'
         AND NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.' || r.jobname) THEN
        _fail := _fail || format('K2 %s runs cron_run but has no cron.%s job kind', r.jobname, r.jobname);
      END IF;
    ELSIF r.jobname = ANY (_allow) THEN
      _old := _old + 1;
    ELSE
      _fail := _fail || format('K1 %s is outside the job engine and not on the frozen list', r.jobname);
    END IF;
    IF r.command ~* '\mnet\s*\.\s*http_(post|get)\s*\(' OR r.command ~* '\mvault\s*\.\s*decrypted_secrets\M' THEN
      _fail := _fail || format('K3 %s calls HTTP or reads the vault in its own command', r.jobname);
    END IF;
  END LOOP;
  -- K4 (20261205_7710): the tasks run by process-post-jobs. The folded ones were copied once; a new
  -- one may come in only through the engine, which the trigger enforces — so the trigger must be there.
  IF to_regclass('public.cron_tasks') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cron_tasks_engine_only'
                     AND tgrelid = 'public.cron_tasks'::regclass AND tgenabled <> 'D' AND NOT tgisinternal) THEN
      _fail := _fail || 'K4 cron_tasks has no enabled cron_tasks_engine_only trigger'::text;
    END IF;
    FOR r IN EXECUTE 'SELECT task AS jobname, command FROM public.cron_tasks ORDER BY task' LOOP
      IF btrim(r.command) = format('SELECT public.cron_run(%L);', r.jobname)
         AND NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.' || r.jobname) THEN
        _fail := _fail || format('K2 task %s runs cron_run but has no cron.%s job kind', r.jobname, r.jobname);
      END IF;
      IF r.command ~* '\mnet\s*\.\s*http_(post|get)\s*\(' OR r.command ~* '\mvault\s*\.\s*decrypted_secrets\M' THEN
        _fail := _fail || format('K3 task %s calls HTTP or reads the vault in its own command', r.jobname);
      END IF;
    END LOOP;
    RAISE NOTICE 'J4 lane %: % task(s) in cron_tasks', current_setting('p32.lane', true),
      (SELECT count(*) FROM public.cron_tasks);
  END IF;
  RAISE NOTICE 'J4 lane %: % cron job(s) on the engine, % on the frozen list', current_setting('p32.lane', true), _eng, _old;
  IF cardinality(_fail) > 0 THEN
    FOREACH _f IN ARRAY _fail LOOP RAISE NOTICE 'J4 FAIL item: %', _f; END LOOP;
    RAISE EXCEPTION 'J4 FAIL (lane %) — % item(s)', current_setting('p32.lane', true), cardinality(_fail);
  END IF;
  RAISE NOTICE 'J4 PASS (lane %) — every cron job is on the engine or on the frozen list', current_setting('p32.lane', true);
END
$p$;
ROLLBACK;
