-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261201_7410 · Magazine — hourly file sweep through the job engine. Lanes: staging, production.
-- Plan v3.3 §7.3 / §10.4 / §10.7: finish file moves still pending after Unpublish, move replaced versions to Trash
-- after 24 h, permanently delete Trash after 30 days. The work is done by the edge function magazine-files
-- (action sweep; an engine call is always a sweep). Until an issue exists it finds nothing and answers 200.
--
-- ⚠ APPLY ONLY AFTER magazine-files IS DEPLOYED ON THE LANE — otherwise every hourly run fails and raises the
--   jobs:failed alarm.
-- Headers: the same vault entry message.photo_verify uses (jobs:edge:send-push → x-internal-secret). No new secret.
-- J4: the cron command is exactly SELECT public.cron_run('magazine-sweep'); (the engine entry).
-- Rollback: supabase/rollback/20261201_7410_magazine_sweep_schedule_ROLLBACK.sql (unschedule + kind disabled).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.magazine_issues') IS NULL THEN
    RAISE EXCEPTION 'MAG-7410-PRE-001: 20261201_7400 (Magazine tables) is not applied on this lane';
  END IF;
  IF to_regprocedure('public.cron_run(text)') IS NULL OR to_regclass('public.job_kinds') IS NULL THEN
    RAISE EXCEPTION 'MAG-7410-PRE-002: the job engine (cron_run / job_kinds) is missing on this lane';
  END IF;
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'MAG-7410-PRE-003: pg_cron is missing on this lane';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'jobs:edge:send-push') THEN
    RAISE EXCEPTION 'MAG-7410-PRE-004: vault entry jobs:edge:send-push (internal-secret header) is missing on this lane';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep') THEN
    RAISE EXCEPTION 'MAG-7410-PRE-005: cron job magazine-sweep already exists — roll back first';
  END IF;
END
$pre$;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, extra_headers_secret, note)
VALUES ('cron.magazine-sweep', 'edge:magazine-files', 2, ARRAY[600], 150, 1, 'jobs:edge:send-push',
        'Magazine (7410): hourly sweep — pending Unpublish moves, replaced versions to Trash after 24 h, Trash purge after 30 days')
ON CONFLICT (kind) DO UPDATE
  SET handler = EXCLUDED.handler, max_attempts = EXCLUDED.max_attempts, backoff_seconds = EXCLUDED.backoff_seconds,
      timeout_seconds = EXCLUDED.timeout_seconds, max_running = EXCLUDED.max_running,
      extra_headers_secret = EXCLUDED.extra_headers_secret, note = EXCLUDED.note, enabled = true;

SELECT cron.schedule('magazine-sweep', '23 * * * *', $cron$SELECT public.cron_run('magazine-sweep');$cron$);

DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.magazine-sweep' AND enabled AND handler = 'edge:magazine-files') THEN
    RAISE EXCEPTION 'MAG-7410-POST-001: job kind missing or disabled';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'magazine-sweep' AND schedule = '23 * * * *'
                  AND command = $c$SELECT public.cron_run('magazine-sweep');$c$) THEN
    RAISE EXCEPTION 'MAG-7410-POST-002: cron job magazine-sweep not scheduled as expected';
  END IF;
  RAISE NOTICE 'MAG-7410: magazine-sweep scheduled hourly at :23 through the job engine';
END
$post$;

COMMIT;
