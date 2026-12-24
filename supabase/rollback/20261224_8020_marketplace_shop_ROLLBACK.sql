-- ROLLBACK · 20261224_8020 marketplace shop (read-only functions + one index). No data is lost: nothing here stores data.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.mp_shop_tags(integer);
DROP FUNCTION IF EXISTS public.mp_shop_seller(text);
DROP FUNCTION IF EXISTS public.mp_shop_photo(uuid);
DROP FUNCTION IF EXISTS public.mp_shop_photos(text, text, uuid, text, integer, integer);
DROP FUNCTION IF EXISTS public.mp_shop_require_open();
DROP FUNCTION IF EXISTS public.mp_shop_open();
DROP INDEX IF EXISTS public.mp_photos_live_idx;

DO $post$
BEGIN
  IF to_regprocedure('public.mp_shop_open()') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8020 FAIL: mp_shop_open still present';
  END IF;
  RAISE NOTICE 'ROLLBACK 8020: shop functions removed';
END
$post$;

COMMIT;
