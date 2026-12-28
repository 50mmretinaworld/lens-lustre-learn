-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261228_8160 · PHOTO MARKETPLACE — the shop page an admin edits (design approved by the Owner, 28 Dec 2026).
-- Lanes: staging, production.  Needs 8000 (audit), 8020 / 8021 (shop open / public).
--
--   mp_page            one row: `live` = what people see, `draft` = what an admin is changing (NULL = nothing waits).
--                      One JSON document: top photo, colours, notice, sections, photo cards, search, categories,
--                      licence words, page words, Google words, and who may buy / sell / love / search by picture.
--                      A missing part means "the standard text of the site" (src/lib/marketplace/page.ts).
--   mp_page_versions   every published document; "Put this back" loads one into the draft.
--   mp_shop_page()     what a visitor's page needs. Closed shop: only the closed words.
--   mp_may(part)       buy · sell · hearts · picture: is it switched on for me?
--   admin_mp_page*     read, save the draft, publish, throw the draft away, read an old version. Admins only.
--
--   Seeing the shop stays with the switch `marketplace` (feature_access). New: who.guest = may people without an
--   account see an open shop (default yes, as before).
--
-- Rollback: supabase/rollback/20261228_8160_marketplace_page_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8160_marketplace_page.sql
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
  IF to_regprocedure('public.mp_shop_public()') IS NULL OR to_regclass('public.mp_audit') IS NULL
     OR to_regclass('public.feature_access_members') IS NULL THEN
    RAISE EXCEPTION 'MP-8160-PRE-001: the marketplace (8000, 8020, 8021) is not applied';
  END IF;
  IF to_regclass('public.mp_page') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8160-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1 · tables ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_page (
  id            boolean     PRIMARY KEY DEFAULT true CHECK (id),
  live          jsonb       NOT NULL CHECK (jsonb_typeof(live) = 'object'),
  live_version  bigint,
  draft         jsonb       CHECK (draft IS NULL OR jsonb_typeof(draft) = 'object'),
  rev           integer     NOT NULL DEFAULT 1,          -- goes up with every save: two admins never overwrite each other
  draft_at      timestamptz,
  draft_by      uuid,
  published_at  timestamptz
);
COMMENT ON TABLE public.mp_page IS
  'Photo Marketplace (20261228_8160): the shop page as one document, live + draft. Written only by admin_mp_page_*.';
ALTER TABLE public.mp_page ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_page FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_page_versions (
  id     bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  actor  uuid,
  note   text        CHECK (note IS NULL OR char_length(note) <= 200),
  doc    jsonb       NOT NULL
);
COMMENT ON TABLE public.mp_page_versions IS 'Photo Marketplace (20261228_8160): every published shop page. Read by admins only.';
ALTER TABLE public.mp_page_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_page_versions FROM PUBLIC, anon, authenticated;

-- The first document: only the categories (the database needs them too); every other part is the site's standard text.
INSERT INTO public.mp_page (live) VALUES (jsonb_build_object('cats', (
  SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'icon', c.icon, 'photo', '', 'on', true) ORDER BY c.n)
    FROM (VALUES (1, 'wildlife', 'Wildlife', 'paw-print'), (2, 'portrait', 'Portrait', 'user'), (3, 'street', 'Street', 'footprints'),
                 (4, 'landscape', 'Landscape', 'mountain'), (5, 'macro', 'Macro', 'flower-2'), (6, 'travel', 'Travel', 'luggage'),
                 (7, 'aerial', 'Aerial', 'plane'), (8, 'nature', 'Nature', 'trees'), (9, 'bird', 'Bird', 'bird'),
                 (10, 'night', 'Night', 'moon'), (11, 'fashion', 'Fashion', 'shirt'), (12, 'still-life', 'Still life', 'lamp'),
                 (13, 'cultural', 'Cultural', 'landmark'), (14, 'astro', 'Astro', 'star'),
                 (15, 'architecture', 'Architecture', 'building-2')) AS c(n, id, name, icon))));
INSERT INTO public.mp_page_versions (note, doc) SELECT 'The first page', live FROM public.mp_page WHERE id;
UPDATE public.mp_page SET live_version = (SELECT max(v.id) FROM public.mp_page_versions v), published_at = now() WHERE id;

-- ── 2 · checks before anything is kept ──────────────────────────────────────────────────────────────────────────
-- a picture is empty, a shop photo's watermarked preview, or an https address (never another scheme)
CREATE FUNCTION public.mp_page_picture_ok(_v jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT _v IS NULL OR (jsonb_typeof(_v) = 'string' AND char_length(_v #>> '{}') <= 600
         AND (_v #>> '{}') ~ '^(|market/preview/[0-9a-f-]{36}\.webp|https://[^\s"''<>\\]+)$')
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_picture_ok(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_page_check(_d jsonb)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _k text; _t text;
BEGIN
  IF _d IS NULL OR jsonb_typeof(_d) <> 'object' THEN
    RAISE EXCEPTION 'MP-PAGE-001: the page is empty' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF octet_length(_d::text) > 200000 THEN
    RAISE EXCEPTION 'MP-PAGE-002: the page is too large' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR _k, _t IN SELECT e.key, jsonb_typeof(e.value) FROM jsonb_each(_d) e LOOP
    IF _k IN ('hero', 'sell', 'look', 'notice', 'card', 'search', 'lic', 'words', 'seo', 'who') THEN
      IF _t <> 'object' THEN RAISE EXCEPTION 'MP-PAGE-003: part % has the wrong form', _k USING ERRCODE = 'invalid_parameter_value'; END IF;
    ELSIF _k IN ('sections', 'cats') THEN
      IF _t <> 'array' THEN RAISE EXCEPTION 'MP-PAGE-003: part % has the wrong form', _k USING ERRCODE = 'invalid_parameter_value'; END IF;
    ELSIF _k = 'hideEmpty' THEN
      IF _t <> 'boolean' THEN RAISE EXCEPTION 'MP-PAGE-003: part % has the wrong form', _k USING ERRCODE = 'invalid_parameter_value'; END IF;
    ELSE
      RAISE EXCEPTION 'MP-PAGE-004: unknown part %', _k USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;

  IF NOT (public.mp_page_picture_ok(_d #> '{hero,photo}') AND public.mp_page_picture_ok(_d #> '{sell,photo}')
          AND public.mp_page_picture_ok(_d #> '{seo,share}'))
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d -> 'cats', '[]')) c WHERE NOT public.mp_page_picture_ok(c -> 'photo')) THEN
    RAISE EXCEPTION 'MP-PAGE-005: a picture address is not allowed' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(_d #>> '{look,accent}', '#000000') !~ '^#[0-9a-fA-F]{6}$' THEN
    RAISE EXCEPTION 'MP-PAGE-006: the button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_array_length(coalesce(_d -> 'cats', '[]')) > 60
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d -> 'cats', '[]')) c
                 WHERE coalesce(c ->> 'id', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(c ->> 'id') > 40
                    OR char_length(btrim(coalesce(c ->> 'name', ''))) NOT BETWEEN 1 AND 40)
     OR (SELECT count(*) <> count(DISTINCT c ->> 'id') FROM jsonb_array_elements(coalesce(_d -> 'cats', '[]')) c) THEN
    RAISE EXCEPTION 'MP-PAGE-007: every category needs its own name (1 to 40 letters), 60 categories at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(coalesce(_d -> 'who', '{}')) w
              WHERE NOT (w.key = 'guest' AND jsonb_typeof(w.value) = 'boolean')
                AND NOT (w.key IN ('buy', 'sell', 'hearts', 'picture') AND w.value IN ('"off"', '"selected"', '"all"'))) THEN
    RAISE EXCEPTION 'MP-PAGE-008: a "who can" switch has an unknown value' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(coalesce(_d #> '{search,blocked}', '[]')) <> 'array' OR jsonb_typeof(coalesce(_d #> '{search,topics}', '[]')) <> 'array'
     OR jsonb_typeof(coalesce(_d #> '{search,same}', '[]')) <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d #> '{search,blocked}', '[]') || coalesce(_d #> '{search,topics}', '[]')) x
                 WHERE jsonb_typeof(x) <> 'string' OR char_length(x #>> '{}') NOT BETWEEN 1 AND 60)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d #> '{search,same}', '[]')) x
                 WHERE jsonb_typeof(x) <> 'array' OR char_length(x ->> 0) > 200 OR char_length(x ->> 1) > 60) THEN
    RAISE EXCEPTION 'MP-PAGE-010: the search words have the wrong form' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_check(jsonb) FROM PUBLIC, anon, authenticated;

-- ── 3 · who may do what ─────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_shop_open()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT (coalesce((SELECT fa.mode = 'everyone' FROM public.feature_access fa WHERE fa.feature = 'marketplace'), false)
          AND ((SELECT auth.uid()) IS NOT NULL
               OR coalesce((SELECT (g.live #>> '{who,guest}')::boolean FROM public.mp_page g WHERE g.id), true)))
      OR ((SELECT auth.uid()) IS NOT NULL
          AND (public.feature_allowed('marketplace', (SELECT auth.uid()))
               OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_open() TO anon, authenticated;

-- may search sites list the shop? Only when visitors can really see it and the admin allows it.
CREATE OR REPLACE FUNCTION public.mp_shop_public()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce((SELECT fa.mode = 'everyone' FROM public.feature_access fa WHERE fa.feature = 'marketplace'), false)
     AND coalesce((SELECT coalesce((g.live #>> '{who,guest}')::boolean, true) AND coalesce((g.live #>> '{seo,index}')::boolean, true)
                     FROM public.mp_page g WHERE g.id), true);
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_public() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_public() TO anon, authenticated;

CREATE FUNCTION public.mp_may(_part text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT _part IN ('buy', 'sell', 'hearts', 'picture') AND public.mp_shop_open()
     AND CASE coalesce((SELECT g.live #>> ARRAY['who', _part] FROM public.mp_page g WHERE g.id), 'all')
           WHEN 'all' THEN true
           WHEN 'selected' THEN (SELECT auth.uid()) IS NOT NULL
                AND (public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
                     OR EXISTS (SELECT 1 FROM public.feature_access_members m
                                 WHERE m.feature = 'marketplace' AND m.user_id = (SELECT auth.uid())))
           ELSE false END;
$fn$;
REVOKE ALL ON FUNCTION public.mp_may(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_may(text) TO anon, authenticated;

-- ── 4 · the page, as a visitor's browser reads it ───────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_shop_page()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _d jsonb; _v bigint;
BEGIN
  SELECT g.live, g.live_version INTO _d, _v FROM public.mp_page g WHERE g.id;
  IF NOT public.mp_shop_open() THEN
    RETURN jsonb_strip_nulls(jsonb_build_object('open', false, 'version', _v,
             'page', jsonb_strip_nulls(jsonb_build_object('look', _d -> 'look', 'words', CASE WHEN _d #> '{words,closed}' IS NOT NULL
                       THEN jsonb_build_object('closed', _d #> '{words,closed}') END))));
  END IF;
  -- the search rules (blocked words, same words) are used by the database only
  RETURN jsonb_build_object('open', true, 'version', _v, 'page', (_d #- '{search,blocked}') #- '{search,same}',
           'may', jsonb_build_object('buy', public.mp_may('buy'), 'sell', public.mp_may('sell'),
                                     'hearts', public.mp_may('hearts'), 'picture', public.mp_may('picture')));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_page() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_page() TO anon, authenticated;

-- ── 5 · admin ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_require_admin()
RETURNS uuid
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
  RETURN _uid;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_require_admin() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_mp_page()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _g public.mp_page;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO _g FROM public.mp_page WHERE id;
  RETURN jsonb_build_object('live', _g.live, 'draft', _g.draft, 'rev', _g.rev, 'version', _g.live_version,
           'draft_at', _g.draft_at, 'draft_by', (SELECT p.full_name FROM public.profiles p WHERE p.id = _g.draft_by),
           'published_at', _g.published_at,
           'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'at', v.at, 'note', v.note, 'by', p.full_name) ORDER BY v.id DESC)
                                   FROM (SELECT * FROM public.mp_page_versions ORDER BY id DESC LIMIT 60) v
                                   LEFT JOIN public.profiles p ON p.id = v.actor), '[]'::jsonb));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_page() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page() TO authenticated;

-- _doc NULL = throw the draft away
CREATE FUNCTION public.admin_mp_page_save(_doc jsonb, _rev integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _now integer;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _doc IS NOT NULL THEN PERFORM public.mp_page_check(_doc); END IF;
  SELECT g.rev INTO _now FROM public.mp_page g WHERE g.id FOR UPDATE;
  IF _rev IS DISTINCT FROM _now THEN
    RAISE EXCEPTION 'MP-PAGE-009: another admin changed the page a moment ago. Open it again to see their change' USING ERRCODE = 'serialization_failure';
  END IF;
  UPDATE public.mp_page SET draft = _doc, rev = _now + 1, draft_at = CASE WHEN _doc IS NOT NULL THEN now() END,
         draft_by = CASE WHEN _doc IS NOT NULL THEN _uid END WHERE id;
  RETURN _now + 1;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_page_save(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_save(jsonb, integer) TO authenticated;

CREATE FUNCTION public.admin_mp_page_publish(_rev integer, _note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _g public.mp_page;
  _v bigint;
  _n text := nullif(left(btrim(coalesce(_note, '')), 200), '');
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO _g FROM public.mp_page WHERE id FOR UPDATE;
  IF _rev IS DISTINCT FROM _g.rev THEN
    RAISE EXCEPTION 'MP-PAGE-009: another admin changed the page a moment ago. Open it again to see their change' USING ERRCODE = 'serialization_failure';
  END IF;
  IF _g.draft IS NULL THEN
    RAISE EXCEPTION 'MP-PAGE-011: there is nothing to publish' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_page_check(_g.draft);
  INSERT INTO public.mp_page_versions (actor, note, doc) VALUES (_uid, _n, _g.draft) RETURNING id INTO _v;
  UPDATE public.mp_page SET live = _g.draft, live_version = _v, draft = NULL, draft_at = NULL, draft_by = NULL,
         rev = _g.rev + 1, published_at = now() WHERE id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'page_publish', NULL, jsonb_build_object('version', _v, 'note', _n, 'changed',
          (SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM (SELECT jsonb_object_keys(_g.draft || _g.live) AS k) x
            WHERE _g.draft -> k IS DISTINCT FROM _g.live -> k)));
  RETURN jsonb_build_object('rev', _g.rev + 1, 'version', _v);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_page_publish(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_publish(integer, text) TO authenticated;

CREATE FUNCTION public.admin_mp_page_version(_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _d jsonb;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT v.doc INTO _d FROM public.mp_page_versions v WHERE v.id = _id;
  IF _d IS NULL THEN RAISE EXCEPTION 'MP-PAGE-012: this version is gone' USING ERRCODE = 'no_data_found'; END IF;
  RETURN _d;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_page_version(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_version(bigint) TO authenticated;

DO $post$
BEGIN
  PERFORM public.mp_page_check((SELECT live FROM public.mp_page WHERE id));
  IF has_table_privilege('authenticated', 'public.mp_page', 'SELECT') OR has_table_privilege('anon', 'public.mp_page', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_page_versions', 'SELECT')
     OR has_function_privilege('anon', 'public.admin_mp_page_save(jsonb, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_page_check(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8160-POST-001: reachable beyond the plan';
  END IF;
  RAISE NOTICE 'MP-8160: marketplace page applied';
END
$post$;

COMMIT;
