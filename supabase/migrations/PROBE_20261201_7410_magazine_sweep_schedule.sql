-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261201_7410 Magazine sweep schedule. WRITES NOTHING (ROLLBACK). FAILS before apply.
-- PASS = job kind cron.magazine-sweep enabled → edge:magazine-files with the internal-secret header entry; cron job
-- magazine-sweep hourly at :23 running exactly cron_run('magazine-sweep'); both engine switches ON on this lane;
-- and, when runs exist, the newest finished run of this kind succeeded (prints counts only).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $p$
DECLARE _ok int; _fail int; _last text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.magazine-sweep' AND enabled
                  AND handler = 'edge:magazine-files' AND extra_headers_secret = 'jobs:edge:magazine-files') THEN
    RAISE EXCEPTION 'PROBE FAIL: job kind cron.magazine-sweep missing, disabled or wrong (7410 not applied?)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep' AND schedule = '23 * * * *' AND active
                  AND command = $c$SELECT public.cron_run('magazine-sweep');$c$) THEN
    RAISE EXCEPTION 'PROBE FAIL: cron job magazine-sweep missing, inactive or changed';
  END IF;
  IF (SELECT count(*) FROM public.system_flags WHERE key IN ('job_engine', 'job_engine_cron_http') AND value) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: job engine switches are not both ON — cron_run would fall back to a direct call with no target';
  END IF;
  IF to_regclass('public.jobs') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*) FILTER (WHERE status = 'done'), count(*) FILTER (WHERE status = 'failed'),
                      (SELECT status FROM public.jobs WHERE kind = 'cron.magazine-sweep' AND status NOT IN ('queued', 'running')
                        ORDER BY id DESC LIMIT 1)
                 FROM public.jobs WHERE kind = 'cron.magazine-sweep'$q$ INTO _ok, _fail, _last;
    IF _last IS NOT NULL AND _last NOT IN ('done', 'cancelled') THEN
      RAISE EXCEPTION 'PROBE FAIL: newest finished sweep run is % (done %, failed %) — attempts %, error: %', _last, _ok, _fail,
        (SELECT attempts FROM public.jobs WHERE kind = 'cron.magazine-sweep' AND status NOT IN ('queued', 'running') ORDER BY id DESC LIMIT 1),
        (SELECT left(coalesce(last_error, '(none)'), 300) FROM public.jobs WHERE kind = 'cron.magazine-sweep'
          AND status NOT IN ('queued', 'running') ORDER BY id DESC LIMIT 1);
    END IF;
  END IF;
  RAISE NOTICE 'PROBE PASS: sweep scheduled through the engine; runs done %, failed %, newest %',
    coalesce(_ok, 0), coalesce(_fail, 0), coalesce(_last, 'none yet');
END
$p$;

ROLLBACK;
