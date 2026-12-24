-- ROLLBACK · 20261224_8021 mp_shop_public(). Stores nothing; dropping it only makes shop pages fall back to "noindex".
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.mp_shop_public();

DO $post$
BEGIN
  IF to_regprocedure('public.mp_shop_public()') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8021 FAIL: mp_shop_public still present';
  END IF;
  RAISE NOTICE 'ROLLBACK 8021: mp_shop_public removed';
END
$post$;

COMMIT;
