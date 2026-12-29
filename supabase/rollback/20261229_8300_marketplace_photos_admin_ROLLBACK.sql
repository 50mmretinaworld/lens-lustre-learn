-- ROLLBACK of 20261229_8300: Admin Photos (days, all ids, bulk turn down and earlier values), category rules and counts,
-- collection numbers, search report and sales after a search.
-- Lost: the sales counted after searches (mp_searches.sales) and mp_search_sold_refs. Month rows of searches older than
-- 90 days stay; the old mp_search_note deletes them at its next call. Photos, categories and pages stay as they are.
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
  IF to_regprocedure('public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date)') IS NULL THEN
    RAISE EXCEPTION 'MP-8300-BACK-001: 8300 is not applied';
  END IF;
END
$pre$;

-- ── mp_page_check back to its 8230 text ──
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_page_check(jsonb)', $a$                    OR char_length(btrim(coalesce(c ->> 'name', ''))) NOT BETWEEN 1 AND 40)$a$,
     $b$                    OR char_length(btrim(coalesce(c ->> 'name', ''))) NOT BETWEEN 1 AND 40
                    OR NOT (coalesce(c ->> 'name', '') ~ '[A-Za-z]' OR octet_length(coalesce(c ->> 'name', '')) > char_length(coalesce(c ->> 'name', ''))))   -- 8300$b$),
    ('public.mp_page_check(jsonb)', $a$    RAISE EXCEPTION 'MP-PAGE-007: every category needs its own name (1 to 40 letters), 60 categories at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$, $b$    RAISE EXCEPTION 'MP-PAGE-007: every category needs its own name (1 to 40 letters), 60 categories at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_page g, jsonb_array_elements(coalesce(g.live -> 'cats', '[]')) l                -- 8300
              WHERE g.id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d -> 'cats', '[]')) c WHERE c ->> 'id' = l ->> 'id')
                AND EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.category = l ->> 'id' AND p.status <> 'removed')) THEN
    RAISE EXCEPTION 'MP-PAGE-020: a category that photos carry cannot be deleted' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$)
  ) AS v(f, b, a)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8300-BACK: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

-- ── the 8170 texts ──
CREATE OR REPLACE FUNCTION public.mp_search_note(_q text, _found boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _w text := lower(btrim(regexp_replace(coalesce(_q, ''), '\s+', ' ', 'g'))); _d date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.mp_shop_open() OR char_length(_w) NOT BETWEEN 2 AND 40
     OR _w ~ '[@/]|[0-9]{6,}' OR public.mp_search_patterns(_w) IS NULL THEN RETURN; END IF;   -- no addresses, no phone numbers
  IF (SELECT count(*) FROM public.mp_searches x WHERE x.day = _d) >= 3000 THEN RETURN; END IF;
  INSERT INTO public.mp_searches AS x (day, word, times, hits) VALUES (_d, _w, 1, CASE WHEN _found THEN 1 ELSE 0 END)
  ON CONFLICT (day, word) DO UPDATE SET times = x.times + 1, hits = x.hits + CASE WHEN _found THEN 1 ELSE 0 END;
  DELETE FROM public.mp_searches WHERE day < _d - 90;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_search_note(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_search_note(text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_mp_photos_bulk(_ids uuid[], _patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _i uuid; _ok integer := 0; _failed jsonb := '[]';
BEGIN
  PERFORM public.mp_require_admin();
  IF coalesce(cardinality(_ids), 0) NOT BETWEEN 1 AND 200 OR _patch IS NULL OR _patch ?| ARRAY['title', 'description', 'tags'] THEN
    RAISE EXCEPTION 'MP-EDIT-008: choose 1 to 200 photos' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOREACH _i IN ARRAY _ids LOOP
    BEGIN
      IF _patch = '{"approve": true}'::jsonb THEN PERFORM public.admin_mp_photo_decide(_i, 'approve', NULL, false);
      ELSE PERFORM public.admin_mp_photo_edit(_i, _patch); END IF;
      _ok := _ok + 1;
    EXCEPTION WHEN OTHERS THEN
      _failed := _failed || jsonb_build_object('id', _i, 'why', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('done', _ok, 'failed', _failed);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos_bulk(uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos_bulk(uuid[], jsonb) TO authenticated;

-- ── the 8220 texts ──
DROP FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date);
CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review', _q text DEFAULT NULL, _sort text DEFAULT 'new', _category text DEFAULT NULL,
                                       _seller uuid DEFAULT NULL, _choice boolean DEFAULT false, _limit integer DEFAULT 500, _offset integer DEFAULT 0,
                                       _ids uuid[] DEFAULT NULL)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, status text, title text, description text,
               tags text[], price_std integer, price_ext integer, model_release boolean, property_release boolean,
               preview_key text, preview_w integer, preview_h integer, width integer, height integer,
               original_bytes bigint, dup_of uuid, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, pin boolean, loves bigint, sold bigint, orders_paid bigint, orders_refunded bigint,
               past_sales bigint, price_asked boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
  _no text := public.mp_photo_no(_w);
BEGIN
  PERFORM public.mp_require_admin();
  IF coalesce(_sort, 'new') NOT IN ('new', 'old', 'price_low', 'price_high', 'sold') THEN
    RAISE EXCEPTION 'MP-SHOP-002: unknown sort' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    WITH hit AS (
      SELECT p.id AS pid, row_number() OVER (ORDER BY
               CASE WHEN _sort = 'sold' THEN public.mp_sold_count(p.id) END DESC NULLS LAST,
               CASE WHEN _sort = 'price_low' THEN p.price_std END ASC NULLS LAST, CASE WHEN _sort = 'price_high' THEN p.price_std END DESC NULLS LAST,
               CASE WHEN _sort = 'old' THEN coalesce(p.ready_at, p.created_at) END ASC, coalesce(p.ready_at, p.created_at) DESC, p.id) AS o
        FROM public.mp_photos p LEFT JOIN public.profiles pr ON pr.id = p.seller_id
       WHERE CASE WHEN _ids IS NOT NULL THEN p.id = ANY (_ids)
                  ELSE (_status IS NULL OR p.status = _status OR (_status = 'other' AND p.status NOT IN ('review', 'live', 'hidden', 'rejected')))
                       AND public.mp_admin_photo_hit(p, pr.full_name, pr.custom_url, _no, _w, _category, _seller, _choice) END
       ORDER BY o LIMIT least(greatest(coalesce(_limit, 500), 1), 500) OFFSET greatest(coalesce(_offset, 0), 0)
    )
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, p.status, p.title, p.description, p.tags, p.price_std,
           p.price_ext, p.model_release, p.property_release, p.preview_key, p.preview_w, p.preview_h, p.width,
           p.height, p.original_bytes, p.dup_of, p.fail_code, p.review_note, p.created_at, p.ready_at, p.reviewed_at,
           p.price_std_usd, p.price_ext_usd, p.category, p.choice, p.pin,
           (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id), public.mp_sold_count(p.id),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status IN ('paid', 'released', 'refunded')),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status = 'refunded'),
           (SELECT count(*) FROM public.mp_past_sales x WHERE x.photo_id = p.id AND x.removed_at IS NULL),
           EXISTS (SELECT 1 FROM public.mp_price_asks a WHERE a.photo_id = p.id AND a.status = 'open')
      FROM hit h JOIN public.mp_photos p ON p.id = h.pid
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     ORDER BY h.o;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[]) TO authenticated;

DROP FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean, date, date);
CREATE FUNCTION public.admin_mp_photo_counts(_q text DEFAULT NULL, _category text DEFAULT NULL, _seller uuid DEFAULT NULL, _choice boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
BEGIN
  PERFORM public.mp_require_admin();
  RETURN (SELECT coalesce(jsonb_object_agg(x.k, x.n), '{}') FROM (
    SELECT CASE WHEN p.status IN ('review', 'live', 'hidden', 'rejected') THEN p.status ELSE 'other' END AS k, count(*) AS n
      FROM public.mp_photos p LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE public.mp_admin_photo_hit(p, pr.full_name, pr.custom_url, public.mp_photo_no(_w), _w, _category, _seller, _choice)
     GROUP BY 1) x);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean) TO authenticated;

-- ── what 8300 made ──
REVOKE ALL ON FUNCTION public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_category_counts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_collection_stats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_search_report(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_search_sold(uuid, text) FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date);
DROP FUNCTION public.admin_mp_category_counts();
DROP FUNCTION public.admin_mp_collection_stats();
DROP FUNCTION public.admin_mp_search_report(integer);
DROP FUNCTION public.mp_search_sold(uuid, text);
DROP TABLE public.mp_search_sold_refs;
ALTER TABLE public.mp_searches DROP COLUMN sales;

DO $post$
BEGIN
  IF to_regprocedure('public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[])') IS NULL
     OR to_regprocedure('public.admin_mp_photo_counts(text, text, uuid, boolean)') IS NULL
     OR position('MP-PAGE-020' IN pg_get_functiondef('public.mp_page_check(jsonb)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'MP-8300-BACK-POST: the rollback is not complete';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
