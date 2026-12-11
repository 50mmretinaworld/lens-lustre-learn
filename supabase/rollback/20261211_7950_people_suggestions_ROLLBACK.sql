-- ROLLBACK · 20261211_7950 people suggestions.
-- dashboard-init falls back to its old list when get_people_suggestions is missing, so this is safe to run while
-- the new function code is deployed. Dropping the table forgets every remembered ✕.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

DROP FUNCTION IF EXISTS public.get_people_suggestions(uuid, integer);
DROP FUNCTION IF EXISTS public.dismiss_suggestion(uuid);
DROP TABLE IF EXISTS public.suggestion_dismissals;

COMMIT;
