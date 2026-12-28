-- ROLLBACK 20261228_8140 · Winners back in the top menu.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

UPDATE public.site_settings s
   SET value = (SELECT jsonb_agg(CASE WHEN e ->> 'path' = '/winners' THEN jsonb_set(e, '{show_in_nav}', 'true'::jsonb) ELSE e END ORDER BY ord)
                  FROM jsonb_array_elements(s.value::jsonb) WITH ORDINALITY AS t(e, ord)),
       updated_at = now()
 WHERE s.key = 'navigation_menu'
   AND jsonb_typeof(s.value::jsonb) = 'array'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.value::jsonb) x WHERE x ->> 'path' = '/winners' AND x ->> 'show_in_nav' = 'false');

COMMIT;
