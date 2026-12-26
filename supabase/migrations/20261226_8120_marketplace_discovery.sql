-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261226_8120 · PHOTO MARKETPLACE — filters, similar photos, collections (designs approved by the Owner, 26 Dec 2026).
-- Lanes: staging, production.  Needs 8010 (photos), 8020 / 8030 (shop), 8110 (file plan).
--
--   1. FILTERS. mp_photos.shape is worked out from the photo's own size (never stored by hand); mp_photos.colours holds
--      up to 3 main colours, found by the preview job from the watermarked preview:
--        mp_colours_claim(limit)              converter only: photos with a preview and no colours yet (old ones too)
--        mp_colours_save(photo, key, colours) converter only
--      mp_shop_photos gains _shape, _colour and _collection. Old callers (6 named arguments) keep working.
--   2. SIMILAR PHOTOS. mp_shop_similar(photo): shared tags, shared colours, same shape. The same photographer's photos
--      are left out: the page already shows them under "More from".
--   3. COLLECTIONS. mp_collections + mp_collection_photos, no API grants; written only by admin_mp_collection_save /
--      _delete (admins, each change in mp_audit). Shoppers read them through mp_shop_collections. A photo that is not on
--      sale is never counted or shown, so it leaves its collection by itself (and is back when it is on sale again).
--
-- Rollback: supabase/rollback/20261226_8120_marketplace_discovery_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261226_8120_marketplace_discovery.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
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

DO $pre$
BEGIN
  IF to_regprocedure('public.mp_preview_plan(uuid, uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MP-8120-PRE-001: 20261226_8110 is not applied';
  END IF;
  IF to_regprocedure('public.mp_shop_photos(text, text, uuid, text, integer, integer)') IS NULL
     OR to_regclass('public.mp_collections') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8120-PRE-002: mp_shop_photos is not the 8030 version, or 8120 is applied already';
  END IF;
END
$pre$;

-- ── 1 · shape and colours ───────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_photos
  ADD COLUMN shape text GENERATED ALWAYS AS (
    CASE WHEN width IS NULL OR height IS NULL THEN NULL
         WHEN width >= 2 * height THEN 'panorama'
         WHEN width * 10 > height * 11 THEN 'landscape'
         WHEN height * 10 > width * 11 THEN 'portrait'
         ELSE 'square' END) STORED,
  ADD COLUMN colours text[] CONSTRAINT mp_photos_colours_known CHECK (colours IS NULL OR (cardinality(colours) <= 3
    AND colours <@ ARRAY['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'bw']));
COMMENT ON COLUMN public.mp_photos.colours IS
  '20261226_8120: up to 3 main colours, found by the preview job; NULL = not looked at yet, empty = none stands out.';

CREATE FUNCTION public.mp_colours_claim(_limit integer DEFAULT 50)
RETURNS TABLE (photo_id uuid, preview_key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_converter();
  RETURN QUERY
    SELECT p.id, p.preview_key FROM public.mp_photos p
     WHERE p.colours IS NULL AND p.preview_key IS NOT NULL AND p.status IN ('review', 'live')
     ORDER BY p.ready_at DESC NULLS LAST, p.id
     LIMIT least(greatest(coalesce(_limit, 50), 1), 200);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_colours_claim(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_colours_claim(integer) TO authenticated;

CREATE FUNCTION public.mp_colours_save(_id uuid, _preview_key text, _colours text[])
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_converter();
  IF _colours IS NULL THEN
    RAISE EXCEPTION 'MP-JOB-007: colours are missing' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET colours = _colours, updated_at = now()
   WHERE id = _id AND preview_key = _preview_key AND colours IS NULL;
  RETURN FOUND;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_colours_save(uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_colours_save(uuid, text, text[]) TO authenticated;

-- ── 2 · collections ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_collections (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text        NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  blurb       text        CHECK (blurb IS NULL OR char_length(blurb) BETWEEN 1 AND 200),
  shown       boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mp_collections IS
  'Photo Marketplace (20261226_8120): named groups of photos on sale. Written only by admin_mp_collection_save / _delete.';
-- P28: mp_collections · a handful of rows · the page address names one collection.
CREATE UNIQUE INDEX mp_collections_slug_uidx ON public.mp_collections (slug);
ALTER TABLE public.mp_collections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_collections FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_collection_photos (
  collection_id uuid    NOT NULL REFERENCES public.mp_collections (id) ON DELETE CASCADE,
  photo_id      uuid    NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  position      integer NOT NULL CHECK (position BETWEEN 1 AND 200),
  PRIMARY KEY (collection_id, photo_id)
);
COMMENT ON TABLE public.mp_collection_photos IS
  'Photo Marketplace (20261226_8120): the photos of a collection in their order (1 = the cover).';
-- P28: mp_collection_photos · FK index (P35) · the collections of one photo.
CREATE INDEX mp_collection_photos_photo_idx ON public.mp_collection_photos (photo_id);
ALTER TABLE public.mp_collection_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_collection_photos FROM PUBLIC, anon, authenticated;

-- ── 3 · the photo list: + shape, colour, collection ─────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer);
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

-- ── 4 · similar photos ──────────────────────────────────────────────────────────────────────────────────────────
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

-- ── 5 · collections, as shoppers see them ───────────────────────────────────────────────────────────────────────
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

-- ── 6 · collections, admin ──────────────────────────────────────────────────────────────────────────────────────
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

-- photos on sale to choose from: by title, tag or photographer, newest first (works while the shop is still closed)
CREATE FUNCTION public.admin_mp_collection_pick(_q text DEFAULT NULL, _limit integer DEFAULT 30, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, title text, preview_key text, seller_name text, total bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _qq  text := nullif(left(btrim(coalesce(_q, '')), 80), '');
  _pat text;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _qq IS NOT NULL THEN
    _pat := '%' || replace(replace(replace(_qq, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN QUERY
    SELECT p.id, p.title, p.preview_key, pr.full_name, count(*) OVER ()
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
       AND (_pat IS NULL OR p.title ILIKE _pat OR array_to_string(p.tags, ' ') ILIKE _pat OR pr.full_name ILIKE _pat)
     ORDER BY p.reviewed_at DESC, p.id
     LIMIT least(greatest(coalesce(_limit, 30), 1), 60) OFFSET least(greatest(coalesce(_offset, 0), 0), 5000);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collection_pick(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collection_pick(text, integer, integer) TO authenticated;

CREATE FUNCTION public.admin_mp_collection_save(_id uuid, _name text, _blurb text, _photos uuid[], _shown boolean DEFAULT true)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid  uuid := auth.uid();
  _n    text := btrim(regexp_replace(coalesce(_name, ''), '\s+', ' ', 'g'));
  _b    text := nullif(btrim(coalesce(_blurb, '')), '');
  _cid  uuid := _id;
  _base text;
  _slug text;
  _k    integer := 1;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF char_length(_n) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'MP-COLL-001: the name is 2 to 60 letters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_b) > 200 THEN
    RAISE EXCEPTION 'MP-COLL-002: the short text is at most 200 letters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(cardinality(_photos), 0) NOT BETWEEN 1 AND 200
     OR (SELECT count(DISTINCT u) FROM unnest(_photos) u) <> cardinality(_photos) THEN
    RAISE EXCEPTION 'MP-COLL-003: choose 1 to 200 different photos' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mp_collections'));
  IF _id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mp_collections c WHERE c.id = _id) THEN
    RAISE EXCEPTION 'MP-COLL-004: this collection is gone' USING ERRCODE = 'no_data_found';
  END IF;
  -- a photo is on sale, or was in this collection already (it may be off sale for a while)
  IF EXISTS (SELECT 1 FROM unnest(_photos) u
              WHERE NOT EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.id = u AND p.status = 'live')
                AND NOT EXISTS (SELECT 1 FROM public.mp_collection_photos cp WHERE cp.collection_id = _id AND cp.photo_id = u)) THEN
    RAISE EXCEPTION 'MP-COLL-005: a chosen photo is not on sale any more' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF _cid IS NULL THEN
    -- the address is made once from the name and never changes, so shared links keep working
    _base := btrim(regexp_replace(lower(_n), '[^a-z0-9]+', '-', 'g'), '-');
    IF _base = '' THEN _base := 'collection'; END IF;
    _slug := _base;
    WHILE EXISTS (SELECT 1 FROM public.mp_collections c WHERE c.slug = _slug) LOOP
      _k := _k + 1; _slug := _base || '-' || _k;
    END LOOP;
    INSERT INTO public.mp_collections (slug, name, blurb, shown) VALUES (_slug, _n, _b, coalesce(_shown, true))
    RETURNING mp_collections.id INTO _cid;
  ELSE
    UPDATE public.mp_collections SET name = _n, blurb = _b, shown = coalesce(_shown, true), updated_at = now() WHERE id = _cid;
    DELETE FROM public.mp_collection_photos WHERE collection_id = _cid;
  END IF;
  INSERT INTO public.mp_collection_photos (collection_id, photo_id, position)
  SELECT _cid, u.id, u.n FROM unnest(_photos) WITH ORDINALITY AS u(id, n);
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'collection_save', NULL, jsonb_build_object('collection', _cid, 'name', _n, 'photos', cardinality(_photos),
          'shown', coalesce(_shown, true), 'new', _id IS NULL));
  RETURN _cid;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collection_save(uuid, text, text, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collection_save(uuid, text, text, uuid[], boolean) TO authenticated;

CREATE FUNCTION public.admin_mp_collection_delete(_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _n text;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM public.mp_collections WHERE id = _id RETURNING name INTO _n;
  IF _n IS NULL THEN
    RAISE EXCEPTION 'MP-COLL-004: this collection is gone' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'collection_delete', NULL, jsonb_build_object('collection', _id, 'name', _n));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collection_delete(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collection_delete(uuid) TO authenticated;

COMMIT;
