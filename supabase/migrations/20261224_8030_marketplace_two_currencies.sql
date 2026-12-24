-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8030 · PHOTO MARKETPLACE — step 4a: two currencies, ₹ and $ (Owner 24 Dec 2026, question boxes).
-- Lanes: staging, production.  Needs 20261224_8000 + 8010 + 8020.
--
-- Owner's rule: every photo has a ₹ price and a $ price that the photographer sets SEPARATELY (not a conversion —
-- e.g. ₹50 and $600). Either may be left blank, never both. Only ₹ given → the buyer pays in ₹; only $ → in $;
-- both → the buyer chooses. The Admin has separate settings per currency: a ₹ commission % and a $ commission %,
-- and two price lists. The money rule is the same in each currency (mp_money_split works in the smallest unit).
--
--   mp_settings  + commission_pct_usd, price_steps_usd (US CENTS). commission_pct / price_steps stay the ₹ ones.
--   mp_photos    price_std / price_ext (whole ₹) become optional; + price_std_usd / price_ext_usd (US cents).
--                Table CHECKs: each pair given together, Extended > Standard, at least one currency.
--   Functions that take or return prices are replaced with the $ pair added at the END of their arguments /
--   columns: mp_check_details, mp_photo_start, mp_photo_update, mp_my_photos, admin_mp_photos, mp_shop_photos,
--   mp_shop_photo; admin_mp_settings_update learns the two new keys.
--
-- ⚠ Same guards as before: writes only through SECURITY DEFINER functions; no shop function returns a private column.
--
-- Rollback: supabase/rollback/20261224_8030_marketplace_two_currencies_ROLLBACK.sql (refuses once a $-only photo exists)
-- PROBE:    supabase/migrations/PROBE_20261224_8030_marketplace_two_currencies.sql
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
  IF to_regprocedure('public.mp_shop_photos(text, text, uuid, text, integer, integer)') IS NULL
     OR to_regprocedure('public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint)') IS NULL THEN
    RAISE EXCEPTION 'MP-8030-PRE-001: 20261224_8000 / 8010 / 8020 (marketplace) are not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'mp_photos' AND column_name = 'price_std_usd') THEN
    RAISE EXCEPTION 'MP-8030-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- 1 · settings: the $ commission and the $ price list ───────────────────────────────────────────────────────────────
ALTER TABLE public.mp_settings
  ADD COLUMN commission_pct_usd numeric(5,2) NOT NULL DEFAULT 10 CHECK (commission_pct_usd BETWEEN 0 AND 50),
  ADD COLUMN price_steps_usd    integer[]    NOT NULL
             DEFAULT '{100,200,300,500,1000,1500,2000,3000,5000,7500,10000,20000,30000,50000,60000,100000}'
             CHECK (cardinality(price_steps_usd) BETWEEN 1 AND 60);
COMMENT ON TABLE public.mp_settings IS
  'Photo Marketplace (20261224_8000, 8030): one row of admin settings. Written only by admin_mp_settings_update(). '
  'commission_pct + price_steps (whole rupees) are for ₹ sales; commission_pct_usd + price_steps_usd (US cents) for $ sales.';

-- 2 · photos: optional ₹ pair, optional $ pair, at least one ─────────────────────────────────────────────────────────
ALTER TABLE public.mp_photos
  ALTER COLUMN price_std DROP NOT NULL,
  ALTER COLUMN price_ext DROP NOT NULL,
  ADD COLUMN price_std_usd integer CHECK (price_std_usd IS NULL OR price_std_usd > 0),
  ADD COLUMN price_ext_usd integer,
  ADD CONSTRAINT mp_photos_inr_pair   CHECK ((price_std IS NULL) = (price_ext IS NULL)),
  ADD CONSTRAINT mp_photos_usd_pair   CHECK ((price_std_usd IS NULL) = (price_ext_usd IS NULL)),
  ADD CONSTRAINT mp_photos_usd_order  CHECK (price_ext_usd > price_std_usd),
  ADD CONSTRAINT mp_photos_some_price CHECK (price_std IS NOT NULL OR price_std_usd IS NOT NULL);
COMMENT ON COLUMN public.mp_photos.price_std     IS 'Standard licence in whole rupees, or NULL when the photo is not sold in ₹.';
COMMENT ON COLUMN public.mp_photos.price_std_usd IS 'Standard licence in US cents, or NULL when the photo is not sold in $ (20261224_8030).';

-- 3 · details check (both currencies) ───────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean);
DROP FUNCTION public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint);
DROP FUNCTION public.mp_check_details(text, text, text[], integer, integer);

CREATE FUNCTION public.mp_check_details(_title text, _description text, _tags text[], _price_std integer, _price_ext integer,
                                        _price_std_usd integer, _price_ext_usd integer)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _set public.mp_settings;
BEGIN
  IF char_length(btrim(coalesce(_title, ''))) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'MP-PHOTO-010: title must be 2 to 120 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _description IS NOT NULL AND char_length(_description) > 2000 THEN
    RAISE EXCEPTION 'MP-PHOTO-011: description: 2000 characters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF cardinality(coalesce(_tags, '{}')) > 20
     OR EXISTS (SELECT 1 FROM unnest(coalesce(_tags, '{}')) t WHERE t IS NULL OR char_length(t) NOT BETWEEN 1 AND 40) THEN
    RAISE EXCEPTION 'MP-PHOTO-012: up to 20 tags, each 1 to 40 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (_price_std IS NULL) <> (_price_ext IS NULL) THEN
    RAISE EXCEPTION 'MP-PHOTO-015: give both ₹ prices (Standard and Extended) or leave both empty' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (_price_std_usd IS NULL) <> (_price_ext_usd IS NULL) THEN
    RAISE EXCEPTION 'MP-PHOTO-016: give both $ prices (Standard and Extended) or leave both empty' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _price_std IS NULL AND _price_std_usd IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-017: give a ₹ price, a $ price, or both' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _set FROM public.mp_settings WHERE id;
  IF _price_std IS NOT NULL THEN
    IF NOT (_price_std = ANY (_set.price_steps)) OR NOT (_price_ext = ANY (_set.price_steps)) THEN
      RAISE EXCEPTION 'MP-PHOTO-013: choose both ₹ prices from the ₹ price list' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF _price_ext <= _price_std THEN
      RAISE EXCEPTION 'MP-PHOTO-014: the Extended price must be higher than the Standard price' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;
  IF _price_std_usd IS NOT NULL THEN
    IF NOT (_price_std_usd = ANY (_set.price_steps_usd)) OR NOT (_price_ext_usd = ANY (_set.price_steps_usd)) THEN
      RAISE EXCEPTION 'MP-PHOTO-018: choose both $ prices from the $ price list' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF _price_ext_usd <= _price_std_usd THEN
      RAISE EXCEPTION 'MP-PHOTO-014: the Extended price must be higher than the Standard price' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_check_details(text, text, text[], integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;

-- 4 · seller: start an upload ($ pair added at the end, optional) ───────────────────────────────────────────────────
CREATE FUNCTION public.mp_photo_start(
  _title text, _description text, _tags text[], _price_std integer, _price_ext integer,
  _model_release boolean, _property_release boolean, _rights_confirmed boolean, _mime text, _bytes bigint,
  _price_std_usd integer DEFAULT NULL, _price_ext_usd integer DEFAULT NULL)
RETURNS TABLE (photo_id uuid, original_key text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_seller();
  _set public.mp_settings;
  _id uuid := gen_random_uuid();
  _ext text;
  _key text;
  _tags_c text[] := public.mp_clean_tags(_tags);
BEGIN
  IF _rights_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'MP-PHOTO-020: confirm that you took this photo and own its copyright' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _ext := CASE _mime WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/tiff' THEN 'tif' END;
  IF _ext IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-021: the file must be JPEG, PNG or TIFF' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _set FROM public.mp_settings WHERE id;
  IF _bytes IS NULL OR _bytes < 102400 OR _bytes > _set.max_original_mb::bigint * 1048576 THEN
    RAISE EXCEPTION 'MP-PHOTO-022: the file must be 100 KB to % MB', _set.max_original_mb USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext, _price_std_usd, _price_ext_usd);

  PERFORM 1 FROM public.mp_sellers WHERE user_id = _uid FOR UPDATE;   -- one start at a time per seller
  IF (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = _uid AND p.status NOT IN ('failed', 'removed'))
     >= _set.max_photos_per_seller THEN
    RAISE EXCEPTION 'MP-PHOTO-023: you have reached the limit of % photos', _set.max_photos_per_seller USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = _uid AND p.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'MP-PHOTO-024: 20 uploads a day at most — please try again tomorrow' USING ERRCODE = 'check_violation';
  END IF;

  _key := 'market/orig/' || _uid::text || '/' || _id::text || '.' || _ext;
  INSERT INTO public.mp_photos (id, seller_id, title, description, tags, price_std, price_ext, price_std_usd, price_ext_usd,
                                model_release, property_release, rights_confirmed_at, original_key, original_mime, original_bytes)
  VALUES (_id, _uid, btrim(_title), nullif(btrim(coalesce(_description, '')), ''), _tags_c, _price_std, _price_ext,
          _price_std_usd, _price_ext_usd, coalesce(_model_release, false), coalesce(_property_release, false), now(),
          _key, _mime, _bytes);
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_start', _uid, jsonb_build_object('photo', _id, 'bytes', _bytes, 'mime', _mime));
  RETURN QUERY SELECT _id, _key;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer) TO authenticated;

-- 5 · seller: edit (all four prices are sent every time; an empty pair = not sold in that currency) ─────────────────
CREATE FUNCTION public.mp_photo_update(_id uuid, _title text, _description text, _tags text[], _price_std integer,
                                       _price_ext integer, _model_release boolean, _property_release boolean,
                                       _price_std_usd integer DEFAULT NULL, _price_ext_usd integer DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _cur text; _new text; _tags_c text[] := public.mp_clean_tags(_tags);
BEGIN
  SELECT status INTO _cur FROM public.mp_photos WHERE id = _id AND seller_id = _uid FOR UPDATE;
  IF _cur IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-040: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _cur NOT IN ('review', 'rejected', 'live') THEN
    RAISE EXCEPTION 'MP-PHOTO-041: this photo cannot be edited while it is %', _cur USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext, _price_std_usd, _price_ext_usd);
  _new := CASE WHEN _cur = 'rejected' THEN 'review' ELSE _cur END;
  UPDATE public.mp_photos
     SET title = btrim(_title), description = nullif(btrim(coalesce(_description, '')), ''), tags = _tags_c,
         price_std = _price_std, price_ext = _price_ext, price_std_usd = _price_std_usd, price_ext_usd = _price_ext_usd,
         model_release = coalesce(_model_release, false), property_release = coalesce(_property_release, false),
         status = _new, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _cur = 'rejected' THEN 'photo_resubmit' ELSE 'photo_edit' END, _uid,
          jsonb_build_object('photo', _id, 'price_std', _price_std, 'price_ext', _price_ext,
                             'price_std_usd', _price_std_usd, 'price_ext_usd', _price_ext_usd));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) TO authenticated;

-- 6 · seller: own list ($ pair added at the end) ────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_my_photos();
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

-- 7 · admin: review list ($ pair added at the end) ──────────────────────────────────────────────────────────────────
DROP FUNCTION public.admin_mp_photos(text);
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

-- 8 · shop: list + one photo ($ pair added at the end). Price sort uses the ₹ price, or the $ price at the Admin
--     Wallet rate when a photo is sold only in $ — for ORDERING only; nothing is ever charged at that rate. ──────────
DROP FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer);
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

DROP FUNCTION public.mp_shop_photo(uuid);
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

-- 9 · admin settings: + commission_pct_usd, price_steps_usd ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_mp_settings_update(_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _old public.mp_settings;
  _new public.mp_settings;
  _bad text;
  _steps integer[];
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch = '{}'::jsonb THEN
    RAISE EXCEPTION 'MP-SET-001: nothing to change' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT k INTO _bad FROM jsonb_object_keys(_patch) k
   WHERE k NOT IN ('commission_pct', 'commission_pct_usd', 'store_fee_pct', 'coupon_max_pct', 'hold_days',
                   'max_original_mb', 'max_photos_per_seller', 'price_steps', 'price_steps_usd', 'agreement_version') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-SET-002: unknown setting %', _bad USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO _old FROM public.mp_settings WHERE id FOR UPDATE;
  _new := _old;
  BEGIN
    IF _patch ? 'commission_pct'        THEN _new.commission_pct        := (_patch ->> 'commission_pct')::numeric(5,2); END IF;
    IF _patch ? 'commission_pct_usd'    THEN _new.commission_pct_usd    := (_patch ->> 'commission_pct_usd')::numeric(5,2); END IF;
    IF _patch ? 'store_fee_pct'         THEN _new.store_fee_pct         := (_patch ->> 'store_fee_pct')::numeric(5,2); END IF;
    IF _patch ? 'coupon_max_pct'        THEN _new.coupon_max_pct        := (_patch ->> 'coupon_max_pct')::integer; END IF;
    IF _patch ? 'hold_days'             THEN _new.hold_days             := (_patch ->> 'hold_days')::integer; END IF;
    IF _patch ? 'max_original_mb'       THEN _new.max_original_mb       := (_patch ->> 'max_original_mb')::integer; END IF;
    IF _patch ? 'max_photos_per_seller' THEN _new.max_photos_per_seller := (_patch ->> 'max_photos_per_seller')::integer; END IF;
    IF _patch ? 'agreement_version'     THEN _new.agreement_version     := _patch ->> 'agreement_version'; END IF;
    IF _patch ? 'price_steps' THEN
      IF jsonb_typeof(_patch -> 'price_steps') <> 'array' THEN RAISE EXCEPTION 'x'; END IF;
      SELECT array_agg(v::integer ORDER BY o) INTO _steps FROM jsonb_array_elements_text(_patch -> 'price_steps') WITH ORDINALITY AS e(v, o);
      _new.price_steps := _steps;
    END IF;
    IF _patch ? 'price_steps_usd' THEN
      IF jsonb_typeof(_patch -> 'price_steps_usd') <> 'array' THEN RAISE EXCEPTION 'x'; END IF;
      SELECT array_agg(v::integer ORDER BY o) INTO _steps FROM jsonb_array_elements_text(_patch -> 'price_steps_usd') WITH ORDINALITY AS e(v, o);
      _new.price_steps_usd := _steps;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'MP-SET-003: a value is not a number' USING ERRCODE = 'invalid_parameter_value';
  END;

  IF _new.commission_pct NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-005: ₹ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.commission_pct_usd NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-013: $ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.store_fee_pct NOT BETWEEN 0 AND 30 THEN
    RAISE EXCEPTION 'MP-SET-006: app store fee must be 0%% to 30%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.coupon_max_pct NOT BETWEEN 0 AND 90 THEN
    RAISE EXCEPTION 'MP-SET-007: largest coupon must be 0%% to 90%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.hold_days NOT BETWEEN 0 AND 60 THEN
    RAISE EXCEPTION 'MP-SET-008: hold days must be 0 to 60' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.max_original_mb NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'MP-SET-009: largest photo file must be 1 to 100 MB' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.max_photos_per_seller NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'MP-SET-010: photos per photographer must be 1 to 1000' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.agreement_version IS NULL OR _new.agreement_version !~ '^[0-9A-Za-z._-]{1,40}$' THEN
    RAISE EXCEPTION 'MP-SET-011: agreement version: letters, numbers, dot, dash (up to 40)' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.price_steps IS NULL OR cardinality(_new.price_steps) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM unnest(_new.price_steps) WITH ORDINALITY a(v, i)
                 WHERE v IS NULL OR v < 10 OR v > 100000
                    OR (i > 1 AND v <= _new.price_steps[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-004: ₹ price list: 1 to 60 whole-rupee prices, ₹10 to ₹1,00,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new.price_steps_usd IS NULL OR cardinality(_new.price_steps_usd) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM unnest(_new.price_steps_usd) WITH ORDINALITY a(v, i)
                 WHERE v IS NULL OR v < 50 OR v > 1000000
                    OR (i > 1 AND v <= _new.price_steps_usd[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-012: $ price list: 1 to 60 prices in cents, $0.50 to $10,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mp_settings
     SET commission_pct = _new.commission_pct, commission_pct_usd = _new.commission_pct_usd,
         store_fee_pct = _new.store_fee_pct, coupon_max_pct = _new.coupon_max_pct,
         hold_days = _new.hold_days, max_original_mb = _new.max_original_mb,
         max_photos_per_seller = _new.max_photos_per_seller, price_steps = _new.price_steps,
         price_steps_usd = _new.price_steps_usd, agreement_version = _new.agreement_version,
         updated_at = now(), updated_by = _uid
   WHERE id
  RETURNING * INTO _new;   -- the table CHECKs refuse out-of-range values here

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'settings_update', NULL, jsonb_build_object('old', to_jsonb(_old) - 'id', 'new', to_jsonb(_new) - 'id'));
  RETURN to_jsonb(_new) - 'id';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_settings_update(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_settings_update(jsonb) TO authenticated;

DO $post$
DECLARE _bad text;
BEGIN
  SELECT string_agg(p.proname, ', ') INTO _bad
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_shop\_%'
     AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proargnames, '{}')) a
                  WHERE a IN ('original_key', 'original_sha256', 'phash', 'legal_name', 'pan_last4', 'original_etag'));
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8030-POST-001: a shop function returns a private column (%)', _bad;
  END IF;
  IF has_function_privilege('anon', 'public.mp_check_details(text, text, text[], integer, integer, integer, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_check_details(text, text, text[], integer, integer, integer, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer)', 'EXECUTE')
     OR has_table_privilege('anon', 'public.mp_photos', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_photos', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8030-POST-002: reachable beyond the plan';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
         AND proname IN ('mp_photo_start', 'mp_photo_update', 'mp_check_details')) <> 3 THEN
    RAISE EXCEPTION 'MP-8030-POST-003: an old overload is still present';
  END IF;
  RAISE NOTICE 'MP-8030: two currencies (₹ and $) applied';
END
$post$;

COMMIT;
