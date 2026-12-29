-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8230 · PHOTO MARKETPLACE — Card Design: every card has one shape, each photo its own view
-- (Owner, 29 Dec 2026, drawing card-design.html).   Lanes: staging, production.   Needs 8170, 8190, 8210, 8220.
--
--   1  mp_photos.card_view   how the photo sits in its card: fill (x, y 0..1, zoom 1..4, straighten -15..15 in half steps)
--                            or the whole photo with a soft copy / black / white / its colour around it. NULL = Auto.
--      mp_photos.card_auto   Auto, measured ONCE from the photo (the browser that has it: the upload form, My photos, or
--                            Admin → Card Design for older photos): the busiest part for each of the 7 card shapes, and
--                            the photo's colour. So a visitor's browser never measures anything, and a new card shape
--                            needs no new measuring.
--      mp_sellers.card_usual "use this kind of view for my next photos too" (NULL = Auto).
--   2  mp_photo_card / mp_photo_card_all: the photographer changes the view of one or all own photos, at any time, also
--      on sale. Only the card changes: status, review and dates stay as they are (no trigger looks at these columns).
--      mp_card_auto_fill: Auto of photos that have none yet (own photos; an admin: any photo). mp_my_card: the remembered
--      kind of view. admin_mp_card_missing: photos without Auto, for Admin → Card Design.
--   3  Every list of shop photos (mp_shop_cards → mp_shop_photos, mp_shop_similar, mp_shop_by_picture, mp_shop_photo) and
--      mp_my_photos answer one more column, `card` = {"view": …, "auto": …}. The page draws the card from it.
--   4  The shop page: card.shape, one of 4/5 1/1 4/3 3/4 2/3 3/2 16/9 (standard 4/5, src/lib/marketplace/page.ts).
--
-- The changed functions are changed in place from their text in the database (each old text exactly once, else nothing
-- is applied), so what 8190, 8210 and 8220 changed in them stays. A new column changes what they answer, so each one is
-- dropped and made again inside this transaction, with its privileges named again below.
--
-- Rollback: supabase/rollback/20261229_8230_marketplace_card_design_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8230_marketplace_card_design.sql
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
  IF to_regprocedure('public.mp_shop_cards(uuid[], bigint)') IS NULL OR to_regprocedure('public.mp_shop_find(text, integer)') IS NULL THEN
    RAISE EXCEPTION 'MP-8230-PRE-001: 8170 or 8220 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.mp_photos'::regclass AND attname = 'card_view' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'MP-8230-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1 · the rules of a view, and where it is kept ───────────────────────────────────────────────────────────────
-- Used by CHECK constraints, which run with the rights of whoever writes the row: so every role may call them. They
-- only look at the value they are given.
CREATE FUNCTION public.mp_card_view_ok(_v jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $fn$
BEGIN
  IF _v IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(_v) <> 'object' THEN RETURN false; END IF;
  IF (SELECT array_agg(k COLLATE "C" ORDER BY k COLLATE "C") FROM jsonb_object_keys(_v) k) IS DISTINCT FROM ARRAY['bg', 'k', 'mode', 'r', 'x', 'y', 'z']::text[] THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(_v -> 'x') <> 'number' OR jsonb_typeof(_v -> 'y') <> 'number' OR jsonb_typeof(_v -> 'z') <> 'number' OR jsonb_typeof(_v -> 'r') <> 'number'
     OR jsonb_typeof(_v -> 'mode') <> 'string' OR jsonb_typeof(_v -> 'bg') <> 'string' OR jsonb_typeof(_v -> 'k') <> 'string' THEN
    RETURN false;
  END IF;
  RETURN (_v ->> 'mode') IN ('fill', 'whole')
     AND (_v ->> 'bg') IN ('blur', 'dark', 'light', 'tone')
     AND (_v ->> 'k') IN ('auto', 'a', 'mid', 'b', 'near', 'whole', 'own')
     AND (_v ->> 'x')::numeric BETWEEN 0 AND 1
     AND (_v ->> 'y')::numeric BETWEEN 0 AND 1
     AND (_v ->> 'z')::numeric BETWEEN 1 AND 4
     AND (_v ->> 'r')::numeric BETWEEN -15 AND 15
     AND (_v ->> 'r')::numeric * 2 = trunc((_v ->> 'r')::numeric * 2);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_card_view_ok(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_card_view_ok(jsonb) TO anon, authenticated, service_role;

-- {"s": {"4/5": [auto x, auto y, close-up x, close-up y], …}, "t": "#rrggbb"}
CREATE FUNCTION public.mp_card_auto_ok(_v jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $fn$
DECLARE _e record; _n jsonb;
BEGIN
  IF _v IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(_v) <> 'object' OR octet_length(_v::text) > 2000 OR jsonb_typeof(_v -> 's') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(_v) k WHERE k NOT IN ('s', 't')) THEN RETURN false; END IF;
  IF _v ? 't' THEN
    IF jsonb_typeof(_v -> 't') <> 'string' THEN RETURN false; END IF;
    IF (_v ->> 't') !~ '^#[0-9a-f]{6}$' THEN RETURN false; END IF;
  END IF;
  FOR _e IN SELECT e.key, e.value FROM jsonb_each(_v -> 's') e LOOP
    IF _e.key NOT IN ('4/5', '1/1', '4/3', '3/4', '2/3', '3/2', '16/9') OR jsonb_typeof(_e.value) <> 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(_e.value) <> 4 THEN RETURN false; END IF;
    FOR _n IN SELECT a.value FROM jsonb_array_elements(_e.value) a LOOP
      IF jsonb_typeof(_n) <> 'number' THEN RETURN false; END IF;
      IF (_n #>> '{}')::numeric NOT BETWEEN 0 AND 1 THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_card_auto_ok(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_card_auto_ok(jsonb) TO anon, authenticated, service_role;

-- what every list answers in its `card` column
CREATE FUNCTION public.mp_card_of(_view jsonb, _auto jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT CASE WHEN _view IS NULL AND _auto IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object('view', _view, 'auto', _auto)) END
$fn$;
REVOKE ALL ON FUNCTION public.mp_card_of(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.mp_photos
  ADD COLUMN card_view jsonb CONSTRAINT mp_photos_card_view_ok CHECK (public.mp_card_view_ok(card_view)),
  ADD COLUMN card_auto jsonb CONSTRAINT mp_photos_card_auto_ok CHECK (public.mp_card_auto_ok(card_auto));
COMMENT ON COLUMN public.mp_photos.card_view IS 'Photo Marketplace (20261229_8230): how the photo sits in its shop card. NULL = Auto. Written by mp_photo_card / mp_photo_card_all.';
COMMENT ON COLUMN public.mp_photos.card_auto IS 'Photo Marketplace (20261229_8230): Auto for each card shape and the photo''s colour, measured once. Written by mp_photo_card / mp_card_auto_fill when empty.';
ALTER TABLE public.mp_sellers
  ADD COLUMN card_usual jsonb CONSTRAINT mp_sellers_card_usual_ok CHECK (public.mp_card_view_ok(card_usual));
COMMENT ON COLUMN public.mp_sellers.card_usual IS 'Photo Marketplace (20261229_8230): the kind of card view for the photographer''s next photos. NULL = Auto.';

-- ── 2 · the photographer ────────────────────────────────────────────────────────────────────────────────────────
-- _view NULL = back to Auto. _auto is kept only when the photo has none yet. _usual: true = remember this kind of view,
-- false = forget it, NULL = leave it.
CREATE FUNCTION public.mp_photo_card(_id uuid, _view jsonb, _auto jsonb DEFAULT NULL, _usual boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _p record;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.mp_card_view_ok(_view) THEN
    RAISE EXCEPTION 'MP-CARD-001: this card view is not allowed' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT public.mp_card_auto_ok(_auto) THEN
    RAISE EXCEPTION 'MP-CARD-002: Auto has the wrong form' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT p.seller_id, p.status INTO _p FROM public.mp_photos p WHERE p.id = _id FOR UPDATE;
  IF NOT FOUND OR _p.seller_id <> _uid OR _p.status = 'removed' THEN
    RAISE EXCEPTION 'MP-CARD-003: this is not one of your photos' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.mp_photos SET card_view = _view, card_auto = coalesce(card_auto, _auto) WHERE id = _id;
  IF _usual IS NOT NULL THEN
    UPDATE public.mp_sellers SET card_usual = CASE WHEN _usual THEN _view END WHERE user_id = _uid;
  END IF;
  RETURN (SELECT public.mp_card_of(p.card_view, p.card_auto) FROM public.mp_photos p WHERE p.id = _id);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_card(uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_card(uuid, jsonb, jsonb, boolean) TO authenticated;

-- "Use for all my photos": the same view for every own photo. Auto and Close-up stay each photo's own (card_auto).
CREATE FUNCTION public.mp_photo_card_all(_view jsonb, _usual boolean DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _n integer;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.mp_card_view_ok(_view) THEN
    RAISE EXCEPTION 'MP-CARD-001: this card view is not allowed' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET card_view = _view WHERE seller_id = _uid AND status <> 'removed';
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _usual IS NOT NULL THEN
    UPDATE public.mp_sellers SET card_usual = CASE WHEN _usual THEN _view END WHERE user_id = _uid;
  END IF;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_card_all(jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_card_all(jsonb, boolean) TO authenticated;

-- [{"id": …, "auto": {…}}, …] at most 200. Only photos without Auto; own photos, or any photo for an admin.
CREATE FUNCTION public.mp_card_auto_fill(_items jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _admin boolean; _it jsonb; _n integer := 0; _one integer;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) > 200 THEN
    RAISE EXCEPTION 'MP-CARD-004: up to 200 photos at a time' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _admin := public.has_role(_uid, 'admin'::public.app_role);
  FOR _it IN SELECT e.value FROM jsonb_array_elements(_items) e LOOP
    IF jsonb_typeof(_it) <> 'object' OR coalesce(_it ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(_it -> 'auto') IS DISTINCT FROM 'object' OR NOT public.mp_card_auto_ok(_it -> 'auto') THEN
      RAISE EXCEPTION 'MP-CARD-002: Auto has the wrong form' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    UPDATE public.mp_photos p SET card_auto = _it -> 'auto'
     WHERE p.id = (_it ->> 'id')::uuid AND p.card_auto IS NULL AND p.status <> 'removed' AND (_admin OR p.seller_id = _uid);
    GET DIAGNOSTICS _one = ROW_COUNT;
    _n := _n + _one;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_card_auto_fill(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_card_auto_fill(jsonb) TO authenticated;

CREATE FUNCTION public.mp_my_card()
RETURNS jsonb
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
  RETURN jsonb_build_object('usual', (SELECT s.card_usual FROM public.mp_sellers s WHERE s.user_id = _uid));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_card() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_card() TO authenticated;

-- ── 3 · admin: photos that have no Auto yet (photos on sale first) ──────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_card_missing(_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, preview_key text, preview_w integer, preview_h integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT p.id, p.preview_key, p.preview_w, p.preview_h
      FROM public.mp_photos p
     WHERE p.card_auto IS NULL AND p.preview_key IS NOT NULL AND p.status <> 'removed'
     ORDER BY (p.status = 'live') DESC, p.created_at DESC
     LIMIT least(greatest(coalesce(_limit, 100), 1), 200);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_card_missing(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_card_missing(integer) TO authenticated;

-- ── 4 · the lists answer the card; the shop page knows the card shape ───────────────────────────────────────────
DO $patch$
DECLARE _f text; _r record; _d text; _drop boolean;
BEGIN
  FOR _f, _drop IN SELECT * FROM (VALUES
    ('public.mp_shop_cards(uuid[], bigint)', true),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)', true),
    ('public.mp_shop_similar(uuid, integer)', true),
    ('public.mp_shop_by_picture(text, text[], text, integer)', true),
    ('public.mp_shop_photo(uuid)', true),
    ('public.mp_my_photos()', true),
    ('public.mp_page_check(jsonb)', false)
  ) AS v(f, d) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      -- one card for every list of the shop
      ('public.mp_shop_cards(uuid[], bigint)', $a$loved boolean, sold bigint)$a$, $b$loved boolean, sold bigint, card jsonb)$b$),
      ('public.mp_shop_cards(uuid[], bigint)', $a$FROM unnest(_ids) WITH ORDINALITY AS u(pid, n)$a$,
       $b$, public.mp_card_of(p.card_view, p.card_auto)                -- 8230
    FROM unnest(_ids) WITH ORDINALITY AS u(pid, n)$b$),
      ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)', $a$loved boolean, sold bigint)$a$, $b$loved boolean, sold bigint, card jsonb)$b$),
      ('public.mp_shop_similar(uuid, integer)', $a$loved boolean, sold bigint)$a$, $b$loved boolean, sold bigint, card jsonb)$b$),
      ('public.mp_shop_by_picture(text, text[], text, integer)', $a$loved boolean, sold bigint)$a$, $b$loved boolean, sold bigint, card jsonb)$b$),
      ('public.mp_shop_photo(uuid)', $a$loved boolean, sold bigint)$a$, $b$loved boolean, sold bigint, card jsonb)$b$),
      ('public.mp_shop_photo(uuid)', $a$c.loves, c.loved, c.sold$a$, $b$c.loves, c.loved, c.sold, c.card$b$),
      -- the photographer's own photos
      ('public.mp_my_photos()', $a$category text, price_ask jsonb)$a$, $b$category text, price_ask jsonb, card jsonb)$b$),
      ('public.mp_my_photos()', $a$WHERE a.photo_id = p.id AND a.status = 'open')$a$,
       $b$WHERE a.photo_id = p.id AND a.status = 'open'),
           public.mp_card_of(p.card_view, p.card_auto)                -- 8230$b$),
      -- the card shape of the shop page
      ('public.mp_page_check(jsonb)', $a$    RAISE EXCEPTION 'MP-PAGE-010: the search words have the wrong form' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$, $b$    RAISE EXCEPTION 'MP-PAGE-010: the search words have the wrong form' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _d #> '{card,shape}' IS NOT NULL AND (jsonb_typeof(_d #> '{card,shape}') <> 'string'      -- 8230
       OR (_d #>> '{card,shape}') NOT IN ('4/5', '1/1', '4/3', '3/4', '2/3', '3/2', '16/9')) THEN
    RAISE EXCEPTION 'MP-PAGE-011: the card shape is not one of the shapes' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8230-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 60);
      END IF;
      _d := replace(_d, _r.a, _r.b);
    END LOOP;
    IF _drop THEN EXECUTE 'DROP FUNCTION ' || _f; END IF;
    EXECUTE _d;
  END LOOP;
END
$patch$;

-- the privileges of the functions made again (as 8170 and 8210 gave them)
REVOKE ALL ON FUNCTION public.mp_shop_cards(uuid[], bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_similar(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_similar(uuid, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photo(uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.mp_shop_cards(uuid[],bigint)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_shop_cards(uuid[],bigint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_my_photos()', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_photo_card(uuid,jsonb,jsonb,boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_card_missing(integer)', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_card_auto_fill(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_photo(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8230-POST-001: somebody can call what they should not, or cannot call the shop';
  END IF;
  IF pg_get_function_result('public.mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)'::regprocedure) NOT LIKE '%card jsonb)'
     OR pg_get_function_result('public.mp_my_photos()'::regprocedure) NOT LIKE '%card jsonb)' THEN
    RAISE EXCEPTION 'MP-8230-POST-002: a list does not answer the card';
  END IF;
  IF NOT public.mp_card_view_ok('{"mode": "fill", "x": 0.5, "y": 0, "z": 1.7, "r": -7.5, "bg": "blur", "k": "own"}')
     OR public.mp_card_view_ok('{"mode": "fill", "x": 0.5, "y": 0, "z": 1.7, "r": 7.3, "bg": "blur", "k": "own"}') THEN
    RAISE EXCEPTION 'MP-8230-POST-003: the view rules are wrong';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
