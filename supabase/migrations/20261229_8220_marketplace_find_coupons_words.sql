-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8220 · PHOTO MARKETPLACE — find by photo number, coupon list, words of the figures, button colours
-- (Owner, 29 Dec 2026: "Build everything").   Lanes: staging, production.   Needs 8170, 8180, 8190, 8210.
--
--   1  Photo number. A photo's number is the first 8 characters of its id, printed in the watermark (#27df5dbc).
--      mp_shop_find / admin_mp_find answer while somebody types: "#27" → photos with a small picture. The lists
--      (mp_shop_photos, admin_mp_photos) understand a number too.
--   2  Admin → Photos reads page by page (search, order, filters, true counts), not the newest 500 only.
--   3  Coupons: a benefit line for buyers, "show to buyers", and a list for one photo (mp_shop_coupons) that holds only
--      codes mp_coupon_pick accepts for it. The last day, the uses and the line can change; the % never does.
--   4  The words around the Love and Sold figures: changed at once, for the whole shop (admin_mp_figure_words).
--   5  look.buttons in the shop page: a colour for each kind of button.
--
-- Pages that are open while this is applied keep working: every changed function still takes the old arguments.
--
-- Rollback: supabase/rollback/20261229_8220_marketplace_find_coupons_words_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8220_marketplace_find_coupons_words.sql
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
  IF to_regprocedure('public.admin_mp_photos(text)') IS NULL OR to_regprocedure('public.mp_shop_figures(uuid[])') IS NULL THEN
    RAISE EXCEPTION 'MP-8220-PRE-001: 8170 or 8180 is not applied, or 8220 already is';
  END IF;
END
$pre$;

-- ── 1 · photo numbers ───────────────────────────────────────────────────────────────────────────────────────────
-- "#27df5", "27df5dbc" or a whole photo id → the characters to look for; NULL = these are words, not a number.
CREATE FUNCTION public.mp_photo_no(_q text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN w ~ '^#[0-9a-f]{1,8}$' THEN substr(w, 2)
              WHEN w ~ '^[0-9a-f]{8}$' AND w ~ '[0-9]' THEN w
              WHEN w ~ '^#?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN left(ltrim(w, '#'), 8) END
    FROM (SELECT lower(btrim(coalesce(_q, ''))) AS w) x
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_no(text) FROM PUBLIC, anon, authenticated;

-- How well a photo fits what is typed: 0 = its number starts so, 1 = the title starts so, 2 = title or name holds it,
-- 3 = the number holds it; NULL = no fit. `_w` = the typed words, lower case.
CREATE FUNCTION public.mp_photo_fit(_id uuid, _title text, _name text, _no text, _w text)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN _no IS NOT NULL THEN CASE WHEN starts_with(_id::text, _no) THEN 0 WHEN position(_no IN left(_id::text, 8)) > 0 THEN 3 END
              WHEN char_length(_w) < 2 THEN NULL
              WHEN _w ~ '^[0-9a-f]{3,8}$' AND _w ~ '[0-9]' AND starts_with(_id::text, _w) THEN 0
              WHEN starts_with(lower(_title), _w) THEN 1
              WHEN position(_w IN lower(_title)) > 0 OR position(_w IN lower(coalesce(_name, ''))) > 0 THEN 2 END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_fit(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- While a visitor types in the shop: photos on sale and photographers.
CREATE FUNCTION public.mp_shop_find(_q text, _limit integer DEFAULT 6)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
  _no text := public.mp_photo_no(_w);
  _n integer := least(greatest(coalesce(_limit, 6), 1), 12);
BEGIN
  PERFORM public.mp_shop_require_open();
  IF (_no IS NULL AND char_length(_w) < 2) OR public.mp_search_patterns(_w) IS NULL THEN
    RETURN jsonb_build_object('photos', '[]'::jsonb, 'people', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'photos', (SELECT coalesce(jsonb_agg(to_jsonb(x) - 'fit' ORDER BY x.fit, x.title, x.id), '[]') FROM (
        SELECT p.id, p.title, pr.full_name AS seller_name, p.preview_key, p.price_std, p.price_ext, p.price_std_usd, p.price_ext_usd,
               public.mp_photo_fit(p.id, p.title, NULL, _no, _w) AS fit
          FROM public.mp_photos p
          JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
          JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
         WHERE p.status = 'live' AND public.mp_photo_fit(p.id, p.title, NULL, _no, _w) IS NOT NULL
         ORDER BY fit, p.title, p.id LIMIT _n) x),
    'people', CASE WHEN _no IS NOT NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.photos DESC, x.name), '[]') FROM (
        SELECT pr.id, pr.full_name AS name, pr.custom_url AS handle, pr.avatar_url AS avatar, count(*) AS photos
          FROM public.mp_sellers s
          JOIN public.profiles pr ON pr.id = s.user_id AND NOT pr.is_suspended AND NOT pr.is_banned
          JOIN public.mp_photos p ON p.seller_id = s.user_id AND p.status = 'live'
         WHERE s.status = 'approved' AND (position(_w IN lower(pr.full_name)) > 0 OR starts_with(lower(coalesce(pr.custom_url, '')), ltrim(_w, '@')))
         GROUP BY pr.id ORDER BY count(*) DESC, pr.full_name LIMIT 3) x) END);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_find(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_find(text, integer) TO anon, authenticated;

-- One box in Admin: photos of every state, photographers, orders and coupons.
CREATE FUNCTION public.admin_mp_find(_q text, _limit integer DEFAULT 8)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
  _no text := public.mp_photo_no(_w);
  _n integer := least(greatest(coalesce(_limit, 8), 1), 20);
BEGIN
  PERFORM public.mp_require_admin();
  IF _no IS NULL AND char_length(_w) < 2 THEN
    RETURN jsonb_build_object('photos', '[]'::jsonb, 'people', '[]'::jsonb, 'orders', '[]'::jsonb, 'coupons', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object(
    'photos', (SELECT coalesce(jsonb_agg(to_jsonb(x) - 'fit' ORDER BY x.fit, x.title, x.id), '[]') FROM (
        SELECT p.id, p.title, pr.full_name AS seller_name, p.status, p.preview_key, p.price_std, p.price_ext, p.price_std_usd, p.price_ext_usd,
               public.mp_photo_fit(p.id, p.title, pr.full_name, _no, _w) AS fit
          FROM public.mp_photos p LEFT JOIN public.profiles pr ON pr.id = p.seller_id
         WHERE public.mp_photo_fit(p.id, p.title, pr.full_name, _no, _w) IS NOT NULL
         ORDER BY fit, p.title, p.id LIMIT _n) x),
    'people', CASE WHEN left(_w, 1) = '#' THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name), '[]') FROM (
        SELECT s.user_id AS id, pr.full_name AS name, pr.custom_url AS handle, pr.avatar_url AS avatar, s.status
          FROM public.mp_sellers s LEFT JOIN public.profiles pr ON pr.id = s.user_id
         WHERE position(_w IN lower(concat_ws(' ', pr.full_name, s.legal_name))) > 0 OR starts_with(lower(coalesce(pr.custom_url, '')), ltrim(_w, '@'))
         ORDER BY pr.full_name LIMIT 5) x) END,
    'orders', CASE WHEN left(_w, 1) = '#' OR char_length(_w) < 4 THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]') FROM (
        SELECT o.id, o.title, o.status, o.licence_no, o.created_at, b.full_name AS buyer_name
          FROM public.mp_orders o LEFT JOIN public.profiles b ON b.id = o.buyer_id
         WHERE starts_with(o.id::text, _w) OR position(_w IN lower(concat_ws(' ', o.licence_no, o.gateway_order_id, o.gateway_payment_id, b.full_name))) > 0
         ORDER BY o.created_at DESC LIMIT 5) x) END,
    'coupons', CASE WHEN left(_w, 1) = '#' THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.code), '[]') FROM (
        SELECT c.id, c.code, c.pct, (c.ended_at IS NULL AND c.ends_at > now()) AS open
          FROM public.mp_coupons c WHERE position(upper(_w) IN c.code) > 0 ORDER BY c.code LIMIT 5) x) END);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_find(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_find(text, integer) TO authenticated;

-- ── 2 · Admin → Photos, page by page ────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_admin_photo_hit(_p public.mp_photos, _name text, _handle text, _no text, _w text, _category text, _seller uuid, _choice boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT (_seller IS NULL OR _p.seller_id = _seller)
     AND (_category IS NULL OR (_category = '-' AND _p.category IS NULL) OR _p.category = _category)
     AND (NOT coalesce(_choice, false) OR _p.choice)
     AND (_w = '' OR CASE WHEN _no IS NOT NULL THEN position(_no IN left(_p.id::text, 8)) > 0
                          ELSE position(_w IN lower(concat_ws(' ', _p.title, array_to_string(_p.tags, ' '), _name, _handle))) > 0
                               OR (_w ~ '^[0-9a-f]{3,8}$' AND starts_with(_p.id::text, _w)) END)
$fn$;
REVOKE ALL ON FUNCTION public.mp_admin_photo_hit(public.mp_photos, text, text, text, text, text, uuid, boolean) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.admin_mp_photos(text);
-- _status: one state, 'other' (on the way, failed, removed) or NULL = all. _ids: exactly these photos, whatever their state.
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

-- How many photos each tab holds for the same search and filters: {"review": 2, "live": 640, …, "other": 1}.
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

-- ── 3 · coupons that buyers can see ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_coupons
  ADD COLUMN offer  text    CHECK (offer IS NULL OR char_length(offer) <= 80),
  ADD COLUMN listed boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.mp_coupons.offer IS 'The benefit in a few words, shown to buyers beside the code (8220).';
COMMENT ON COLUMN public.mp_coupons.listed IS 'Shown to buyers on the photo page (8220). false = only somebody who knows the code can use it.';

-- The codes a buyer can really use on this photo. One rule for "is it valid": mp_coupon_pick.
CREATE FUNCTION public.mp_shop_coupons(_photo uuid, _currency text DEFAULT 'inr')
RETURNS TABLE (code text, pct integer, offer text, ends_at timestamptz)
LANGUAGE plpgsql
VOLATILE   -- mp_coupon_pick locks the coupon row; the API runs a STABLE function in a read-only transaction, where that fails
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _seller uuid; _pct numeric; _r record;
BEGIN
  PERFORM public.mp_shop_require_open();
  SELECT p.seller_id, coalesce(s.own_commission, CASE WHEN _currency = 'usd' THEN t.commission_pct_usd ELSE t.commission_pct END) INTO _seller, _pct
    FROM public.mp_photos p JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved' CROSS JOIN public.mp_settings t
   WHERE p.id = _photo AND p.status = 'live' AND t.id;
  IF _seller IS NULL THEN RETURN; END IF;
  FOR _r IN SELECT c.code, c.pct, c.offer, c.ends_at FROM public.mp_coupons c
              JOIN public.mp_coupon_sellers cs ON cs.coupon_id = c.id AND cs.seller_id = _seller AND cs.accepted
             WHERE c.listed AND c.ended_at IS NULL AND now() >= c.starts_at AND now() < c.ends_at
             ORDER BY c.pct DESC, c.ends_at, c.code LIMIT 20 LOOP
    BEGIN
      PERFORM public.mp_coupon_pick(_r.code, _seller, _pct);
      code := _r.code; pct := _r.pct; offer := _r.offer; ends_at := _r.ends_at;
      RETURN NEXT;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;                -- used up, or too large for this photographer now
    END;
  END LOOP;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_coupons(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_coupons(uuid, text) TO anon, authenticated;

DROP FUNCTION public.admin_mp_coupons();
CREATE FUNCTION public.admin_mp_coupons()
RETURNS TABLE (id uuid, code text, pct integer, starts_at timestamptz, ends_at timestamptz, max_uses integer, note text,
               ended_at timestamptz, created_at timestamptz, accepted bigint, declined bigint, uses bigint, offer text, listed boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT c.id, c.code, c.pct, c.starts_at, c.ends_at, c.max_uses, c.note, c.ended_at, c.created_at,
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND cs.accepted),
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND NOT cs.accepted),
           (SELECT count(*) FROM public.mp_orders o WHERE o.coupon_id = c.id AND o.status IN ('paid', 'released')), c.offer, c.listed
      FROM public.mp_coupons c
     ORDER BY c.created_at DESC
     LIMIT 200;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupons() TO authenticated;

-- What may change on a coupon that runs: offer, listed, ends_at, max_uses. Never the code or the %: photographers said yes to those.
CREATE FUNCTION public.admin_mp_coupon_set(_coupon uuid, _patch jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _c public.mp_coupons; _offer text; _ends timestamptz; _max integer; _listed boolean;
BEGIN
  IF jsonb_typeof(_patch) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(_patch) k WHERE k NOT IN ('offer', 'listed', 'ends_at', 'max_uses')) THEN
    RAISE EXCEPTION 'MP-COUPON-017: this cannot be changed on a coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _c FROM public.mp_coupons c WHERE c.id = _coupon AND c.ended_at IS NULL FOR UPDATE;
  IF _c.id IS NULL THEN RAISE EXCEPTION 'MP-COUPON-016: no open coupon with that id' USING ERRCODE = 'no_data_found'; END IF;
  _offer := CASE WHEN _patch ? 'offer' THEN nullif(btrim(coalesce(_patch ->> 'offer', '')), '') ELSE _c.offer END;
  _listed := CASE WHEN _patch ? 'listed' THEN coalesce((_patch ->> 'listed')::boolean, true) ELSE _c.listed END;
  _ends := CASE WHEN _patch ? 'ends_at' THEN (_patch ->> 'ends_at')::timestamptz ELSE _c.ends_at END;
  _max := CASE WHEN _patch ? 'max_uses' THEN (_patch ->> 'max_uses')::integer ELSE _c.max_uses END;
  IF char_length(_offer) > 80 THEN RAISE EXCEPTION 'MP-COUPON-018: the line for buyers is at most 80 letters' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _patch ? 'ends_at' AND (_ends IS NULL OR _ends <= now() OR _ends <= _c.starts_at OR _ends > _c.starts_at + interval '731 days') THEN
    RAISE EXCEPTION 'MP-COUPON-013: the last day must be today or later' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _max IS NOT NULL AND (_max < 1 OR _max > 100000) THEN
    RAISE EXCEPTION 'MP-COUPON-014: uses must be 1 to 100000, or empty for no limit' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_coupons c SET offer = _offer, listed = _listed, ends_at = _ends, max_uses = _max WHERE c.id = _coupon;
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'coupon_change', NULL, jsonb_build_object('coupon', _coupon, 'code', _c.code, 'change', _patch));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_set(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupon_set(uuid, jsonb) TO authenticated;

-- ── 4 · the words around our figures ────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_page ADD COLUMN figure_words jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(figure_words) = 'object');
COMMENT ON COLUMN public.mp_page.figure_words IS
  'Words around the Love and Sold figures our team gives (8220): name in Admin, before, after. Live at once, not part of the draft.';

CREATE FUNCTION public.admin_mp_figure_words(_words jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _new jsonb; _old jsonb;
BEGIN
  IF jsonb_typeof(_words) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(_words) w WHERE w.key NOT IN ('loveName', 'lovePre', 'lovePost', 'soldName', 'soldPre', 'soldPost')
                   OR jsonb_typeof(w.value) <> 'string' OR char_length(w.value #>> '{}') > 60) THEN
    RAISE EXCEPTION 'MP-PAGE-011: these words are too long (60 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _words = '{}' THEN RETURN (SELECT g.figure_words FROM public.mp_page g WHERE g.id); END IF;          -- only reading them
  SELECT g.figure_words INTO _old FROM public.mp_page g WHERE g.id FOR UPDATE;
  UPDATE public.mp_page g SET figure_words = g.figure_words || _words WHERE g.id RETURNING g.figure_words INTO _new;
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'figure_words', NULL, jsonb_build_object('old', _old, 'new', _new));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_figure_words(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_figure_words(jsonb) TO authenticated;

-- ── 5 · small changes in functions that stay as they are ────────────────────────────────────────────────────────
-- Each old text must be there exactly once; otherwise nothing is applied.
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    -- the shop's list understands a photo number
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$  _pats text[];$a$, $b$  _pats text[];
  _no text := public.mp_photo_no(_q);                                -- 8220$b$),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$  _pats := public.mp_search_patterns(_q);$a$, $b$  _pats := CASE WHEN _no IS NULL THEN public.mp_search_patterns(_q) ELSE '{}' END;$b$),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$       AND concat_ws(' ', p.title,$a$, $b$       AND (_no IS NULL OR position(_no IN left(p.id::text, 8)) > 0)
       AND concat_ws(' ', p.title,$b$),
    -- the visitor's page carries the words of the figures
    ('public.mp_shop_page()', $a$'version', _v, 'page', (_d #- $a$, $b$'version', _v, 'figureWords', (SELECT g.figure_words FROM public.mp_page g WHERE g.id), 'page', (_d #- $b$),
    -- a colour for each kind of button
    ('public.mp_page_check(jsonb)', $a$    RAISE EXCEPTION 'MP-PAGE-006: the button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$, $b$    RAISE EXCEPTION 'MP-PAGE-006: the button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(coalesce(_d #> '{look,buttons}', '{}')) <> 'object' OR EXISTS (   -- 8220; '' = the button colour above
       SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(_d #> '{look,buttons}') = 'object' THEN _d #> '{look,buttons}' ELSE '{}' END) b
        WHERE b.key NOT IN ('buy', 'cart', 'apply', 'coupon') OR jsonb_typeof(b.value) <> 'string' OR (b.value #>> '{}') !~ '^(|#[0-9a-fA-F]{6})$') THEN
    RAISE EXCEPTION 'MP-PAGE-006: a button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$),
    -- the benefit line and "show to buyers" of a new coupon come from admin_mp_coupon_set right after; Razorpay takes ₹1 at least
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  -- in the apps the store sells fixed price steps$a$,
     $b$  IF _c.id IS NOT NULL AND _channel = 'web' AND _currency = 'inr' AND _due < 100 THEN   -- 8220: Razorpay takes no less than ₹1
    RAISE EXCEPTION 'MP-ORDER-010: add one more photo to use this coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- in the apps the store sells fixed price steps$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8220-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.admin_mp_find(text,integer)', 'EXECUTE') OR has_function_privilege('anon', 'public.admin_mp_figure_words(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_coupon_pick(text,uuid,numeric)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_coupons(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8220-POST-001: somebody can call what they should not';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
