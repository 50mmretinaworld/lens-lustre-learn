-- ROLLBACK of 20261226_8110_marketplace_file_plan.sql: the four functions as they were (8010 / 8070 / 8080), plan column gone.
-- Deploy the code before it first, or downloads go back to the 256 KB location check and carry no licence number.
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

DROP FUNCTION IF EXISTS public.mp_preview_plan(uuid, uuid, jsonb);
CREATE OR REPLACE FUNCTION public.mp_preview_done(_id uuid, _token uuid, _width integer, _height integer, _sha256 text,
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

CREATE OR REPLACE FUNCTION public.mp_preview_fail(_id uuid, _token uuid, _code text)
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

DROP FUNCTION public.mp_download_claim(uuid, text, text);
CREATE FUNCTION public.mp_download_claim(_order uuid, _ip_hash text DEFAULT NULL, _ua text DEFAULT NULL)
RETURNS TABLE (seller_id uuid, photo_id uuid, mime text, licence_no text, title text, licence text,
               downloads integer, download_limit integer, original_etag text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _o public.mp_orders;
  _ph public.mp_photos;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-DL-001: sign in to download' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order AND o.buyer_id = _uid FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-DL-005: purchase not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status = 'refunded' THEN
    RAISE EXCEPTION 'MP-DL-002: this licence was refunded and can no longer be downloaded' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _o.status NOT IN ('paid', 'released') THEN
    RAISE EXCEPTION 'MP-DL-006: this order is not paid' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _o.downloads >= 5 THEN
    RAISE EXCEPTION 'MP-DL-003: all 5 downloads of this licence are used — contact support' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _ph FROM public.mp_photos WHERE id = _o.photo_id;
  IF _ph.id IS NULL OR _ph.original_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MP-DL-004: the file is no longer available — contact support' USING ERRCODE = 'no_data_found';
  END IF;
  IF _ph.status = 'removed' AND _ph.removed_by_admin THEN           -- an admin takedown (8080); a seller's own withdrawal is not
    RAISE EXCEPTION 'MP-DL-010: this photo was taken down — contact support' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _ph.original_etag IS NULL THEN                                 -- nothing to compare the stored file with (8080)
    RAISE EXCEPTION 'MP-DL-008: this file cannot be checked — contact support' USING ERRCODE = 'no_data_found';
  END IF;
  IF (SELECT count(*) FROM public.mp_downloads d WHERE d.order_id = _order AND d.at > now() - interval '1 minute') >= 1 THEN
    RAISE EXCEPTION 'MP-DL-007: a download just started — please wait a minute' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.mp_orders o SET downloads = o.downloads + 1 WHERE o.id = _order;
  INSERT INTO public.mp_downloads (order_id, ip_hash, ua)
  VALUES (_order, CASE WHEN _ip_hash ~ '^[0-9a-f]{16,64}$' THEN _ip_hash END, left(nullif(btrim(coalesce(_ua, '')), ''), 300));
  RETURN QUERY SELECT _ph.seller_id, _ph.id, _ph.original_mime, _o.licence_no, _o.title, _o.licence, _o.downloads + 1, 5,
                      _ph.original_etag;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_download_claim(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_download_claim(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mp_scan_claim(_limit integer DEFAULT 50)
RETURNS TABLE (kind text, item_id uuid, idx smallint, url text, phash text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
#variable_conflict use_column
DECLARE _since timestamptz;
BEGIN
  PERFORM public.mp_require_converter();
  IF _limit IS NULL OR _limit < 1 OR _limit > 200 THEN
    RAISE EXCEPTION 'MP-SCAN-001: limit 1 to 200' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT min(p.created_at) - interval '30 days' INTO _since FROM public.mp_photos p;
  IF _since IS NULL THEN RETURN; END IF;           -- nothing on sale yet: nothing to protect
  RETURN QUERY
  WITH src AS (
    SELECT 'post'::text AS k, x.id AS i, (u.n - 1)::smallint AS j,
           coalesce(x.thumbnail_urls[u.n::integer], u.url) AS url, NULL::text AS h, x.created_at AS at
      FROM public.posts x CROSS JOIN LATERAL unnest(x.image_urls) WITH ORDINALITY AS u(url, n)
     WHERE x.created_at >= _since AND u.n <= 50
    UNION ALL
    SELECT 'post', x.id, 0::smallint, coalesce(x.thumbnail_url, x.image_url), NULL, x.created_at
      FROM public.posts x
     WHERE x.created_at >= _since AND coalesce(cardinality(x.image_urls), 0) = 0 AND x.image_url IS NOT NULL
    UNION ALL
    SELECT 'story', x.id, 0::smallint, x.image_url, NULL, x.created_at
      FROM public.stories x WHERE x.created_at >= _since
    UNION ALL
    SELECT 'entry', x.id, (u.n - 1)::smallint, coalesce(x.photo_thumbnails[u.n::integer], u.url),
           CASE WHEN jsonb_typeof(x.photo_meta) = 'array'
                THEN x.photo_meta -> (u.n - 1)::integer -> 'image_hash' ->> 'phash' END,
           x.created_at
      FROM public.competition_entries x CROSS JOIN LATERAL unnest(x.photos) WITH ORDINALITY AS u(url, n)
     WHERE x.created_at >= _since AND u.n <= 50
    UNION ALL
    SELECT 'gallery', x.id, 0::smallint, coalesce(x.thumbnail_url, x.image_url), NULL, x.created_at
      FROM public.portfolio_images x WHERE x.created_at >= _since
  )
  SELECT s.k, s.i, s.j, s.url, CASE WHEN s.h ~ '^[0-9a-f]{16}$' THEN s.h END
    FROM src s
   WHERE s.url IS NOT NULL AND s.url ~ '^https://'
     AND NOT EXISTS (SELECT 1 FROM public.mp_scans m WHERE m.kind = s.k AND m.item_id = s.i AND m.idx = s.j)
   ORDER BY s.at DESC
   LIMIT _limit;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_scan_claim(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_scan_claim(integer) TO authenticated;

ALTER TABLE public.mp_photos DROP COLUMN IF EXISTS file_plan;

COMMIT;
