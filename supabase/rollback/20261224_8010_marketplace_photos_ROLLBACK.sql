-- ROLLBACK · 20261224_8010 marketplace photos.
-- Removes the photo table and its functions. Leaves 20261224_8000 (switch, settings, sellers, audit) in place.
-- ⚠ Rows in mp_photos are lost. R2 objects under market/orig/ and market/preview/ are NOT deleted by this file:
--   list them in the Cloudflare dashboard and delete by hand if the feature is abandoned.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.admin_mp_photo_decide(uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_mp_photos(text);
DROP FUNCTION IF EXISTS public.mp_photo_remove(uuid);
DROP FUNCTION IF EXISTS public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean);
DROP FUNCTION IF EXISTS public.mp_my_photos();
DROP FUNCTION IF EXISTS public.mp_preview_pending();
DROP FUNCTION IF EXISTS public.mp_sweep_done(uuid[]);
DROP FUNCTION IF EXISTS public.mp_sweep_list(integer);
DROP FUNCTION IF EXISTS public.mp_preview_fail(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.mp_preview_done(uuid, uuid, integer, integer, text, text, integer, integer);
DROP FUNCTION IF EXISTS public.mp_preview_check(uuid, uuid);
DROP FUNCTION IF EXISTS public.mp_preview_claim();
DROP FUNCTION IF EXISTS public.mp_require_converter();
DROP FUNCTION IF EXISTS public.mp_photo_uploaded(uuid, text, boolean, text);
DROP FUNCTION IF EXISTS public.mp_photo_upload_info(uuid);
DROP FUNCTION IF EXISTS public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint);
DROP FUNCTION IF EXISTS public.mp_clean_tags(text[]);
DROP FUNCTION IF EXISTS public.mp_check_details(text, text, text[], integer, integer);
DROP FUNCTION IF EXISTS public.mp_require_seller();
DROP TABLE IF EXISTS public.mp_photos RESTRICT;

DO $post$
BEGIN
  IF to_regclass('public.mp_photos') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8010: mp_photos still there';
  END IF;
  RAISE NOTICE 'ROLLBACK 8010: marketplace photos removed (8000 foundation kept)';
END
$post$;

COMMIT;
