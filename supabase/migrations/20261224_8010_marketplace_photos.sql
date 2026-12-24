-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8010 · PHOTO MARKETPLACE — step 2: photos, upload queue, preview queue, admin review.
-- Lanes: staging, production.  Needs 20261224_8000.
--
-- How a photo travels (every step is a function below; no table is writable by members):
--   1. mp_photo_start()        approved seller fills title, prices (from the price list), rights + releases, and the
--                              file's type/size  → row 'uploading', private key market/orig/<seller>/<photo>.<ext>.
--                              The Pages Function /api/market/upload-start signs ONE PUT for that key, that size.
--   2. mp_photo_uploaded()     /api/market/upload-done checked the object in R2 (size + first bytes) → 'queued'.
--   3. mp_preview_claim()      the preview job (converter account only) takes the oldest queued photo → 'processing'
--                              with a one-time claim token; a stuck claim goes back to the queue after 15 min, and
--                              after 3 tries the photo is 'failed'.
--   4. mp_preview_done()       the job sends size, sha256, perceptual hash; the Pages Function has written the
--                              watermarked preview to market/preview/<photo>.webp → 'review'. Too small (long side
--                              under 2000 px) → 'failed'. The same file already on sale by someone else is marked
--                              (dup_of) for the admin.
--   5. admin_mp_photo_decide() admin approves → 'live', rejects (reason shown) or removes.
--   Seller: mp_my_photos(), mp_photo_update() (a rejected photo goes back to review), mp_photo_remove().
--   Sweep:  mp_sweep_list() / mp_sweep_done() — originals of abandoned (24 h) or failed uploads are deleted.
--
-- ⚠ The original's key is NEVER returned to a browser except to its own seller during upload, and the original
--   bucket has no public address. Every function checks auth.uid() / has_role(admin) / video_is_converter().
--
-- Rollback: supabase/rollback/20261224_8010_marketplace_photos_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261224_8010_marketplace_photos.sql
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
  IF to_regclass('public.mp_sellers') IS NULL OR to_regclass('public.mp_settings') IS NULL
     OR to_regclass('public.mp_audit') IS NULL THEN
    RAISE EXCEPTION 'MP-8010-PRE-001: 20261224_8000 (marketplace foundation) is not applied';
  END IF;
  IF to_regprocedure('public.video_is_converter()') IS NULL THEN
    RAISE EXCEPTION 'MP-8010-PRE-002: video_is_converter() missing (converter account)';
  END IF;
  IF to_regclass('public.mp_photos') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8010-PRE-003: already applied — roll back first';
  END IF;
END
$pre$;

-- 1 · photos ───────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_photos (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id          uuid        NOT NULL REFERENCES public.mp_sellers (user_id) ON DELETE CASCADE,
  status             text        NOT NULL DEFAULT 'uploading'
                     CHECK (status IN ('uploading', 'queued', 'processing', 'review', 'live', 'rejected', 'failed', 'removed')),
  title              text        NOT NULL CHECK (char_length(title) BETWEEN 2 AND 120),
  description        text        CHECK (description IS NULL OR char_length(description) <= 2000),
  tags               text[]      NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  price_std          integer     NOT NULL CHECK (price_std > 0),
  price_ext          integer     NOT NULL,
  model_release      boolean     NOT NULL DEFAULT false,
  property_release   boolean     NOT NULL DEFAULT false,
  rights_confirmed_at timestamptz NOT NULL,
  original_key       text        NOT NULL UNIQUE
                     CHECK (original_key ~ '^market/orig/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|tif)$'),
  original_mime      text        NOT NULL CHECK (original_mime IN ('image/jpeg', 'image/png', 'image/tiff')),
  original_bytes     bigint      NOT NULL CHECK (original_bytes > 0),
  original_etag      text        CHECK (original_etag IS NULL OR char_length(original_etag) <= 200),
  original_sha256    text        CHECK (original_sha256 IS NULL OR original_sha256 ~ '^[0-9a-f]{64}$'),
  original_deleted_at timestamptz,
  width              integer     CHECK (width IS NULL OR width > 0),
  height             integer     CHECK (height IS NULL OR height > 0),
  preview_key        text        CHECK (preview_key IS NULL OR preview_key ~ '^market/preview/[0-9a-f-]{36}\.webp$'),
  preview_w          integer     CHECK (preview_w IS NULL OR preview_w BETWEEN 1 AND 1200),
  preview_h          integer     CHECK (preview_h IS NULL OR preview_h BETWEEN 1 AND 1200),
  phash              text        CHECK (phash IS NULL OR phash ~ '^[0-9a-f]{16}$'),
  dup_of             uuid,
  claim_token        uuid,
  claimed_at         timestamptz,
  attempts           integer     NOT NULL DEFAULT 0,
  fail_code          text        CHECK (fail_code IS NULL OR fail_code ~ '^[a-z_]{2,30}$'),
  review_note        text        CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  reviewed_at        timestamptz,
  reviewed_by        uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  uploaded_at        timestamptz,
  ready_at           timestamptz,
  removed_at         timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (price_ext > price_std),
  CHECK (status <> 'live' OR (preview_key IS NOT NULL AND phash IS NOT NULL AND original_sha256 IS NOT NULL))
);
COMMENT ON TABLE public.mp_photos IS
  'Photo Marketplace (20261224_8010): one row per photo for sale. No direct member access; read and written only through mp_* / admin_mp_* functions. original_key is private.';
-- P28: mp_photos · ~0 rows at launch, ≤ 50 per seller · a seller's own list, limit counts.
CREATE INDEX mp_photos_seller_idx ON public.mp_photos (seller_id, created_at DESC);
-- P28: mp_photos · partial, only queued/processing rows (a handful) · the preview job's claim every 10 min.
CREATE INDEX mp_photos_queue_idx  ON public.mp_photos (status, uploaded_at) WHERE status IN ('queued', 'processing');
-- P28: mp_photos · admin review list and (step 3) the storefront, by status, newest first.
CREATE INDEX mp_photos_status_idx ON public.mp_photos (status, ready_at DESC);
-- P28: mp_photos · exact-copy check on every finished preview (same file listed twice = theft flag).
CREATE INDEX mp_photos_sha_idx    ON public.mp_photos (original_sha256) WHERE original_sha256 IS NOT NULL;
-- P28: mp_photos · perceptual-hash lookups for theft detection (step 8).
CREATE INDEX mp_photos_phash_idx  ON public.mp_photos (phash) WHERE phash IS NOT NULL;

ALTER TABLE public.mp_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photos FROM PUBLIC, anon, authenticated;

-- shared checks for a seller's own call ────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_require_seller()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.is_suspended) THEN
    RAISE EXCEPTION 'MP-PHOTO-002: this account is suspended' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.feature_allowed('marketplace', _uid) THEN
    RAISE EXCEPTION 'MP-PHOTO-003: the marketplace is not open' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _uid AND s.status = 'approved') THEN
    RAISE EXCEPTION 'MP-PHOTO-004: only approved photographers can do this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN _uid;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_require_seller() FROM PUBLIC, anon, authenticated;

-- details check, shared by start and update (raises on the first bad field) ─────────────────────────────────────────
CREATE FUNCTION public.mp_check_details(_title text, _description text, _tags text[], _price_std integer, _price_ext integer)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _steps integer[];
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
  SELECT price_steps INTO _steps FROM public.mp_settings WHERE id;
  IF _price_std IS NULL OR NOT (_price_std = ANY (_steps)) OR _price_ext IS NULL OR NOT (_price_ext = ANY (_steps)) THEN
    RAISE EXCEPTION 'MP-PHOTO-013: choose both prices from the price list' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _price_ext <= _price_std THEN
    RAISE EXCEPTION 'MP-PHOTO-014: the Extended price must be higher than the Standard price' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_check_details(text, text, text[], integer, integer) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_clean_tags(_tags text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT coalesce(array_agg(DISTINCT lower(btrim(t))) FILTER (WHERE btrim(t) <> ''), '{}')
    FROM unnest(coalesce(_tags, '{}')) t
$fn$;
REVOKE ALL ON FUNCTION public.mp_clean_tags(text[]) FROM PUBLIC, anon, authenticated;

-- 2 · seller: start an upload ──────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_photo_start(
  _title text, _description text, _tags text[], _price_std integer, _price_ext integer,
  _model_release boolean, _property_release boolean, _rights_confirmed boolean, _mime text, _bytes bigint)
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
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext);

  PERFORM 1 FROM public.mp_sellers WHERE user_id = _uid FOR UPDATE;   -- one start at a time per seller
  IF (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = _uid AND p.status NOT IN ('failed', 'removed'))
     >= _set.max_photos_per_seller THEN
    RAISE EXCEPTION 'MP-PHOTO-023: you have reached the limit of % photos', _set.max_photos_per_seller USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = _uid AND p.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'MP-PHOTO-024: 20 uploads a day at most — please try again tomorrow' USING ERRCODE = 'check_violation';
  END IF;

  _key := 'market/orig/' || _uid::text || '/' || _id::text || '.' || _ext;
  INSERT INTO public.mp_photos (id, seller_id, title, description, tags, price_std, price_ext, model_release,
                                property_release, rights_confirmed_at, original_key, original_mime, original_bytes)
  VALUES (_id, _uid, btrim(_title), nullif(btrim(coalesce(_description, '')), ''), _tags_c, _price_std, _price_ext,
          coalesce(_model_release, false), coalesce(_property_release, false), now(), _key, _mime, _bytes);
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_start', _uid, jsonb_build_object('photo', _id, 'bytes', _bytes, 'mime', _mime));
  RETURN QUERY SELECT _id, _key;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint) TO authenticated;

-- 3 · seller: what the Pages Function needs to check the upload (own photo, still uploading) ──────────────────────
CREATE FUNCTION public.mp_photo_upload_info(_id uuid)
RETURNS TABLE (original_key text, original_mime text, original_bytes bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller();
BEGIN
  RETURN QUERY SELECT p.original_key, p.original_mime, p.original_bytes
                 FROM public.mp_photos p WHERE p.id = _id AND p.seller_id = _uid AND p.status = 'uploading';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-030: no upload waiting for this photo' USING ERRCODE = 'no_data_found';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_upload_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_upload_info(uuid) TO authenticated;

CREATE FUNCTION public.mp_photo_uploaded(_id uuid, _etag text, _ok boolean, _fail_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _new text;
BEGIN
  IF _ok IS NOT TRUE AND coalesce(_fail_code, '') NOT IN ('size_mismatch', 'not_an_image', 'missing') THEN
    RAISE EXCEPTION 'MP-PHOTO-031: unknown failure' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _new := CASE WHEN _ok THEN 'queued' ELSE 'failed' END;
  UPDATE public.mp_photos
     SET status = _new, original_etag = left(_etag, 200), uploaded_at = now(),
         fail_code = CASE WHEN _ok THEN NULL ELSE _fail_code END, updated_at = now()
   WHERE id = _id AND seller_id = _uid AND status = 'uploading';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-030: no upload waiting for this photo' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_uploaded(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_uploaded(uuid, text, boolean, text) TO authenticated;

-- 4 · preview job (converter account only) ─────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_require_converter()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.video_is_converter() THEN
    RAISE EXCEPTION 'MP-JOB-001: preview worker only' USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_require_converter() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_preview_claim()
RETURNS TABLE (photo_id uuid, original_key text, original_mime text, original_bytes bigint, original_etag text, claim_token uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _p public.mp_photos;
BEGIN
  PERFORM public.mp_require_converter();
  -- stuck claims: back to the queue, or failed after 3 tries
  UPDATE public.mp_photos
     SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
         fail_code = CASE WHEN attempts >= 3 THEN 'timeout' ELSE fail_code END,
         claim_token = NULL, claimed_at = NULL, updated_at = now()
   WHERE status = 'processing' AND claimed_at < now() - interval '15 minutes';

  SELECT * INTO _p FROM public.mp_photos
   WHERE status = 'queued' ORDER BY uploaded_at, id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.mp_photos
     SET status = 'processing', claim_token = gen_random_uuid(), claimed_at = now(), attempts = attempts + 1, updated_at = now()
   WHERE id = _p.id
  RETURNING * INTO _p;
  RETURN QUERY SELECT _p.id, _p.original_key, _p.original_mime, _p.original_bytes, _p.original_etag, _p.claim_token;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_claim() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_claim() TO authenticated;

-- the Pages Function asks this BEFORE it writes a preview byte: a live claim, this token, this photo
CREATE FUNCTION public.mp_preview_check(_id uuid, _token uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_converter();
  RETURN EXISTS (SELECT 1 FROM public.mp_photos
                  WHERE id = _id AND status = 'processing' AND claim_token = _token
                    AND claimed_at > now() - interval '15 minutes');
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_check(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_check(uuid, uuid) TO authenticated;

CREATE FUNCTION public.mp_preview_done(_id uuid, _token uuid, _width integer, _height integer, _sha256 text,
                                       _phash text, _preview_w integer, _preview_h integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _p public.mp_photos; _dup uuid; _new text;
BEGIN
  PERFORM public.mp_require_converter();
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id AND status = 'processing' AND claim_token = _token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-JOB-002: claim not found or expired' USING ERRCODE = 'no_data_found';
  END IF;
  IF _width IS NULL OR _height IS NULL OR _width < 1 OR _height < 1 OR _width > 30000 OR _height > 30000
     OR _sha256 !~ '^[0-9a-f]{64}$' OR _phash !~ '^[0-9a-f]{16}$'
     OR _preview_w NOT BETWEEN 1 AND 1200 OR _preview_h NOT BETWEEN 1 AND 1200
     OR greatest(_preview_w, _preview_h) <> least(1200, greatest(_width, _height)) THEN
    RAISE EXCEPTION 'MP-JOB-003: result values out of range' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  _new := CASE WHEN greatest(_width, _height) < 2000 THEN 'failed' ELSE 'review' END;
  SELECT q.id INTO _dup FROM public.mp_photos q
   WHERE q.original_sha256 = _sha256 AND q.id <> _id AND q.status NOT IN ('failed', 'removed')
   ORDER BY q.created_at LIMIT 1;

  UPDATE public.mp_photos
     SET status = _new, width = _width, height = _height, original_sha256 = _sha256, phash = _phash,
         preview_key = 'market/preview/' || _id::text || '.webp', preview_w = _preview_w, preview_h = _preview_h,
         dup_of = _dup, fail_code = CASE WHEN _new = 'failed' THEN 'too_small' END,
         claim_token = NULL, ready_at = now(), updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (auth.uid(), 'photo_ready', _p.seller_id,
          jsonb_build_object('photo', _id, 'status', _new, 'width', _width, 'height', _height, 'dup_of', _dup));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_done(uuid, uuid, integer, integer, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_done(uuid, uuid, integer, integer, text, text, integer, integer) TO authenticated;

CREATE FUNCTION public.mp_preview_fail(_id uuid, _token uuid, _code text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _p public.mp_photos; _new text;
BEGIN
  PERFORM public.mp_require_converter();
  IF _code NOT IN ('retry', 'not_an_image', 'unsupported', 'too_many_pixels', 'download_failed') THEN
    RAISE EXCEPTION 'MP-JOB-004: unknown failure code' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id AND status = 'processing' AND claim_token = _token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-JOB-002: claim not found or expired' USING ERRCODE = 'no_data_found';
  END IF;
  _new := CASE WHEN _code = 'retry' AND _p.attempts < 3 THEN 'queued' ELSE 'failed' END;
  UPDATE public.mp_photos
     SET status = _new, fail_code = CASE WHEN _new = 'failed' THEN (CASE WHEN _code = 'retry' THEN 'timeout' ELSE _code END) END,
         claim_token = NULL, claimed_at = NULL, updated_at = now()
   WHERE id = _id;
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_fail(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_fail(uuid, uuid, text) TO authenticated;

-- 5 · sweep: originals of abandoned / failed uploads (converter account only) ──────────────────────────────────────
CREATE FUNCTION public.mp_sweep_list(_limit integer DEFAULT 50)
RETURNS TABLE (photo_id uuid, original_key text, preview_key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_converter();
  RETURN QUERY
    SELECT p.id, p.original_key, p.preview_key FROM public.mp_photos p
     WHERE p.original_deleted_at IS NULL
       AND ((p.status = 'uploading' AND p.created_at < now() - interval '24 hours')
         OR (p.status = 'failed' AND p.updated_at < now() - interval '1 hour'))
     ORDER BY p.created_at
     LIMIT least(greatest(coalesce(_limit, 50), 1), 200);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_sweep_list(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_sweep_list(integer) TO authenticated;

CREATE FUNCTION public.mp_sweep_done(_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _n integer;
BEGIN
  PERFORM public.mp_require_converter();
  UPDATE public.mp_photos
     SET status = 'failed', fail_code = CASE WHEN status = 'uploading' THEN 'abandoned' ELSE fail_code END,
         original_deleted_at = now(), preview_key = NULL, updated_at = now()
   WHERE id = ANY (coalesce(_ids, '{}')) AND original_deleted_at IS NULL
     AND ((status = 'uploading' AND created_at < now() - interval '24 hours')
       OR (status = 'failed' AND updated_at < now() - interval '1 hour'));
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_sweep_done(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_sweep_done(uuid[]) TO authenticated;

-- the scheduled job's gate (as anon, yes/no only — no ids, no counts): anything to preview or sweep?
CREATE FUNCTION public.mp_preview_pending()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.mp_photos p
                  WHERE p.status = 'queued'
                     OR (p.status = 'processing' AND p.claimed_at < now() - interval '15 minutes')
                     OR (p.original_deleted_at IS NULL
                         AND ((p.status = 'uploading' AND p.created_at < now() - interval '24 hours')
                           OR (p.status = 'failed' AND p.updated_at < now() - interval '1 hour'))))
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_preview_pending() TO anon, authenticated;

-- 6 · seller: list, edit, remove ───────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_my_photos()
RETURNS TABLE (id uuid, status text, title text, description text, tags text[], price_std integer, price_ext integer,
               model_release boolean, property_release boolean, preview_key text, preview_w integer, preview_h integer,
               width integer, height integer, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz)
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
           p.ready_at, p.reviewed_at
      FROM public.mp_photos p
     WHERE p.seller_id = _uid AND p.status <> 'removed'
     ORDER BY p.created_at DESC
     LIMIT 1000;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;

CREATE FUNCTION public.mp_photo_update(_id uuid, _title text, _description text, _tags text[], _price_std integer,
                                       _price_ext integer, _model_release boolean, _property_release boolean)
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
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext);
  _new := CASE WHEN _cur = 'rejected' THEN 'review' ELSE _cur END;
  UPDATE public.mp_photos
     SET title = btrim(_title), description = nullif(btrim(coalesce(_description, '')), ''), tags = _tags_c,
         price_std = _price_std, price_ext = _price_ext, model_release = coalesce(_model_release, false),
         property_release = coalesce(_property_release, false), status = _new, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _cur = 'rejected' THEN 'photo_resubmit' ELSE 'photo_edit' END, _uid,
          jsonb_build_object('photo', _id, 'price_std', _price_std, 'price_ext', _price_ext));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean) TO authenticated;

CREATE FUNCTION public.mp_photo_remove(_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _cur text;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT status INTO _cur FROM public.mp_photos WHERE id = _id AND seller_id = _uid FOR UPDATE;
  IF _cur IS NULL OR _cur = 'removed' THEN
    RAISE EXCEPTION 'MP-PHOTO-040: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _cur = 'processing' THEN
    RAISE EXCEPTION 'MP-PHOTO-042: wait a minute — the preview is being made' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET status = 'removed', removed_at = now(), updated_at = now() WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_withdraw', _uid, jsonb_build_object('photo', _id, 'from', _cur));
  RETURN 'removed';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_remove(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_remove(uuid) TO authenticated;

-- 7 · admin: review queue + decision ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review')
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, status text, title text, description text,
               tags text[], price_std integer, price_ext integer, model_release boolean, property_release boolean,
               preview_key text, preview_w integer, preview_h integer, width integer, height integer,
               original_bytes bigint, dup_of uuid, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz)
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
           p.height, p.original_bytes, p.dup_of, p.fail_code, p.review_note, p.created_at, p.ready_at, p.reviewed_at
      FROM public.mp_photos p
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE _status IS NULL OR p.status = _status
     ORDER BY coalesce(p.ready_at, p.created_at) DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text) TO authenticated;

CREATE FUNCTION public.admin_mp_photo_decide(_id uuid, _decision text, _note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _p public.mp_photos;
  _new text;
  _n text := nullif(btrim(coalesce(_note, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _n IS NOT NULL AND char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-ADMIN-003: note: 500 characters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-ADMIN-010: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  _new := CASE
    WHEN _decision = 'approve' AND _p.status = 'review'                         THEN 'live'
    WHEN _decision = 'reject'  AND _p.status IN ('review', 'live')              THEN 'rejected'
    WHEN _decision = 'remove'  AND _p.status IN ('review', 'live', 'rejected')  THEN 'removed'
  END;
  IF _new IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-011: cannot % a photo that is %', coalesce(_decision, '?'), _p.status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _decision IN ('reject', 'remove') AND _n IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-007: write the reason (the member sees it)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new = 'live' AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _p.seller_id AND s.status = 'approved') THEN
    RAISE EXCEPTION 'MP-ADMIN-012: the photographer is not an approved seller now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos
     SET status = _new, review_note = _n, reviewed_at = now(), reviewed_by = _uid,
         removed_at = CASE WHEN _new = 'removed' THEN now() ELSE removed_at END, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_' || _decision, _p.seller_id, jsonb_build_object('photo', _id, 'from', _p.status, 'note', _n));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_decide(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_decide(uuid, text, text) TO authenticated;

DO $post$
BEGIN
  IF has_table_privilege('authenticated', 'public.mp_photos', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_photos', 'INSERT')
     OR has_table_privilege('authenticated', 'public.mp_photos', 'UPDATE')
     OR has_table_privilege('anon', 'public.mp_photos', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8010-POST-001: mp_photos is reachable directly';
  END IF;
  IF has_function_privilege('anon', 'public.mp_preview_claim()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_require_seller()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8010-POST-002: a function is callable beyond the plan';
  END IF;
  RAISE NOTICE 'MP-8010: marketplace photos applied (upload, preview queue, review)';
END
$post$;

COMMIT;
