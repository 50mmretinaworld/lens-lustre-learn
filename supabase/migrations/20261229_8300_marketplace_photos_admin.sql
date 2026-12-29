-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8300 · PHOTO MARKETPLACE — Admin: Photos, Categories, Collections, Search (unit I of the works, Owner 29 Dec 2026)
-- Lanes: staging, production.   Needs 8170, 8220, 8230, 8240. Works with or without 8340 (views of a collection).
--
--   1  Photos (items 19, 26, 55). The list and the tab counts take a range of upload days (_from, _to, India time).
--      admin_mp_photo_ids answers the ids of ALL photos that fit the tab, search and filters ("Choose all 1,284"),
--      5000 at most. admin_mp_photos_bulk also turns down (with the reason, only what may be turned down) and answers
--      `before`: the earlier category, Editor's choice, first place and state of each changed photo, so the page can
--      put them back (Undo). Still 200 photos per call: the page sends safe chunks.
--   2  Categories (items 46, 63). A name needs a letter. A category that photos carry (any state but removed) cannot
--      leave the page: mp_page_check refuses it for the draft and for Publish. admin_mp_category_counts gives the
--      true number of photos of each category (the shop's count holds photos on sale only).
--   3  Collections (item 48). admin_mp_collection_stats: views (the views of its photos' pages, mp_photo_view_days of
--      8340; NULL before 8340) and licences sold of its photos (mp_sold_count).
--   4  Search (item 62). admin_mp_search_report(7 | 30 | NULL = all time): the most searched words with the count, the
--      count of the time before (trend) and the sales after the search; and the words that found nothing.
--      NEW, stored from now on, the least possible: mp_searches.sales (a number per word and day) and
--      mp_search_sold_refs (an order or checkout id, kept 2 days only, so one payment is counted once; no word, no
--      person). mp_search_sold(ref, word) is called by the buyer's own page after a paid order when that page searched
--      the word in the 3 hours before. Nothing about who searched is stored.
--      mp_search_note keeps "All time" whole: after 90 days the days of a word are added into one row per month.
--
-- Pages that are open while this is applied keep working: every changed function still takes the old arguments.
--
-- Rollback: supabase/rollback/20261229_8300_marketplace_photos_admin_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8300_marketplace_photos_admin.sql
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
  IF to_regprocedure('public.admin_mp_photo_counts(text, text, uuid, boolean)') IS NULL OR to_regclass('public.mp_checkouts') IS NULL THEN
    RAISE EXCEPTION 'MP-8300-PRE-001: 8220 or 8240 is not applied, or 8300 already is';
  END IF;
  IF to_regprocedure('public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8300-PRE-002: already applied — roll back first';
  END IF;
  -- made again below from their 8170 text: refuse when somebody changed them since
  IF position('DELETE FROM public.mp_searches WHERE day < _d - 90;' IN pg_get_functiondef('public.mp_search_note(text, boolean)'::regprocedure)) = 0
     OR position('RETURN jsonb_build_object(''done'', _ok, ''failed'', _failed);' IN pg_get_functiondef('public.admin_mp_photos_bulk(uuid[], jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'MP-8300-PRE-003: mp_search_note or admin_mp_photos_bulk is not the 8170 text any more — merge by hand';
  END IF;
END
$pre$;

-- ── 1 · Admin → Photos: a range of upload days, all ids, bulk with turn down and the earlier values ────────────────
DROP FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[]);
-- _status: one state, 'other' (on the way, failed, removed) or NULL = all. _ids: exactly these photos, whatever their state.
-- _from/_to: the upload day (India time), both ends included; NULL = no end.
CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review', _q text DEFAULT NULL, _sort text DEFAULT 'new', _category text DEFAULT NULL,
                                       _seller uuid DEFAULT NULL, _choice boolean DEFAULT false, _limit integer DEFAULT 500, _offset integer DEFAULT 0,
                                       _ids uuid[] DEFAULT NULL, _from date DEFAULT NULL, _to date DEFAULT NULL)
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
                       AND public.mp_admin_photo_hit(p, pr.full_name, pr.custom_url, _no, _w, _category, _seller, _choice)
                       AND (_from IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date >= _from)          -- 8300
                       AND (_to IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date <= _to) END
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
REVOKE ALL ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) TO authenticated;

DROP FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean);
-- How many photos each tab holds for the same search and filters: {"review": 2, "live": 640, …, "other": 1}.
CREATE FUNCTION public.admin_mp_photo_counts(_q text DEFAULT NULL, _category text DEFAULT NULL, _seller uuid DEFAULT NULL, _choice boolean DEFAULT false,
                                             _from date DEFAULT NULL, _to date DEFAULT NULL)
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
       AND (_from IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date >= _from)                       -- 8300
       AND (_to IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date <= _to)
     GROUP BY 1) x);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean, date, date) TO authenticated;

-- "Choose all 1,284": the ids of every photo of the tab that fits the search and filters (5000 at most), newest first.
CREATE FUNCTION public.admin_mp_photo_ids(_status text, _q text DEFAULT NULL, _category text DEFAULT NULL, _seller uuid DEFAULT NULL,
                                          _choice boolean DEFAULT false, _from date DEFAULT NULL, _to date DEFAULT NULL)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
BEGIN
  PERFORM public.mp_require_admin();
  RETURN ARRAY(
    SELECT p.id FROM public.mp_photos p LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE (_status IS NULL OR p.status = _status OR (_status = 'other' AND p.status NOT IN ('review', 'live', 'hidden', 'rejected')))
       AND public.mp_admin_photo_hit(p, pr.full_name, pr.custom_url, public.mp_photo_no(_w), _w, _category, _seller, _choice)
       AND (_from IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date >= _from)
       AND (_to IS NULL OR (p.created_at AT TIME ZONE 'Asia/Kolkata')::date <= _to)
     ORDER BY coalesce(p.ready_at, p.created_at) DESC, p.id
     LIMIT 5000);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_ids(text, text, text, uuid, boolean, date, date) TO authenticated;

-- many photos at once: _patch as admin_mp_photo_edit without words, {"approve": true} or {"reject": "<reason>"}.
-- One that fails does not stop the others. `before`: the earlier values of every photo that changed (for Undo).
CREATE OR REPLACE FUNCTION public.admin_mp_photos_bulk(_ids uuid[], _patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _i uuid; _ok integer := 0; _failed jsonb := '[]'; _before jsonb := '[]'; _was jsonb; _reason text;
BEGIN
  PERFORM public.mp_require_admin();
  IF coalesce(cardinality(_ids), 0) NOT BETWEEN 1 AND 200 OR _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch ?| ARRAY['title', 'description', 'tags'] THEN
    RAISE EXCEPTION 'MP-EDIT-008: choose 1 to 200 photos' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _patch ? 'reject' THEN                                          -- 8300: turn down, with the reason the photographer sees
    _reason := nullif(btrim(coalesce(_patch ->> 'reject', '')), '');
    IF _reason IS NULL OR char_length(_reason) > 500 OR (SELECT count(*) FROM jsonb_object_keys(_patch)) <> 1 THEN
      RAISE EXCEPTION 'MP-EDIT-009: write the reason (500 letters at most)' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;
  FOREACH _i IN ARRAY _ids LOOP
    BEGIN
      SELECT jsonb_build_object('id', p.id, 'category', p.category, 'choice', p.choice, 'pin', p.pin, 'status', p.status)
        INTO _was FROM public.mp_photos p WHERE p.id = _i;
      IF _patch = '{"approve": true}'::jsonb THEN PERFORM public.admin_mp_photo_decide(_i, 'approve', NULL, false);
      ELSIF _reason IS NOT NULL THEN PERFORM public.admin_mp_photo_decide(_i, 'reject', _reason, false);
      ELSE PERFORM public.admin_mp_photo_edit(_i, _patch); END IF;
      _ok := _ok + 1;
      IF _was IS NOT NULL THEN _before := _before || jsonb_build_array(_was); END IF;
    EXCEPTION WHEN OTHERS THEN
      _failed := _failed || jsonb_build_object('id', _i, 'why', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('done', _ok, 'failed', _failed, 'before', _before);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos_bulk(uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos_bulk(uuid[], jsonb) TO authenticated;

-- ── 2 · categories: a name needs a letter; a category that photos carry stays ─────────────────────────────────────
-- the true number of photos of each category, every state but removed: {"wildlife": 42, …}
CREATE FUNCTION public.admin_mp_category_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN (SELECT coalesce(jsonb_object_agg(x.category, x.n), '{}') FROM (
    SELECT p.category, count(*) AS n FROM public.mp_photos p WHERE p.category IS NOT NULL AND p.status <> 'removed' GROUP BY p.category) x);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_category_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_category_counts() TO authenticated;

DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    -- a name needs a letter: an English letter, or any letter of another script (a character outside plain ASCII)
    ('public.mp_page_check(jsonb)', $a$                    OR char_length(btrim(coalesce(c ->> 'name', ''))) NOT BETWEEN 1 AND 40)$a$,
     $b$                    OR char_length(btrim(coalesce(c ->> 'name', ''))) NOT BETWEEN 1 AND 40
                    OR NOT (coalesce(c ->> 'name', '') ~ '[A-Za-z]' OR octet_length(coalesce(c ->> 'name', '')) > char_length(coalesce(c ->> 'name', ''))))   -- 8300$b$),
    -- a published category that photos carry cannot leave the page (the draft, and so Publish)
    ('public.mp_page_check(jsonb)', $a$    RAISE EXCEPTION 'MP-PAGE-007: every category needs its own name (1 to 40 letters), 60 categories at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$, $b$    RAISE EXCEPTION 'MP-PAGE-007: every category needs its own name (1 to 40 letters), 60 categories at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_page g, jsonb_array_elements(coalesce(g.live -> 'cats', '[]')) l                -- 8300
              WHERE g.id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(_d -> 'cats', '[]')) c WHERE c ->> 'id' = l ->> 'id')
                AND EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.category = l ->> 'id' AND p.status <> 'removed')) THEN
    RAISE EXCEPTION 'MP-PAGE-020: a category that photos carry cannot be deleted' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8300-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

-- ── 3 · collections: views and sales ────────────────────────────────────────────────────────────────────────────
-- {"<collection id>": {"views": 320, "sold": 5}}. views = the page views of its photos (8340); NULL before 8340.
CREATE FUNCTION public.admin_mp_collection_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  IF to_regclass('public.mp_photo_view_days') IS NULL THEN
    RETURN (SELECT coalesce(jsonb_object_agg(c.id, jsonb_build_object('views', NULL,
              'sold', (SELECT coalesce(sum(public.mp_sold_count(cp.photo_id)), 0) FROM public.mp_collection_photos cp WHERE cp.collection_id = c.id))), '{}')
              FROM public.mp_collections c);
  END IF;
  RETURN (SELECT coalesce(jsonb_object_agg(c.id, jsonb_build_object(
            'views', (SELECT coalesce(sum(v.views), 0) FROM public.mp_collection_photos cp JOIN public.mp_photo_view_days v ON v.photo_id = cp.photo_id
                       WHERE cp.collection_id = c.id),
            'sold', (SELECT coalesce(sum(public.mp_sold_count(cp.photo_id)), 0) FROM public.mp_collection_photos cp WHERE cp.collection_id = c.id))), '{}')
            FROM public.mp_collections c);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collection_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collection_stats() TO authenticated;

-- ── 4 · search: sales after a search, "All time", the report ─────────────────────────────────────────────────────
ALTER TABLE public.mp_searches ADD COLUMN sales integer NOT NULL DEFAULT 0 CHECK (sales >= 0);
COMMENT ON COLUMN public.mp_searches.sales IS 'Photo Marketplace (8300): licences paid within 3 hours after this word was searched on the same page. Never who.';

CREATE TABLE public.mp_search_sold_refs (
  ref uuid        PRIMARY KEY,                 -- an order or checkout id: counted once
  at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mp_search_sold_refs IS
  'Photo Marketplace (8300): payments already counted as a sale after a search. Kept 2 days, no word, no person. Written only by mp_search_sold().';
ALTER TABLE public.mp_search_sold_refs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_search_sold_refs FROM PUBLIC, anon, authenticated;

-- a signed-in member searched a word (the word only, never who)
CREATE OR REPLACE FUNCTION public.mp_search_note(_q text, _found boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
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
  -- 8300: after 90 days the days of a word are added into one row per month (day = the 1st), so "All time" stays whole
  INSERT INTO public.mp_searches AS x (day, word, times, hits, sales)
  SELECT date_trunc('month', o.day)::date, o.word, sum(o.times), sum(o.hits), sum(o.sales)
    FROM public.mp_searches o WHERE o.day < _d - 90 AND o.day <> date_trunc('month', o.day)::date
   GROUP BY 1, 2
  ON CONFLICT (day, word) DO UPDATE SET times = x.times + excluded.times, hits = x.hits + excluded.hits, sales = x.sales + excluded.sales;
  DELETE FROM public.mp_searches o WHERE o.day < _d - 90 AND o.day <> date_trunc('month', o.day)::date;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_search_note(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_search_note(text, boolean) TO authenticated;

-- The buyer's page paid an order (_ref: the order or the checkout) within 3 hours after it searched _word: one sale per
-- photo of it for that word. Only the buyer's own paid orders; each payment once; the word must have found photos today
-- or yesterday. Answers how many sales were added.
CREATE FUNCTION public.mp_search_sold(_ref uuid, _word text)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _w text := lower(btrim(regexp_replace(coalesce(_word, ''), '\s+', ' ', 'g')));
  _t date := (now() AT TIME ZONE 'Asia/Kolkata')::date; _n integer; _day date;
BEGIN
  IF _uid IS NULL OR _ref IS NULL OR char_length(_w) NOT BETWEEN 2 AND 40 THEN RETURN 0; END IF;
  SELECT (SELECT count(*) FROM public.mp_orders o WHERE o.id = _ref AND o.buyer_id = _uid AND o.status IN ('paid', 'released') AND o.paid_at > now() - interval '3 hours')
       + (SELECT count(*) FROM public.mp_orders o WHERE o.checkout_id = _ref AND o.buyer_id = _uid AND o.status IN ('paid', 'released') AND o.paid_at > now() - interval '3 hours')
    INTO _n;
  IF _n = 0 THEN RETURN 0; END IF;
  SELECT max(x.day) INTO _day FROM public.mp_searches x WHERE x.word = _w AND x.day >= _t - 1 AND x.hits > 0;
  IF _day IS NULL THEN RETURN 0; END IF;
  DELETE FROM public.mp_search_sold_refs r WHERE r.at < now() - interval '2 days';
  INSERT INTO public.mp_search_sold_refs (ref) VALUES (_ref) ON CONFLICT (ref) DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  UPDATE public.mp_searches x SET sales = x.sales + _n WHERE x.day = _day AND x.word = _w;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_search_sold(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_search_sold(uuid, text) TO authenticated;

-- Admin → Search: _days 7 or 30, NULL = all time. top: words that found photos, most searched first (times, before =
-- the same number of days before them, NULL for all time; sales). nothing: words that found nothing. 20 of each.
CREATE FUNCTION public.admin_mp_search_report(_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _t date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM public.mp_require_admin();
  IF _days IS NOT NULL AND _days NOT IN (7, 30) THEN
    RAISE EXCEPTION 'MP-SEARCH-001: 7 days, 30 days or all time' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN (
    WITH w AS (
      SELECT x.word,
             coalesce(sum(x.times) FILTER (WHERE _days IS NULL OR x.day > _t - _days), 0) AS times,
             coalesce(sum(x.hits) FILTER (WHERE _days IS NULL OR x.day > _t - _days), 0) AS hits,
             coalesce(sum(x.sales) FILTER (WHERE _days IS NULL OR x.day > _t - _days), 0) AS sales,
             CASE WHEN _days IS NOT NULL THEN coalesce(sum(x.times) FILTER (WHERE x.day <= _t - _days), 0) END AS before
        FROM public.mp_searches x
       WHERE _days IS NULL OR x.day > _t - 2 * _days
       GROUP BY x.word
    )
    SELECT jsonb_build_object(
      'since', (SELECT min(x.day) FROM public.mp_searches x),
      'top', coalesce((SELECT jsonb_agg(jsonb_build_object('word', t.word, 'times', t.times, 'before', t.before, 'sales', t.sales) ORDER BY t.times DESC, t.word)
                         FROM (SELECT * FROM w WHERE w.times > 0 AND w.hits > 0 ORDER BY w.times DESC, w.word LIMIT 20) t), '[]'),
      'nothing', coalesce((SELECT jsonb_agg(jsonb_build_object('word', t.word, 'times', t.times) ORDER BY t.times DESC, t.word)
                             FROM (SELECT * FROM w WHERE w.times > 0 AND w.hits = 0 ORDER BY w.times DESC, w.word LIMIT 20) t), '[]')));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_search_report(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_search_report(integer) TO authenticated;

DO $post$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['admin_mp_photos(text,text,text,text,uuid,boolean,integer,integer,uuid[],date,date)', 'admin_mp_photo_counts(text,text,uuid,boolean,date,date)',
                            'admin_mp_photo_ids(text,text,text,uuid,boolean,date,date)', 'admin_mp_photos_bulk(uuid[],jsonb)', 'admin_mp_category_counts()',
                            'admin_mp_collection_stats()', 'admin_mp_search_report(integer)', 'mp_search_sold(uuid,text)', 'mp_search_note(text,boolean)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8300-POST-001: who may call % is wrong', _t;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.mp_search_sold_refs', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8300-POST-002: members could read mp_search_sold_refs';
  END IF;
  -- the published page passes the new check (a category name without a letter would stop the apply here)
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
