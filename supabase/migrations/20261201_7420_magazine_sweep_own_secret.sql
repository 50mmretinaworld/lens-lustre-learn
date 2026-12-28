-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261201_7420 · Magazine sweep gets its OWN engine secret. Lanes: staging, production.
-- Measured on staging (PROBE_20261201_7410, run 46709062261): both sweep runs answered HTTP 401 — the engine sent
-- x-internal-secret from jobs:edge:send-push, and magazine-files' PUSH_INTERNAL_SECRET on that lane does not equal
-- it. Instead of depending on a function secret per lane, the sweep now carries x-magazine-secret: a random value
-- created HERE in the vault (jobs:edge:magazine-files); magazine-files asks the database (magazine_engine_check,
-- service_role only) whether the header is right. The value never leaves the database except in the engine's call.
-- Needs magazine-files from the same PR deployed first (it accepts the new header).
-- Rollback: supabase/rollback/20261201_7420_magazine_sweep_own_secret_ROLLBACK.sql (points the kind back; keeps
-- the vault entry, harmless).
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
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.magazine-sweep') THEN
    RAISE EXCEPTION 'MAG-7420-PRE-001: 20261201_7410 (sweep kind) is not applied on this lane';
  END IF;
  IF to_regprocedure('public.magazine_engine_check(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MAG-7420-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

DO $vault$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'jobs:edge:magazine-files') THEN
    PERFORM vault.create_secret(
      jsonb_build_object('x-magazine-secret',
        replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))::text,
      'jobs:edge:magazine-files', 'Magazine 7420 · header the job engine sends to magazine-files (sweep)');
  END IF;
END
$vault$;

-- True when _secret is the vault value. Only the file service (service_role) may ask.
CREATE FUNCTION public.magazine_engine_check(_secret text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT coalesce(_secret IS NOT NULL AND length(_secret) >= 32 AND _secret = (
           SELECT ds.decrypted_secret::jsonb ->> 'x-magazine-secret'
             FROM vault.decrypted_secrets ds WHERE ds.name = 'jobs:edge:magazine-files'), false);
$fn$;
REVOKE ALL ON FUNCTION public.magazine_engine_check(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.magazine_engine_check(text) TO service_role;

UPDATE public.job_kinds SET extra_headers_secret = 'jobs:edge:magazine-files' WHERE kind = 'cron.magazine-sweep';

DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.magazine-sweep' AND extra_headers_secret = 'jobs:edge:magazine-files') THEN
    RAISE EXCEPTION 'MAG-7420-POST-001: sweep kind not pointed at its own header';
  END IF;
  IF has_function_privilege('anon', 'public.magazine_engine_check(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.magazine_engine_check(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MAG-7420-POST-002: magazine_engine_check is callable by members';
  END IF;
  IF public.magazine_engine_check('wrong-value-wrong-value-wrong-value') THEN
    RAISE EXCEPTION 'MAG-7420-POST-003: a wrong secret was accepted';
  END IF;
  IF NOT public.magazine_engine_check((SELECT ds.decrypted_secret::jsonb ->> 'x-magazine-secret'
                                         FROM vault.decrypted_secrets ds WHERE ds.name = 'jobs:edge:magazine-files')) THEN
    RAISE EXCEPTION 'MAG-7420-POST-004: the vault secret is not accepted';
  END IF;
  RAISE NOTICE 'MAG-7420: magazine-sweep carries its own secret';
END
$post$;

COMMIT;
