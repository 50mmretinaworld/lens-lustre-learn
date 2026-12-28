-- 20261228_8140 · Winners leaves the top menu (Owner 28 Dec 2026: "move Winners in footer menu"). Lanes: staging, production.
-- The saved menu (site_settings.navigation_menu) wins over the code's default, so the one saved flag is changed here:
-- /winners show_in_nav true -> false. Nothing else in the menu is touched, and Admin -> Menu Builder can turn it on
-- again. The footer link is in SiteFooter.tsx. A lane that never saved a menu uses the code's default: no change.
-- Rollback: supabase/rollback/20261228_8140_winners_to_footer_ROLLBACK.sql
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
   SET value = (SELECT jsonb_agg(CASE WHEN e ->> 'path' = '/winners' THEN jsonb_set(e, '{show_in_nav}', 'false'::jsonb) ELSE e END ORDER BY ord)
                  FROM jsonb_array_elements(s.value::jsonb) WITH ORDINALITY AS t(e, ord)),
       updated_at = now()
 WHERE s.key = 'navigation_menu'
   AND jsonb_typeof(s.value::jsonb) = 'array'
   AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.value::jsonb) x WHERE x ->> 'path' = '/winners' AND x ->> 'show_in_nav' = 'true');

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM public.site_settings s, jsonb_array_elements(s.value::jsonb) x
              WHERE s.key = 'navigation_menu' AND jsonb_typeof(s.value::jsonb) = 'array'
                AND x ->> 'path' = '/winners' AND x ->> 'show_in_nav' = 'true') THEN
    RAISE EXCEPTION 'NAV-8140-POST-001: Winners is still in the top menu';
  END IF;
  RAISE NOTICE 'NAV-8140: Winners is out of the top menu';
END
$post$;

COMMIT;
