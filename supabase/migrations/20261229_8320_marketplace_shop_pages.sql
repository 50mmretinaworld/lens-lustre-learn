-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8320 · PHOTO MARKETPLACE — the public shop pages (Owner, 29 Dec 2026: works 12, 38-41, 51-54, 77-80, 82)
-- Lanes: staging, production.   Needs 8170, 8220, 8230.
--
--   1  Plurals: "temples" finds "temple" as well (mp_search_stem, used by mp_search_patterns, so the shop's list and the
--      admin's list both forgive it).
--   2  Small spelling mistakes: mp_shop_fix("kolkatta") answers {"fix": "kolkata", "close": [...]}, read from the words of
--      the photos on sale (pg_trgm similarity). The page asks it only when a search found nothing; no index is added.
--   3  One rate for dollar photos: mp_shop_rate() = the rate in site_settings (mp_usd_rate), else 85. The price order of
--      mp_shop_photos and the "about ₹425" on a dollar-only card both use it.
--   4  The about text of a photographer in the shop: mp_sellers.shop_about, set by an admin (admin_mp_seller_about).
--      NULL = the member's own profile text (only when their profile shows it to everyone), '' = no text.
--      mp_shop_people answers it and the best photo; mp_shop_seller answers it and the place (only when the profile
--      shows it to everyone).
--   5  The shop page document: lic.std.full and lic.ext.full (the full licence text; an order keeps it with the
--      licence words of its day, SQL 8170) and words.tax (the line under Buy; the receipt of 8330 reads it).
--
-- Changed in place from their text in the database (each old text exactly once, else nothing is applied):
-- mp_search_patterns, mp_shop_photos, mp_page_check. Made again (their answer changes): mp_shop_people, mp_shop_seller.
--
-- Rollback: supabase/rollback/20261229_8320_marketplace_shop_pages_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8320_marketplace_shop_pages.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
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
  IF to_regprocedure('public.mp_shop_find(text, integer)') IS NULL OR to_regprocedure('public.mp_photo_card(uuid, jsonb, jsonb, boolean)') IS NULL THEN
    RAISE EXCEPTION 'MP-8320-PRE-001: 8220 or 8230 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.mp_sellers'::regclass AND attname = 'shop_about' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'MP-8320-PRE-002: already applied — roll back first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    RAISE EXCEPTION 'MP-8320-PRE-003: pg_trgm is not installed';
  END IF;
END
$pre$;

-- ── 1 · plurals ─────────────────────────────────────────────────────────────────────────────────────────────────
-- "temples" → "temple", "beaches" → "beach", "puppies" → "pupp"; short words, "glass", "lotus" stay. The search looks for
-- the stem inside the words, so the singular and the plural are both found.
CREATE FUNCTION public.mp_search_stem(_w text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN char_length(_w) >= 7 AND _w ~ 'ies$' THEN left(_w, -3)
              WHEN char_length(_w) >= 5 AND _w ~ '(sh|ch|x|ss|z)es$' THEN left(_w, -2)
              WHEN char_length(_w) >= 4 AND _w ~ '[^su]s$' THEN left(_w, -1)
              ELSE _w END
$fn$;
REVOKE ALL ON FUNCTION public.mp_search_stem(text) FROM PUBLIC, anon, authenticated;

-- ── 3 · one rate ────────────────────────────────────────────────────────────────────────────────────────────────
-- ₹ for $1, for showing and ordering prices only (a payment never uses it). Not secret: guests may read it.
CREATE FUNCTION public.mp_shop_rate()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce(public.mp_usd_rate(), 85)
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_rate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_rate() TO anon, authenticated;

-- ── 4 · the about text in the shop ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_sellers ADD COLUMN shop_about text CHECK (shop_about IS NULL OR char_length(shop_about) <= 300);
COMMENT ON COLUMN public.mp_sellers.shop_about IS
  '20261229_8320: the about text the shop shows, set by an admin. NULL = the member''s own profile text, '''' = none.';

-- the text a visitor sees: the admin's, else the profile's own (only when the profile shows it to everyone)
CREATE FUNCTION public.mp_shop_about(_about text, _bio text, _privacy jsonb, _max integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN _about IS NOT NULL THEN nullif(btrim(_about), '')
              WHEN coalesce(_privacy ->> 'bio', 'public') = 'public' THEN nullif(btrim(left(_bio, _max)), '') END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_about(text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;

-- _about: the text; '' = show no text; NULL = the member's own profile text again
CREATE FUNCTION public.admin_mp_seller_about(_user uuid, _about text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _old text; _new text := CASE WHEN _about IS NULL THEN NULL ELSE btrim(_about) END;
BEGIN
  IF char_length(_new) > 300 THEN
    RAISE EXCEPTION 'MP-SELLER-011: the about text is too long (300 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT s.shop_about INTO _old FROM public.mp_sellers s WHERE s.user_id = _user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MP-ADMIN-004: no seller application for this member' USING ERRCODE = 'no_data_found'; END IF;
  UPDATE public.mp_sellers SET shop_about = _new, updated_at = now() WHERE user_id = _user;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'seller_about', _user, jsonb_build_object('old', _old, 'new', _new));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_seller_about(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_seller_about(uuid, text) TO authenticated;

-- the photographers of the front page: their about text in the shop, and the best photo (for a card without a picture)
DROP FUNCTION public.mp_shop_people(integer);
CREATE FUNCTION public.mp_shop_people(_limit integer DEFAULT 5)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text, cover text, photos bigint, best text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, public.mp_shop_about(s.shop_about, pr.bio, pr.privacy_settings, 160),
           coalesce(s.cover, (array_agg(p.preview_key ORDER BY p.choice DESC, p.pin DESC, p.reviewed_at DESC))[1]), count(*),
           (array_agg(p.preview_key ORDER BY p.choice DESC, p.pin DESC, p.reviewed_at DESC))[1]
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
     GROUP BY pr.id, s.user_id
     ORDER BY s.star DESC, count(*) DESC, pr.id
     LIMIT least(greatest(coalesce(_limit, 5), 1), 24);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_people(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_people(integer) TO anon, authenticated;

-- one photographer's page: + the place; the about text as in the shop
DROP FUNCTION public.mp_shop_seller(text);
CREATE FUNCTION public.mp_shop_seller(_handle text)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text,
               selling_since timestamptz, photo_count bigint, place text)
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
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, public.mp_shop_about(s.shop_about, pr.bio, pr.privacy_settings, 300), s.reviewed_at,
           (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = pr.id AND p.status = 'live'),
           CASE WHEN coalesce(pr.privacy_settings ->> 'city_country', 'public') = 'public'
                THEN nullif(btrim(left(coalesce(nullif(btrim(pr.current_city), ''), pr.city), 60)), '') END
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

-- ── 2 · "Did you mean …?" ───────────────────────────────────────────────────────────────────────────────────────
-- Every typed word that no photo on sale holds is replaced by the closest word of the photos on sale (titles, text,
-- tags, categories, names). `fix` = the corrected search, NULL when nothing needed or could be corrected; `close` = up
-- to 4 close words, for the empty page. Read only after a search found nothing; the words are read once per call.
-- pg_trgm lives in a schema that differs between projects: its name is put into the text before the function is made.
DO $fix$
DECLARE _s text := (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm');
BEGIN
  EXECUTE replace($body$
CREATE FUNCTION public.mp_shop_fix(_q text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
  _bag text[];
  _x text;
  _best text;
  _out text[] := '{}';
  _close text[] := '{}';
  _changed boolean := false;
  _missing boolean := false;
BEGIN
  PERFORM public.mp_shop_require_open();
  IF char_length(_w) < 3 OR public.mp_photo_no(_w) IS NOT NULL OR public.mp_search_patterns(_w) IS NULL THEN
    RETURN jsonb_build_object('fix', NULL, 'close', '[]'::jsonb);
  END IF;
  SELECT array_agg(DISTINCT t) INTO _bag
    FROM public.mp_photos p
    JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
    JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned,
         regexp_split_to_table(lower(concat_ws(' ', p.title, left(p.description, 600), array_to_string(p.tags, ' '),
                                               replace(p.category, '-', ' '), pr.full_name)), '[^[:alnum:]]+') t
   WHERE p.status = 'live' AND char_length(t) >= 3;
  IF _bag IS NULL THEN RETURN jsonb_build_object('fix', NULL, 'close', '[]'::jsonb); END IF;
  FOR _x IN SELECT t FROM regexp_split_to_table(_w, '[^[:alnum:]]+') t WHERE t NOT IN ('and', 'the', 'of', 'a', 'in', '') LOOP
    IF char_length(_x) < 3 OR EXISTS (SELECT 1 FROM unnest(_bag) b WHERE position(public.mp_search_stem(_x) IN b) > 0) THEN
      _out := _out || _x;
      CONTINUE;
    END IF;
    _close := _close || ARRAY(SELECT b FROM unnest(_bag) b WHERE @trgm@.similarity(b, _x) >= 0.25
                               ORDER BY @trgm@.similarity(b, _x) DESC, abs(char_length(b) - char_length(_x)), b LIMIT 3);
    SELECT b INTO _best FROM unnest(_bag) b WHERE @trgm@.similarity(b, _x) >= 0.35
     ORDER BY @trgm@.similarity(b, _x) DESC, abs(char_length(b) - char_length(_x)), b LIMIT 1;
    IF _best IS NULL THEN _missing := true; _out := _out || _x; ELSE _changed := true; _out := _out || _best; END IF;
  END LOOP;
  RETURN jsonb_build_object(
    'fix', CASE WHEN _changed AND NOT _missing THEN array_to_string(_out, ' ') END,
    'close', to_jsonb(ARRAY(SELECT u.c FROM unnest(_close) WITH ORDINALITY AS u(c, n) GROUP BY u.c ORDER BY min(u.n) LIMIT 4)));
END
$fn$;
$body$, '@trgm@', quote_ident(_s));
END
$fix$;
REVOKE ALL ON FUNCTION public.mp_shop_fix(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_fix(text) TO anon, authenticated;

-- ── 1, 3, 5 · small changes in functions that stay as they are ──────────────────────────────────────────────────
DO $patch$
DECLARE _r record; _d text; _f text;
BEGIN
  FOR _f IN SELECT unnest(ARRAY['public.mp_search_patterns(text)',
                                'public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
                                'public.mp_page_check(jsonb)']) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      -- plurals: each typed word is looked for by its stem
      ('public.mp_search_patterns(text)',
       $a$                 FROM regexp_split_to_table(_w, '\s+') t WHERE t NOT IN ('and', 'the', 'of', 'a', 'in', ''));$a$,
       $b$                 FROM (SELECT public.mp_search_stem(x) AS t FROM regexp_split_to_table(_w, '\s+') x               -- 8320: plurals
                        WHERE x NOT IN ('and', 'the', 'of', 'a', 'in', '')) s);$b$),
      -- one rate for the order by price and the "about ₹" words of a card
      ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
       $a$  BEGIN
    SELECT nullif((ss.value ->> 'rate')::numeric, 0) INTO _rate FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _rate := NULL;
  END;
  _rate := coalesce(_rate, 85);$a$,
       $b$  _rate := public.mp_shop_rate();                                    -- 8320: one rate, also for the "about ₹" words$b$),
      -- the full licence texts and the tax line of the shop page
      ('public.mp_page_check(jsonb)',
       $a$    RAISE EXCEPTION 'MP-PAGE-011: the card shape is not one of the shapes' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$,
       $b$    RAISE EXCEPTION 'MP-PAGE-011: the card shape is not one of the shapes' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['{lic,std,full}', '{lic,ext,full}']::text[]) k                             -- 8320
              WHERE _d #> k::text[] IS NOT NULL AND (jsonb_typeof(_d #> k::text[]) <> 'string' OR char_length(_d #>> k::text[]) > 8000)) THEN
    RAISE EXCEPTION 'MP-PAGE-012: the full licence text is too long (8,000 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _d #> '{words,tax}' IS NOT NULL AND (jsonb_typeof(_d #> '{words,tax}') <> 'string' OR char_length(_d #>> '{words,tax}') > 120) THEN
    RAISE EXCEPTION 'MP-PAGE-013: the tax line is too long (120 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8320-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 60);
      END IF;
      _d := replace(_d, _r.a, _r.b);
    END LOOP;
    EXECUTE _d;
  END LOOP;
END
$patch$;

-- the privileges of the changed functions, named again (CREATE OR REPLACE keeps them; this states them)
REVOKE ALL ON FUNCTION public.mp_search_patterns(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_page_check(jsonb) FROM PUBLIC, anon, authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.admin_mp_seller_about(uuid,text)', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_shop_about(text,text,jsonb,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_search_stem(text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_page_check(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_fix(text)', 'EXECUTE') OR NOT has_function_privilege('anon', 'public.mp_shop_rate()', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_people(integer)', 'EXECUTE') OR NOT has_function_privilege('anon', 'public.mp_shop_seller(text)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8320-POST-001: somebody can call what they should not, or cannot call the shop';
  END IF;
  IF public.mp_search_stem('temples') <> 'temple' OR public.mp_search_stem('glass') <> 'glass' OR public.mp_search_stem('beaches') <> 'beach'
     OR public.mp_search_patterns('temples') <> ARRAY['%temple%'] THEN
    RAISE EXCEPTION 'MP-8320-POST-002: plurals are not understood';
  END IF;
  IF public.mp_shop_rate() IS NULL OR public.mp_shop_rate() <= 1 THEN
    RAISE EXCEPTION 'MP-8320-POST-003: there is no rate';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
