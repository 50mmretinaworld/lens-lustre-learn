-- ROLLBACK of 20261226_8120_marketplace_discovery.sql: filters, similar photos and collections gone; mp_shop_photos as in 8030.
-- Collections made by an admin are lost. Photos, prices, orders and licences are not touched.
-- Deploy the code before it first, or a shape / colour filter or a collection page answers with an error.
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

DROP FUNCTION IF EXISTS public.admin_mp_collection_delete(uuid);
DROP FUNCTION IF EXISTS public.admin_mp_collection_save(uuid, text, text, uuid[], boolean);
DROP FUNCTION IF EXISTS public.admin_mp_collection_pick(text, integer, integer);
DROP FUNCTION IF EXISTS public.admin_mp_collections();
DROP FUNCTION IF EXISTS public.mp_shop_collections(text, integer);
DROP FUNCTION IF EXISTS public.mp_shop_similar(uuid, integer);
DROP FUNCTION IF EXISTS public.mp_colours_save(uuid, text, text[]);
DROP FUNCTION IF EXISTS public.mp_colours_claim(integer);
DROP FUNCTION IF EXISTS public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text);
DROP TABLE IF EXISTS public.mp_collection_photos;
DROP TABLE IF EXISTS public.mp_collections;
ALTER TABLE public.mp_photos DROP COLUMN IF EXISTS colours, DROP COLUMN IF EXISTS shape;

CREATE FUNCTION public.mp_shop_photos(_q text DEFAULT NULL, _tag text DEFAULT NULL, _seller uuid DEFAULT NULL,
                                      _sort text DEFAULT 'new', _limit integer DEFAULT 24, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer)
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
  _rate numeric;
BEGIN
  PERFORM public.mp_shop_require_open();
  IF coalesce(_sort, 'new') NOT IN ('new', 'price_low', 'price_high') THEN
    RAISE EXCEPTION 'MP-SHOP-002: unknown sort' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _qq IS NOT NULL THEN
    _pat := '%' || replace(replace(replace(_qq, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  BEGIN
    SELECT nullif((ss.value ->> 'rate')::numeric, 0) INTO _rate FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _rate := NULL;
  END;
  _rate := coalesce(_rate, 85);
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, pr.avatar_url, p.title, p.tags, p.price_std, p.price_ext,
           p.preview_key, p.preview_w, p.preview_h, p.reviewed_at, count(*) OVER (), p.price_std_usd, p.price_ext_usd
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
       AND (_seller IS NULL OR p.seller_id = _seller)
       AND (_tg IS NULL OR _tg = ANY (p.tags))
       AND (_pat IS NULL OR p.title ILIKE _pat OR p.description ILIKE _pat
            OR array_to_string(p.tags, ' ') ILIKE _pat OR pr.full_name ILIKE _pat)
     ORDER BY CASE WHEN _sort = 'price_low'  THEN coalesce(p.price_std::numeric, p.price_std_usd * _rate / 100) END ASC,
              CASE WHEN _sort = 'price_high' THEN coalesce(p.price_std::numeric, p.price_std_usd * _rate / 100) END DESC,
              p.reviewed_at DESC, p.id
     LIMIT _lim OFFSET _off;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer) TO anon, authenticated;

COMMIT;
