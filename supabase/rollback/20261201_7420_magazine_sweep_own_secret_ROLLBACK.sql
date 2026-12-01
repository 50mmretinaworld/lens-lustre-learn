-- ROLLBACK · 20261201_7420 — the sweep kind goes back to jobs:edge:send-push; magazine_engine_check is removed.
-- The vault entry jobs:edge:magazine-files is kept (harmless; a re-apply reuses it).
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

UPDATE public.job_kinds SET extra_headers_secret = 'jobs:edge:send-push' WHERE kind = 'cron.magazine-sweep';
DROP FUNCTION IF EXISTS public.magazine_engine_check(text);

COMMIT;
