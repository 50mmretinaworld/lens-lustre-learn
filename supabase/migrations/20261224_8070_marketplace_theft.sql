-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8070 · PHOTO MARKETPLACE — step 8: theft detection, reports / takedown, licence check.
-- Lanes: staging, production.  Needs 20261224_8010 (mp_photos, mp_require_converter) and 20261224_8040 (mp_orders).
--
-- 1. THEFT SCAN. Every photo members put on 50mm (posts, stories, competition entries, the gallery) gets the SAME
--    perceptual hash as marketplace photos (8×8 DCT, src/lib/imageHash.ts = tools/market-preview/preview.mjs):
--      mp_scan_claim(limit)   converter account only — the next photos not yet hashed (newest first, from 30 days
--                             before the first marketplace photo; older uploads cannot be copies of it). Competition
--                             entries already carry the hash from the browser, so they need no download.
--      mp_scan_done(items)    converter only — stores each hash and FLAGS every photo on sale (in review or live)
--                             within mp_theft_max_distance() bits, unless the uploader is that photo's own seller.
--    A marketplace photo that gets its hash (review) or goes live is checked against everything already hashed
--    (trigger). A flag notes when the uploader holds a paid licence for that photo (may be fair use of it).
--      admin_mp_theft_flags(status) / admin_mp_theft_decide(id, dismissed|confirmed, note)   ADMIN only.
-- 2. REPORTS / TAKEDOWN (IT Rules 2021 grievance route): mp_report_submit() signed-in members, at most 5 a day;
--    mp_my_reports(); admin_mp_reports(status) / admin_mp_report_decide(id, status, note).
-- 3. LICENCE CHECK: mp_licence_check(licence_no, photo) — anyone holding both can see whether a licence is real
--    (type, year, valid / refunded). Never the buyer's identity; the photo id is a UUID, so licences cannot be listed.
--
-- No member can read or write the tables directly. Every admin decision lands in mp_audit.
-- Rollback: supabase/rollback/20261224_8070_marketplace_theft_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261224_8070_marketplace_theft.sql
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
  IF to_regclass('public.mp_orders') IS NULL OR to_regclass('public.mp_photos') IS NULL THEN
    RAISE EXCEPTION 'MP-8070-PRE-001: needs 20261224_8010 and 20261224_8040';
  END IF;
  IF to_regprocedure('public.mp_require_converter()') IS NULL THEN
    RAISE EXCEPTION 'MP-8070-PRE-002: mp_require_converter() missing';
  END IF;
  IF to_regclass('public.posts') IS NULL OR to_regclass('public.stories') IS NULL
     OR to_regclass('public.competition_entries') IS NULL OR to_regclass('public.portfolio_images') IS NULL THEN
    RAISE EXCEPTION 'MP-8070-PRE-003: a photo source table is missing';
  END IF;
END
$pre$;

-- ── tables ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_scans (
  kind        text        NOT NULL CHECK (kind IN ('post', 'story', 'entry', 'gallery')),
  item_id     uuid        NOT NULL,
  idx         smallint    NOT NULL CHECK (idx BETWEEN 0 AND 49),
  uploader    uuid,
  phash       text        CHECK (phash IS NULL OR phash ~ '^[0-9a-f]{16}$'),
  fail_code   text        CHECK (fail_code IS NULL OR fail_code ~ '^[a-z_]{2,30}$'),
  scanned_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, item_id, idx),
  CHECK ((phash IS NULL) <> (fail_code IS NULL))
);
COMMENT ON TABLE public.mp_scans IS
  'Photo Marketplace (20261224_8070): perceptual hash of every member photo the theft scan has seen (one row per '
  'image). Written only by mp_scan_done (converter account).';
ALTER TABLE public.mp_scans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_scans FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_theft_flags (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id    uuid        NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  kind        text        NOT NULL CHECK (kind IN ('post', 'story', 'entry', 'gallery')),
  item_id     uuid        NOT NULL,
  idx         smallint    NOT NULL,
  uploader    uuid,
  distance    smallint    NOT NULL CHECK (distance BETWEEN 0 AND 64),
  licensed    boolean     NOT NULL DEFAULT false,
  status      text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'confirmed')),
  note        text        CHECK (note IS NULL OR char_length(note) <= 500),
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (photo_id, kind, item_id, idx),
  CHECK ((status = 'open') = (decided_at IS NULL))
);
COMMENT ON TABLE public.mp_theft_flags IS
  'Photo Marketplace (20261224_8070): a member photo that looks like a photo on sale. Admin decides '
  '(admin_mp_theft_decide); the matching content is handled with the normal moderation tools.';
-- P28: mp_theft_flags · the admin list (open first, newest first). photo_id FK is covered by the UNIQUE index.
CREATE INDEX mp_theft_flags_status_idx ON public.mp_theft_flags (status, created_at DESC);
ALTER TABLE public.mp_theft_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_theft_flags FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_reports (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter      uuid        NOT NULL,
  kind          text        NOT NULL CHECK (kind IN ('stolen_elsewhere', 'not_the_owner', 'licence_misuse', 'other')),
  photo_id      uuid        REFERENCES public.mp_photos (id) ON DELETE SET NULL,
  licence_no    text        CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}$'),
  where_url     text        CHECK (where_url IS NULL OR (where_url ~ '^https?://[^\s]+$' AND char_length(where_url) <= 500)),
  details       text        NOT NULL CHECK (char_length(details) BETWEEN 20 AND 3000),
  contact_email text        CHECK (contact_email IS NULL OR (contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND char_length(contact_email) <= 200)),
  status        text        NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_review', 'actioned', 'rejected')),
  admin_note    text        CHECK (admin_note IS NULL OR char_length(admin_note) <= 1000),
  decided_by    uuid,
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mp_reports IS
  'Photo Marketplace (20261224_8070): copyright / takedown reports (IT Rules 2021 grievance route). Written only by '
  'mp_report_submit and admin_mp_report_decide.';
-- P28: mp_reports · FK photo_id (reports about one photo).
CREATE INDEX mp_reports_photo_idx ON public.mp_reports (photo_id) WHERE photo_id IS NOT NULL;
-- P28: mp_reports · the admin list (status, newest first).
CREATE INDEX mp_reports_status_idx ON public.mp_reports (status, created_at DESC);
-- P28: mp_reports · a member's own reports + the 5-a-day limit.
CREATE INDEX mp_reports_reporter_idx ON public.mp_reports (reporter, created_at DESC);
ALTER TABLE public.mp_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_reports FROM PUBLIC, anon, authenticated;

-- ── the hash rule ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_phash_distance(_a text, _b text)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $fn$
  SELECT bit_count(('x' || _a)::bit(64) # ('x' || _b)::bit(64))::integer
$fn$;
REVOKE ALL ON FUNCTION public.mp_phash_distance(text, text) FROM PUBLIC, anon, authenticated;

-- 10 of 64 bits: a resized, recompressed, lightly cropped or watermarked copy stays within it; different photos
-- are usually 25+ apart.
CREATE FUNCTION public.mp_theft_max_distance()
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$ SELECT 10 $fn$;
REVOKE ALL ON FUNCTION public.mp_theft_max_distance() FROM PUBLIC, anon, authenticated;

-- Flags one hashed member photo against every marketplace photo in review or live. Returns how many flags it made.
CREATE FUNCTION public.mp_theft_match(_kind text, _item uuid, _idx smallint, _uploader uuid, _phash text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _n integer;
BEGIN
  INSERT INTO public.mp_theft_flags (photo_id, kind, item_id, idx, uploader, distance, licensed)
  SELECT p.id, _kind, _item, _idx, _uploader, public.mp_phash_distance(p.phash, _phash),
         EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.photo_id = p.id AND o.buyer_id = _uploader
                    AND o.status IN ('paid', 'released'))
    FROM public.mp_photos p
   WHERE p.status IN ('review', 'live') AND p.phash IS NOT NULL
     AND p.seller_id IS DISTINCT FROM _uploader
     AND public.mp_phash_distance(p.phash, _phash) <= public.mp_theft_max_distance()
  ON CONFLICT (photo_id, kind, item_id, idx) DO NOTHING;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_theft_match(text, uuid, smallint, uuid, text) FROM PUBLIC, anon, authenticated;

-- A marketplace photo that gets its hash or goes live: compare with every member photo already hashed.
CREATE FUNCTION public.tg_mp_photos_theft()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NEW.phash IS NOT NULL AND NEW.status IN ('review', 'live')
     AND (OLD.phash IS DISTINCT FROM NEW.phash OR OLD.status IS DISTINCT FROM NEW.status) THEN
    INSERT INTO public.mp_theft_flags (photo_id, kind, item_id, idx, uploader, distance, licensed)
    SELECT NEW.id, s.kind, s.item_id, s.idx, s.uploader, public.mp_phash_distance(NEW.phash, s.phash),
           EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.photo_id = NEW.id AND o.buyer_id = s.uploader
                      AND o.status IN ('paid', 'released'))
      FROM public.mp_scans s
     WHERE s.phash IS NOT NULL AND s.uploader IS DISTINCT FROM NEW.seller_id
       AND public.mp_phash_distance(NEW.phash, s.phash) <= public.mp_theft_max_distance()
    ON CONFLICT (photo_id, kind, item_id, idx) DO NOTHING;
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_photos_theft() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_photos_theft AFTER UPDATE OF phash, status ON public.mp_photos
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_photos_theft();

-- ── 1 · the scan (converter account) ──────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_scan_claim(_limit integer DEFAULT 50)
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

-- _items: [{ "kind", "item_id", "idx", "phash" } | { "kind", "item_id", "idx", "fail": "download_failed" | … }]
CREATE FUNCTION public.mp_scan_done(_items jsonb)
RETURNS TABLE (stored integer, flagged integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _it jsonb; _k text; _i uuid; _j smallint; _h text; _f text; _up uuid;
  _stored integer := 0; _flagged integer := 0; _new integer;
BEGIN
  PERFORM public.mp_require_converter();
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) > 200 THEN
    RAISE EXCEPTION 'MP-SCAN-002: items must be a list of at most 200' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR _it IN SELECT value FROM jsonb_array_elements(_items) LOOP
    _k := _it ->> 'kind';
    _h := nullif(_it ->> 'phash', '');
    _f := nullif(_it ->> 'fail', '');
    IF _k IS NULL OR _k NOT IN ('post', 'story', 'entry', 'gallery')
       OR coalesce(_it ->> 'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR coalesce(_it ->> 'idx', '') !~ '^[0-9]{1,2}$' OR (_it ->> 'idx')::integer > 49
       OR ((_h IS NULL) = (_f IS NULL))
       OR (_h IS NOT NULL AND _h !~ '^[0-9a-f]{16}$') OR (_f IS NOT NULL AND _f !~ '^[a-z_]{2,30}$') THEN
      RAISE EXCEPTION 'MP-SCAN-003: bad item %', left(_it::text, 200) USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _i := (_it ->> 'item_id')::uuid;
    _j := (_it ->> 'idx')::smallint;
    -- the uploader comes from the source row, never from the job
    _up := CASE _k
      WHEN 'post'    THEN (SELECT x.user_id FROM public.posts x WHERE x.id = _i)
      WHEN 'story'   THEN (SELECT x.user_id FROM public.stories x WHERE x.id = _i)
      WHEN 'entry'   THEN (SELECT x.user_id FROM public.competition_entries x WHERE x.id = _i)
      ELSE (SELECT x.uploaded_by FROM public.portfolio_images x WHERE x.id = _i) END;
    IF _up IS NULL THEN CONTINUE; END IF;            -- the photo was deleted meanwhile
    INSERT INTO public.mp_scans (kind, item_id, idx, uploader, phash, fail_code)
    VALUES (_k, _i, _j, _up, _h, _f)
    ON CONFLICT (kind, item_id, idx) DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;
    _stored := _stored + 1;
    IF _h IS NOT NULL THEN
      _new := public.mp_theft_match(_k, _i, _j, _up, _h);
      _flagged := _flagged + _new;
    END IF;
  END LOOP;
  RETURN QUERY SELECT _stored, _flagged;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_scan_done(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_scan_done(jsonb) TO authenticated;

-- ── admin: flags ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_theft_flags(_status text DEFAULT 'open')
RETURNS TABLE (id uuid, created_at timestamptz, status text, distance smallint, licensed boolean, note text,
               decided_at timestamptz, photo_id uuid, photo_title text, preview_key text, photo_status text,
               seller_id uuid, seller_name text, kind text, item_id uuid, idx smallint, uploader uuid,
               uploader_name text, found_url text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
#variable_conflict use_column
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('open', 'dismissed', 'confirmed') THEN
    RAISE EXCEPTION 'MP-THEFT-001: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
  SELECT f.id, f.created_at, f.status, f.distance, f.licensed, f.note, f.decided_at,
         p.id, p.title, p.preview_key, p.status, p.seller_id, ps.full_name, f.kind, f.item_id, f.idx, f.uploader,
         pu.full_name,
         CASE f.kind
           WHEN 'post' THEN (SELECT coalesce(x.thumbnail_urls[f.idx + 1], x.image_urls[f.idx + 1], x.thumbnail_url, x.image_url)
                               FROM public.posts x WHERE x.id = f.item_id)
           WHEN 'story' THEN (SELECT x.image_url FROM public.stories x WHERE x.id = f.item_id)
           WHEN 'entry' THEN (SELECT coalesce(x.photo_thumbnails[f.idx + 1], x.photos[f.idx + 1])
                                FROM public.competition_entries x WHERE x.id = f.item_id)
           ELSE (SELECT coalesce(x.thumbnail_url, x.image_url) FROM public.portfolio_images x WHERE x.id = f.item_id) END
    FROM public.mp_theft_flags f
    JOIN public.mp_photos p ON p.id = f.photo_id
    LEFT JOIN public.profiles ps ON ps.id = p.seller_id
    LEFT JOIN public.profiles pu ON pu.id = f.uploader
   WHERE _status IS NULL OR f.status = _status
   ORDER BY f.created_at DESC
   LIMIT 300;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_theft_flags(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_theft_flags(text) TO authenticated;

CREATE FUNCTION public.admin_mp_theft_decide(_id uuid, _status text, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _n text := nullif(btrim(coalesce(_note, '')), '');
  _f public.mp_theft_flags%ROWTYPE;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NULL OR _status NOT IN ('dismissed', 'confirmed') THEN
    RAISE EXCEPTION 'MP-THEFT-002: decide dismissed or confirmed' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _n IS NULL OR char_length(_n) < 3 OR char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-THEFT-003: write a short note (3 to 500 characters)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _f FROM public.mp_theft_flags f WHERE f.id = _id FOR UPDATE;
  IF _f.id IS NULL THEN RAISE EXCEPTION 'MP-THEFT-004: flag not found' USING ERRCODE = 'no_data_found'; END IF;
  UPDATE public.mp_theft_flags f SET status = _status, note = _n, decided_by = _uid, decided_at = now() WHERE f.id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'theft_' || _status, _f.uploader, jsonb_build_object('flag', _id, 'photo', _f.photo_id, 'kind', _f.kind,
          'item', _f.item_id, 'distance', _f.distance, 'was', _f.status, 'note', _n));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_theft_decide(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_theft_decide(uuid, text, text) TO authenticated;

-- ── 2 · reports / takedown ────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_report_submit(_kind text, _photo uuid, _licence_no text, _where text, _details text, _email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _d text := btrim(coalesce(_details, ''));
  _w text := nullif(btrim(coalesce(_where, '')), '');
  _l text := nullif(upper(btrim(coalesce(_licence_no, ''))), '');
  _e text := nullif(lower(btrim(coalesce(_email, ''))), '');
  _id uuid;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'MP-REPORT-001: sign in to report' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF _kind IS NULL OR _kind NOT IN ('stolen_elsewhere', 'not_the_owner', 'licence_misuse', 'other') THEN
    RAISE EXCEPTION 'MP-REPORT-002: choose what the report is about' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_d) < 20 OR char_length(_d) > 3000 THEN
    RAISE EXCEPTION 'MP-REPORT-003: describe the problem in 20 to 3000 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _w IS NOT NULL AND (_w !~ '^https?://[^\s]+$' OR char_length(_w) > 500) THEN
    RAISE EXCEPTION 'MP-REPORT-004: the address must start with http:// or https://' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _l IS NOT NULL AND _l !~ '^50MM-[0-9]{4}-[0-9]{6,}$' THEN
    RAISE EXCEPTION 'MP-REPORT-005: a licence number looks like 50MM-2026-000001' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _e IS NOT NULL AND (_e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(_e) > 200) THEN
    RAISE EXCEPTION 'MP-REPORT-006: that e-mail address does not look right' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _photo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.id = _photo) THEN
    RAISE EXCEPTION 'MP-REPORT-007: that marketplace photo was not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _photo IS NULL AND _w IS NULL AND _l IS NULL THEN
    RAISE EXCEPTION 'MP-REPORT-008: name the photo, the licence number or where you saw it' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (SELECT count(*) FROM public.mp_reports r WHERE r.reporter = _uid AND r.created_at > now() - interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'MP-REPORT-009: at most 5 reports a day — try again tomorrow' USING ERRCODE = 'program_limit_exceeded';
  END IF;
  INSERT INTO public.mp_reports (reporter, kind, photo_id, licence_no, where_url, details, contact_email)
  VALUES (_uid, _kind, _photo, _l, _w, _d, _e) RETURNING id INTO _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'report_submit', NULL, jsonb_build_object('report', _id, 'kind', _kind, 'photo', _photo));
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_report_submit(text, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_report_submit(text, uuid, text, text, text, text) TO authenticated;

CREATE FUNCTION public.mp_my_reports()
RETURNS TABLE (id uuid, created_at timestamptz, kind text, photo_id uuid, status text, decided_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT r.id, r.created_at, r.kind, r.photo_id, r.status, r.decided_at
    FROM public.mp_reports r WHERE r.reporter = auth.uid() ORDER BY r.created_at DESC LIMIT 100
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_reports() TO authenticated;

CREATE FUNCTION public.admin_mp_reports(_status text DEFAULT NULL)
RETURNS TABLE (id uuid, created_at timestamptz, kind text, status text, photo_id uuid, photo_title text,
               licence_no text, where_url text, details text, contact_email text, admin_note text,
               decided_at timestamptz, reporter uuid, reporter_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
#variable_conflict use_column
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('new', 'in_review', 'actioned', 'rejected') THEN
    RAISE EXCEPTION 'MP-REPORT-010: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
  SELECT r.id, r.created_at, r.kind, r.status, r.photo_id, p.title, r.licence_no, r.where_url, r.details,
         r.contact_email, r.admin_note, r.decided_at, r.reporter, pr.full_name
    FROM public.mp_reports r
    LEFT JOIN public.mp_photos p ON p.id = r.photo_id
    LEFT JOIN public.profiles pr ON pr.id = r.reporter
   WHERE _status IS NULL OR r.status = _status
   ORDER BY r.created_at DESC
   LIMIT 300;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_reports(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_reports(text) TO authenticated;

CREATE FUNCTION public.admin_mp_report_decide(_id uuid, _status text, _note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _n text := nullif(btrim(coalesce(_note, '')), '');
  _r public.mp_reports%ROWTYPE;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NULL OR _status NOT IN ('in_review', 'actioned', 'rejected') THEN
    RAISE EXCEPTION 'MP-REPORT-011: in_review, actioned or rejected' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _n IS NULL OR char_length(_n) < 3 OR char_length(_n) > 1000 THEN
    RAISE EXCEPTION 'MP-REPORT-012: write a short note (3 to 1000 characters)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _r FROM public.mp_reports r WHERE r.id = _id FOR UPDATE;
  IF _r.id IS NULL THEN RAISE EXCEPTION 'MP-REPORT-013: report not found' USING ERRCODE = 'no_data_found'; END IF;
  UPDATE public.mp_reports r SET status = _status, admin_note = _n, decided_by = _uid,
         decided_at = CASE WHEN _status = 'in_review' THEN NULL ELSE now() END
   WHERE r.id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'report_' || _status, _r.reporter, jsonb_build_object('report', _id, 'was', _r.status, 'note', _n));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_report_decide(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_report_decide(uuid, text, text) TO authenticated;

-- ── 3 · licence check ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_licence_check(_licence_no text, _photo uuid)
RETURNS TABLE (licence_no text, licence text, year integer, valid boolean, photo_title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT o.licence_no, o.licence, extract(year FROM o.paid_at AT TIME ZONE 'Asia/Kolkata')::integer,
         o.status IN ('paid', 'released'), p.title
    FROM public.mp_orders o
    JOIN public.mp_photos p ON p.id = o.photo_id
   WHERE o.licence_no = upper(btrim(_licence_no)) AND o.photo_id = _photo
     AND o.status IN ('paid', 'released', 'refunded')
$fn$;
REVOKE ALL ON FUNCTION public.mp_licence_check(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_licence_check(text, uuid) TO anon, authenticated;

-- ── POST ──────────────────────────────────────────────────────────────────────────────────────────────────────
DO $post$
BEGIN
  IF has_table_privilege('authenticated', 'public.mp_scans', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_theft_flags', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_reports', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_reports', 'INSERT')
     OR has_table_privilege('anon', 'public.mp_reports', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8070-POST-001: theft / report tables reachable by members';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_theft_match(text, uuid, smallint, uuid, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_scan_done(jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_report_submit(text, uuid, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8070-POST-002: an internal or member function is open too wide';
  END IF;
  IF public.mp_phash_distance('0000000000000000', 'ffffffffffffffff') <> 64
     OR public.mp_phash_distance('8000000000000001', '0000000000000000') <> 2 THEN
    RAISE EXCEPTION 'MP-8070-POST-003: hash distance is wrong';
  END IF;
  RAISE NOTICE 'MP-8070: theft scan + flags, reports / takedown, licence check applied';
END
$post$;

COMMIT;
