-- ROLLBACK of 20261228_8180_marketplace_photo_figures.sql: the figures given by our team are gone. Hearts, orders, past sales
-- and the log (mp_audit) are not touched.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.admin_mp_figures_set(uuid, integer, integer, boolean);
DROP FUNCTION IF EXISTS public.admin_mp_figures(uuid);
DROP FUNCTION IF EXISTS public.mp_shop_figures(uuid[]);
DROP TABLE IF EXISTS public.mp_photo_figures;

COMMIT;
