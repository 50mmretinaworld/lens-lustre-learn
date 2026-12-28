-- ROLLBACK of 20261228_8170_marketplace_shop_admin.sql: hearts, categories of photos, past sales, searches, price questions and the
-- new admin tools are gone; the shop functions are the ones of 8120 / 8030 / 8040 / 8000 again.
-- LOST: hearts, past sales, searched words, price questions, own commissions, covers, the kept licence words. Orders, prices and
-- photos stay. A photo an admin has hidden goes back to "waiting for review" (never straight into the shop).
-- Deploy the code before it first, or the new pages answer with an error.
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

DROP TRIGGER IF EXISTS mp_orders_mail ON public.mp_orders;
DROP TRIGGER IF EXISTS mp_orders_words ON public.mp_orders;
DROP TRIGGER IF EXISTS mp_photos_category ON public.mp_photos;

-- the functions 8170 changed in place get their old text back
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    -- buying can be switched off; a photographer's own commission
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  PERFORM public.mp_shop_require_open();
  IF NOT public.mp_may('buy') THEN                                   -- 8170
    RAISE EXCEPTION 'MP-ORDER-009: buying is closed right now' USING ERRCODE = 'insufficient_privilege';
  END IF;$a$,
     $b$  PERFORM public.mp_shop_require_open();$b$),
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  SELECT * INTO _set FROM public.mp_settings WHERE id;
  SELECT coalesce(s.own_commission, _set.commission_pct), coalesce(s.own_commission, _set.commission_pct_usd)   -- 8170
    INTO _set.commission_pct, _set.commission_pct_usd FROM public.mp_sellers s WHERE s.user_id = _p.seller_id;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings WHERE id;$b$),
    ('public.mp_coupon_quote(uuid, text, text, text)',
     $a$  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  SELECT coalesce(s.own_commission, _set.commission_pct), coalesce(s.own_commission, _set.commission_pct_usd)   -- 8170
    INTO _set.commission_pct, _set.commission_pct_usd FROM public.mp_sellers s WHERE s.user_id = _p.seller_id;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;$b$),
    -- a photographer's own photo limit
    ('public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer)',
     $a$  SELECT * INTO _set FROM public.mp_settings WHERE id;
  SELECT coalesce(s.own_limit, _set.max_photos_per_seller)           -- 8170
    INTO _set.max_photos_per_seller FROM public.mp_sellers s WHERE s.user_id = _uid;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings WHERE id;$b$),
    -- "who can apply to sell"
    ('public.mp_seller_apply(text, text, text, text)',
     $a$  IF NOT public.feature_allowed('marketplace', _uid) OR NOT public.mp_may('sell') THEN   -- 8170$a$,
     $b$  IF NOT public.feature_allowed('marketplace', _uid) THEN$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8170-ROLLBACK: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

DO $drop$
DECLARE _f regprocedure;
BEGIN
  FOR _f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
               AND p.proname IN ('mp_guess_category', 'tg_mp_photos_category', 'mp_sold_count', 'mp_search_patterns', 'mp_shop_cards', 'mp_shop_photos', 'mp_shop_similar', 'mp_shop_by_picture', 'mp_shop_photo', 'mp_shop_cats', 'mp_shop_people', 'mp_shop_collections', 'mp_photo_love', 'mp_search_note', 'mp_shop_top_words', 'mp_my_photos', 'mp_category_ok', 'mp_photo_category', 'mp_price_answer', 'tg_mp_orders_words', 'mp_my_purchases', 'mp_buyer_mail', 'tg_mp_orders_mail', 'admin_mp_photos', 'admin_mp_photo_edit', 'admin_mp_photos_bulk', 'admin_mp_price_ask', 'admin_mp_past_sale_add', 'admin_mp_past_sale_remove', 'admin_mp_past_sales', 'admin_mp_order_mail', 'admin_mp_sellers', 'admin_mp_seller_set', 'admin_mp_collections_order', 'admin_mp_collections', 'admin_mp_searches', 'admin_mp_dashboard') LOOP
    EXECUTE 'DROP FUNCTION ' || _f;
  END LOOP;
END
$drop$;

DELETE FROM public.notification_types WHERE type = 'shop_price_ask';
DROP TABLE IF EXISTS public.mp_price_asks, public.mp_searches, public.mp_past_sales, public.mp_photo_loves;
ALTER TABLE public.mp_orders DROP COLUMN IF EXISTS licence_words;
ALTER TABLE public.mp_collections DROP COLUMN IF EXISTS position;
ALTER TABLE public.mp_sellers DROP COLUMN IF EXISTS star, DROP COLUMN IF EXISTS cover, DROP COLUMN IF EXISTS own_commission, DROP COLUMN IF EXISTS own_limit;
UPDATE public.mp_photos SET status = 'review', updated_at = now() WHERE status = 'hidden';
ALTER TABLE public.mp_photos DROP COLUMN IF EXISTS category, DROP COLUMN IF EXISTS choice, DROP COLUMN IF EXISTS pin,
  DROP CONSTRAINT mp_photos_status_check,
  ADD CONSTRAINT mp_photos_status_check CHECK (status IN ('uploading', 'queued', 'processing', 'review', 'live', 'rejected', 'failed', 'removed'));

-- as 20261226_8120_marketplace_discovery.sql
CREATE FUNCTION public.mp_shop_photos(_q text DEFAULT NULL, _tag text DEFAULT NULL, _seller uuid DEFAULT NULL,
                                      _sort text DEFAULT 'new', _limit integer DEFAULT 24, _offset integer DEFAULT 0,
                                      _shape text DEFAULT NULL, _colour text DEFAULT NULL, _collection text DEFAULT NULL)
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
  _cid uuid;
BEGIN
  PERFORM public.mp_shop_require_open();
  IF coalesce(_sort, 'new') NOT IN ('new', 'price_low', 'price_high') THEN
    RAISE EXCEPTION 'MP-SHOP-002: unknown sort' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _shape IS NOT NULL AND _shape NOT IN ('landscape', 'portrait', 'square', 'panorama') THEN
    RAISE EXCEPTION 'MP-SHOP-004: unknown shape' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _colour IS NOT NULL AND _colour NOT IN ('red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'bw') THEN
    RAISE EXCEPTION 'MP-SHOP-005: unknown colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _collection IS NOT NULL THEN
    SELECT c.id INTO _cid FROM public.mp_collections c WHERE c.slug = _collection AND c.shown;
    IF _cid IS NULL THEN RETURN; END IF;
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
      LEFT JOIN public.mp_collection_photos cp ON cp.collection_id = _cid AND cp.photo_id = p.id
     WHERE p.status = 'live'
       AND (_seller IS NULL OR p.seller_id = _seller)
       AND (_tg IS NULL OR _tg = ANY (p.tags))
       AND (_shape IS NULL OR p.shape = _shape)
       AND (_colour IS NULL OR _colour = ANY (p.colours))
       AND (_cid IS NULL OR cp.photo_id IS NOT NULL)
       AND (_pat IS NULL OR p.title ILIKE _pat OR p.description ILIKE _pat
            OR array_to_string(p.tags, ' ') ILIKE _pat OR pr.full_name ILIKE _pat)
     ORDER BY CASE WHEN _sort = 'price_low'  THEN coalesce(p.price_std::numeric, p.price_std_usd * _rate / 100) END ASC,
              CASE WHEN _sort = 'price_high' THEN coalesce(p.price_std::numeric, p.price_std_usd * _rate / 100) END DESC,
              cp.position, p.reviewed_at DESC, p.id
     LIMIT _lim OFFSET _off;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text) TO anon, authenticated;

-- as 20261226_8120_marketplace_discovery.sql
CREATE FUNCTION public.mp_shop_similar(_id uuid, _limit integer DEFAULT 8)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _me record;
BEGIN
  PERFORM public.mp_shop_require_open();
  SELECT x.seller_id AS seller, x.tags AS tg, coalesce(x.colours, '{}') AS co, x.shape AS sh INTO _me
    FROM public.mp_photos x WHERE x.id = _id AND x.status = 'live';
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY
    WITH scored AS (
      SELECT p.id AS pid,
             3 * (SELECT count(*) FROM unnest(p.tags) t WHERE t = ANY (_me.tg))
             + 2 * (SELECT count(*) FROM unnest(p.colours) c WHERE c = ANY (_me.co)) AS pts,
             (p.shape IS NOT DISTINCT FROM _me.sh)::integer AS same_shape
        FROM public.mp_photos p
       WHERE p.status = 'live' AND p.id <> _id AND p.seller_id <> _me.seller
         AND (p.tags && _me.tg OR p.colours && _me.co)
    )
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, pr.avatar_url, p.title, p.tags, p.price_std, p.price_ext,
           p.preview_key, p.preview_w, p.preview_h, p.reviewed_at, count(*) OVER (), p.price_std_usd, p.price_ext_usd
      FROM scored z
      JOIN public.mp_photos p ON p.id = z.pid
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     ORDER BY z.pts + z.same_shape DESC, p.reviewed_at DESC, p.id
     LIMIT least(greatest(coalesce(_limit, 8), 1), 24);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_similar(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_similar(uuid, integer) TO anon, authenticated;

-- as 20261224_8030_marketplace_two_currencies.sql
CREATE FUNCTION public.mp_shop_photo(_id uuid)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               description text, tags text[], price_std integer, price_ext integer, preview_key text,
               preview_w integer, preview_h integer, width integer, height integer, file_type text,
               file_bytes bigint, model_release boolean, property_release boolean, listed_at timestamptz,
               price_std_usd integer, price_ext_usd integer)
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
           p.original_bytes, p.model_release, p.property_release, p.reviewed_at, p.price_std_usd, p.price_ext_usd
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.id = _id AND p.status = 'live';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photo(uuid) TO anon, authenticated;

-- as 20261226_8120_marketplace_discovery.sql
CREATE FUNCTION public.mp_shop_collections(_slug text DEFAULT NULL, _limit integer DEFAULT 60)
RETURNS TABLE (slug text, name text, blurb text, photos bigint, covers text[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT c.slug, c.name, c.blurb, count(*), (array_agg(p.preview_key ORDER BY cp.position, p.id))[1:3]
      FROM public.mp_collections c
      JOIN public.mp_collection_photos cp ON cp.collection_id = c.id
      JOIN public.mp_photos p ON p.id = cp.photo_id AND p.status = 'live'
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE c.shown AND (_slug IS NULL OR c.slug = _slug)
     GROUP BY c.id
     ORDER BY c.created_at DESC, c.id
     LIMIT least(greatest(coalesce(_limit, 60), 1), 100);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_collections(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_collections(text, integer) TO anon, authenticated;

-- as 20261226_8120_marketplace_discovery.sql
CREATE FUNCTION public.admin_mp_collections()
RETURNS TABLE (id uuid, slug text, name text, blurb text, shown boolean, updated_at timestamptz, photos jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT c.id, c.slug, c.name, c.blurb, c.shown, c.updated_at,
           coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'preview_key', p.preview_key,
                                                         'on_sale', p.status = 'live') ORDER BY cp.position, p.id)
                       FROM public.mp_collection_photos cp JOIN public.mp_photos p ON p.id = cp.photo_id
                      WHERE cp.collection_id = c.id), '[]'::jsonb)
      FROM public.mp_collections c
     ORDER BY c.created_at DESC, c.id;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collections() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collections() TO authenticated;

-- as 20261224_8030_marketplace_two_currencies.sql
CREATE FUNCTION public.mp_my_photos()
RETURNS TABLE (id uuid, status text, title text, description text, tags text[], price_std integer, price_ext integer,
               model_release boolean, property_release boolean, preview_key text, preview_w integer, preview_h integer,
               width integer, height integer, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz, price_std_usd integer, price_ext_usd integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT p.id, p.status, p.title, p.description, p.tags, p.price_std, p.price_ext, p.model_release, p.property_release,
           p.preview_key, p.preview_w, p.preview_h, p.width, p.height, p.fail_code, p.review_note, p.created_at,
           p.ready_at, p.reviewed_at, p.price_std_usd, p.price_ext_usd
      FROM public.mp_photos p
     WHERE p.seller_id = _uid AND p.status <> 'removed'
     ORDER BY p.created_at DESC
     LIMIT 1000;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;

-- as 20261224_8040_marketplace_orders.sql
CREATE FUNCTION public.mp_my_purchases()
RETURNS TABLE (id uuid, photo_id uuid, title text, licence text, currency text, paid_minor bigint, status text,
               licence_no text, downloads integer, download_limit integer, paid_at timestamptz, preview_key text,
               seller_id uuid, seller_name text, seller_handle text, can_download boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT o.id, o.photo_id, o.title, o.licence, o.currency, o.paid_minor, o.status, o.licence_no, o.downloads, 5,
           o.paid_at, ph.preview_key, o.seller_id, pr.full_name, pr.custom_url,
           (o.status IN ('paid', 'released') AND o.downloads < 5 AND ph.id IS NOT NULL AND ph.original_deleted_at IS NULL)
      FROM public.mp_orders o
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.profiles pr ON pr.id = o.seller_id
     WHERE o.buyer_id = _uid AND o.status IN ('paid', 'released', 'refunded')
     ORDER BY o.paid_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;

-- as 20261224_8030_marketplace_two_currencies.sql
CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review')
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, status text, title text, description text,
               tags text[], price_std integer, price_ext integer, model_release boolean, property_release boolean,
               preview_key text, preview_w integer, preview_h integer, width integer, height integer,
               original_bytes bigint, dup_of uuid, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz, price_std_usd integer, price_ext_usd integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, p.status, p.title, p.description, p.tags, p.price_std,
           p.price_ext, p.model_release, p.property_release, p.preview_key, p.preview_w, p.preview_h, p.width,
           p.height, p.original_bytes, p.dup_of, p.fail_code, p.review_note, p.created_at, p.ready_at, p.reviewed_at,
           p.price_std_usd, p.price_ext_usd
      FROM public.mp_photos p
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE _status IS NULL OR p.status = _status
     ORDER BY coalesce(p.ready_at, p.created_at) DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text) TO authenticated;

-- as 20261224_8000_marketplace_foundation.sql
CREATE FUNCTION public.admin_mp_sellers(_status text DEFAULT NULL)
RETURNS TABLE (user_id uuid, full_name text, handle text, avatar_url text, status text, legal_name text, pan_last4 text,
               about_work text, agreement_version text, agreement_accepted_at timestamptz, kyc_checked boolean,
               applied_at timestamptz, reviewed_at timestamptz, admin_note text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('pending', 'approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT s.user_id, p.full_name, p.custom_url, p.avatar_url, s.status, s.legal_name, s.pan_last4, s.about_work,
           s.agreement_version, s.agreement_accepted_at, s.kyc_checked, s.applied_at, s.reviewed_at, s.admin_note
      FROM public.mp_sellers s
      JOIN public.profiles p ON p.id = s.user_id
     WHERE _status IS NULL OR s.status = _status
     ORDER BY (s.status = 'pending') DESC, s.applied_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sellers(text) TO authenticated;

COMMIT;
