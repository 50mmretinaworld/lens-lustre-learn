-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8020 · PHOTO MARKETPLACE — step 3: the shop (read only).
-- Lanes: staging, production.  Needs 20261224_8000 + 8010.
--
-- What a visitor can read, and nothing more:
--   mp_shop_open()             is the shop open for me? Switch 'everyone' → anyone (signed in or not);
--                              'selected' → listed members; admins always (to check it before it opens).
--   mp_shop_photos(...)        live photos of approved sellers whose account is in good standing: title, tags,
--                              both prices, the WATERMARKED preview key and its size. Search, tag, seller, sort, page.
--   mp_shop_photo(_id)         one live photo + facts a buyer needs (pixel size, file type and size, releases).
--   mp_shop_seller(_handle)    a photographer's shop header (name, handle, avatar, bio, number of photos).
--   mp_shop_tags(_limit)       most used tags of live photos.
--
-- ⚠ No function here returns original_key, sha256, pHash, the seller's legal name or PAN, or any non-live photo.
--   A closed shop answers MP-SHOP-001 (the page shows "not open yet"), never rows.
--
-- Rollback: supabase/rollback/20261224_8020_marketplace_shop_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261224_8020_marketplace_shop.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION
      'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.mp_photos') IS NULL OR to_regclass('public.mp_sellers') IS NULL THEN
    RAISE EXCEPTION 'MP-8020-PRE-001: 20261224_8000 / 8010 (marketplace) are not applied';
  END IF;
  IF to_regclass('public.feature_access') IS NULL THEN
    RAISE EXCEPTION 'MP-8020-PRE-002: feature_access missing';
  END IF;
  IF to_regprocedure('public.mp_shop_photos(text, text, uuid, text, integer, integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8020-PRE-003: already applied — roll back first';
  END IF;
END
$pre$;

-- P28: mp_photos · partial, live rows only · the shop's "newest first" list (reviewed_at = when it went live).
CREATE INDEX mp_photos_live_idx ON public.mp_photos (reviewed_at DESC) WHERE status = 'live';

-- 1 · is the shop open for me? ───────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_open()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce((SELECT fa.mode = 'everyone' FROM public.feature_access fa WHERE fa.feature = 'marketplace'), false)
      OR ((SELECT auth.uid()) IS NOT NULL
          AND (public.feature_allowed('marketplace', (SELECT auth.uid()))
               OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_open() TO anon, authenticated;

-- internal: refuse when closed
CREATE FUNCTION public.mp_shop_require_open()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.mp_shop_open() THEN
    RAISE EXCEPTION 'MP-SHOP-001: the marketplace is not open yet' USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_require_open() FROM PUBLIC, anon, authenticated;

-- 2 · the photo list ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_photos(_q text DEFAULT NULL, _tag text DEFAULT NULL, _seller uuid DEFAULT NULL,
                                      _sort text DEFAULT 'new', _limit integer DEFAULT 24, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _qq  text := nullif(left(btrim(coalesce(_q, '')), 80), '');
  _tg  text := nullif(lower(left(btrim(coalesce(_tag, '')), 40)), '');
  _pat text;
  _lim integer := least(greatest(coalesce(_limit, 24), 1), 60);
  _off integer := least(greatest(coalesce(_offset, 0), 0), 5000);
BEGIN
  PERFORM public.mp_shop_require_open();
  IF coalesce(_sort, 'new') NOT IN ('new', 'price_low', 'price_high') THEN
    RAISE EXCEPTION 'MP-SHOP-002: unknown sort' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _qq IS NOT NULL THEN
    _pat := '%' || replace(replace(replace(_qq, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, pr.avatar_url, p.title, p.tags, p.price_std, p.price_ext,
           p.preview_key, p.preview_w, p.preview_h, p.reviewed_at, count(*) OVER ()
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
       AND (_seller IS NULL OR p.seller_id = _seller)
       AND (_tg IS NULL OR _tg = ANY (p.tags))
       AND (_pat IS NULL OR p.title ILIKE _pat OR p.description ILIKE _pat
            OR array_to_string(p.tags, ' ') ILIKE _pat OR pr.full_name ILIKE _pat)
     ORDER BY CASE WHEN _sort = 'price_low'  THEN p.price_std END ASC,
              CASE WHEN _sort = 'price_high' THEN p.price_std END DESC,
              p.reviewed_at DESC, p.id
     LIMIT _lim OFFSET _off;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer) TO anon, authenticated;

-- 3 · one photo ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_photo(_id uuid)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               description text, tags text[], price_std integer, price_ext integer, preview_key text,
               preview_w integer, preview_h integer, width integer, height integer, file_type text,
               file_bytes bigint, model_release boolean, property_release boolean, listed_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, pr.avatar_url, p.title, p.description, p.tags,
           p.price_std, p.price_ext, p.preview_key, p.preview_w, p.preview_h, p.width, p.height,
           CASE p.original_mime WHEN 'image/jpeg' THEN 'JPEG' WHEN 'image/png' THEN 'PNG' ELSE 'TIFF' END,
           p.original_bytes, p.model_release, p.property_release, p.reviewed_at
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.id = _id AND p.status = 'live';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photo(uuid) TO anon, authenticated;

-- 4 · a photographer's shop header ────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_seller(_handle text)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text,
               selling_since timestamptz, photo_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _h text := btrim(coalesce(_handle, ''));
BEGIN
  PERFORM public.mp_shop_require_open();
  IF _h = '' OR char_length(_h) > 80 THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, pr.bio, s.reviewed_at,
           (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = pr.id AND p.status = 'live')
      FROM public.profiles pr
      JOIN public.mp_sellers s ON s.user_id = pr.id AND s.status = 'approved'
     WHERE NOT pr.is_suspended AND NOT pr.is_banned
       AND CASE WHEN _h ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN pr.id = _h::uuid
                ELSE pr.custom_url = _h END
     LIMIT 1;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_seller(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_seller(text) TO anon, authenticated;

-- 5 · tags ────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_tags(_limit integer DEFAULT 20)
RETURNS TABLE (tag text, photos bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT t.tag, count(*)
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
      CROSS JOIN LATERAL unnest(p.tags) AS t(tag)
     WHERE p.status = 'live'
     GROUP BY t.tag
     ORDER BY count(*) DESC, t.tag
     LIMIT least(greatest(coalesce(_limit, 20), 1), 50);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_tags(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_tags(integer) TO anon, authenticated;

DO $post$
DECLARE _bad text;
BEGIN
  -- no shop function may hand out a private column
  SELECT string_agg(p.proname, ', ') INTO _bad
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_shop\_%'
     AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proargnames, '{}')) a
                  WHERE a IN ('original_key', 'original_sha256', 'phash', 'legal_name', 'pan_last4', 'original_etag'));
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8020-POST-001: a shop function returns a private column (%)', _bad;
  END IF;
  IF has_function_privilege('anon', 'public.mp_shop_require_open()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_shop_require_open()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.mp_photos', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8020-POST-002: reachable beyond the plan';
  END IF;
  RAISE NOTICE 'MP-8020: marketplace shop reads applied';
END
$post$;

COMMIT;
