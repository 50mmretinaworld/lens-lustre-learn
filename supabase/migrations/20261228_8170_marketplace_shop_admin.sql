-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261228_8170 · PHOTO MARKETPLACE — hearts, categories, search and the admin's tools (design approved 28 Dec 2026).
-- Lanes: staging, production.  Needs 8160 (the page), 8120 (filters, collections), 8110 / 8080 / 8050 / 8040.
--
--   PHOTOS     mp_photos + category (a category id of the page), choice (Editor's choice), pin (first place); new state
--              `hidden` (an admin takes it off the shop and can put it back; bought licences keep working).
--   HEARTS     mp_photo_loves: one row per member per photo. The number is always counted from the rows.
--   SOLD       counted from paid orders (refunded ones fall away) + mp_past_sales: real sales made outside the site,
--              each with buyer, date, amount and a bill number that is used once. Every entry is in mp_audit.
--   SEARCH     every word must be found; "words that mean the same" and blocked words come from the page;
--              mp_searches keeps words per day (never who searched) so admins see what found nothing.
--   PICTURE    mp_shop_by_picture: the browser sends a fingerprint, colours and shape, never the picture.
--   SELLERS    mp_sellers + star, cover, own_commission, own_limit (new sales only; an order keeps its commission).
--   LICENCES   an order keeps the licence words it was sold with (mp_orders.licence_words).
--   PRICES     admin_mp_price_ask → the photographer says yes or no; only a yes changes the price.
--   E-MAIL     the buyer gets one after paying, and again when an admin presses "Send link again".
--
-- Rollback: supabase/rollback/20261228_8170_marketplace_shop_admin_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8170_marketplace_shop_admin.sql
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
  IF to_regprocedure('public.mp_may(text)') IS NULL OR to_regprocedure('public.mp_shop_similar(uuid, integer)') IS NULL THEN
    RAISE EXCEPTION 'MP-8170-PRE-001: 20261228_8160 or 20261226_8120 is not applied';
  END IF;
  IF to_regclass('public.mp_photo_loves') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8170-PRE-002: already applied — roll back first';
  END IF;
  IF to_regprocedure('public.enqueue_email(text, jsonb)') IS NULL
     OR to_regprocedure('public.notification_centre_emit(text, uuid, uuid, uuid, text, text, text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8170-PRE-003: the e-mail queue or the notification centre is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.mp_photos'::regclass AND conname = 'mp_photos_status_check') THEN
    RAISE EXCEPTION 'MP-8170-PRE-004: mp_photos_status_check is not as 8010 made it';
  END IF;
END
$pre$;

-- ── 1 · photos and sellers ──────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_photos
  ADD COLUMN category text CONSTRAINT mp_photos_category_form CHECK (category IS NULL OR category ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD COLUMN choice boolean NOT NULL DEFAULT false,
  ADD COLUMN pin boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT mp_photos_status_check,
  ADD CONSTRAINT mp_photos_status_check
    CHECK (status IN ('uploading', 'queued', 'processing', 'review', 'live', 'hidden', 'rejected', 'failed', 'removed'));
-- P28: mp_photos · the photos on sale of one category.
CREATE INDEX mp_photos_category_idx ON public.mp_photos (category, reviewed_at DESC) WHERE status = 'live';

ALTER TABLE public.mp_sellers
  ADD COLUMN star boolean NOT NULL DEFAULT false,
  ADD COLUMN cover text CHECK (cover IS NULL OR cover ~ '^(market/preview/[0-9a-f-]{36}\.webp|https://[^\s"''<>\\]{1,560})$'),
  ADD COLUMN own_commission numeric(5,2) CHECK (own_commission IS NULL OR own_commission BETWEEN 0 AND 50),
  ADD COLUMN own_limit integer CHECK (own_limit IS NULL OR own_limit BETWEEN 1 AND 1000);
COMMENT ON COLUMN public.mp_sellers.own_commission IS '20261228_8170: this photographer''s own commission % (₹ and $); NULL = the normal one. New orders only.';

ALTER TABLE public.mp_collections ADD COLUMN position integer NOT NULL DEFAULT 0;
ALTER TABLE public.mp_orders ADD COLUMN licence_words jsonb;
COMMENT ON COLUMN public.mp_orders.licence_words IS '20261228_8170: the licence name and rules shown when this order was made. NULL = the standard text of that day.';

-- a new photo gets the first category that its topics or title name; an admin (or the photographer, before review) can change it
CREATE FUNCTION public.mp_guess_category(_tags text[], _title text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT c.v ->> 'id'
    FROM public.mp_page g, jsonb_array_elements(coalesce(g.live -> 'cats', '[]')) WITH ORDINALITY AS c(v, n)
   WHERE g.id AND (c.v ->> 'id' = ANY (_tags) OR lower(c.v ->> 'name') = ANY (_tags) OR replace(c.v ->> 'id', '-', ' ') = ANY (_tags)
                   OR position(' ' || lower(c.v ->> 'name') || ' ' IN ' ' || lower(coalesce(_title, '')) || ' ') > 0)
   ORDER BY c.n LIMIT 1
$fn$;
REVOKE ALL ON FUNCTION public.mp_guess_category(text[], text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.tg_mp_photos_category()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NEW.category IS NULL THEN NEW.category := public.mp_guess_category(NEW.tags, NEW.title); END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_photos_category() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_photos_category BEFORE INSERT ON public.mp_photos
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_photos_category();
UPDATE public.mp_photos SET category = public.mp_guess_category(tags, title) WHERE category IS NULL;

-- ── 2 · hearts, past sales, searches, price questions ───────────────────────────────────────────────────────────
CREATE TABLE public.mp_photo_loves (
  photo_id uuid        NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  user_id  uuid        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, user_id)
);
COMMENT ON TABLE public.mp_photo_loves IS 'Photo Marketplace (20261228_8170): one heart per member per photo. Written only by mp_photo_love().';
-- P28: mp_photo_loves · FK index · a member's hearts (account deletion).
CREATE INDEX mp_photo_loves_user_idx ON public.mp_photo_loves (user_id);
ALTER TABLE public.mp_photo_loves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photo_loves FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_past_sales (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id     uuid        NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  buyer        text        NOT NULL CHECK (char_length(buyer) BETWEEN 2 AND 60),
  sold_on      date        NOT NULL,
  currency     text        NOT NULL CHECK (currency IN ('inr', 'usd')),
  amount_minor bigint      NOT NULL CHECK (amount_minor > 0),
  bill_no      text        NOT NULL CHECK (char_length(bill_no) BETWEEN 2 AND 40),
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid,
  removed_at   timestamptz,
  removed_by   uuid
);
COMMENT ON TABLE public.mp_past_sales IS
  'Photo Marketplace (20261228_8170): real sales of a photo made outside the site, entered by an admin with their bill number. A removed one stays here, uncounted.';
-- P28: mp_past_sales · a handful · one bill counts once.
CREATE UNIQUE INDEX mp_past_sales_bill_uidx ON public.mp_past_sales (lower(bill_no)) WHERE removed_at IS NULL;
-- P28: mp_past_sales · FK index · the past sales of one photo.
CREATE INDEX mp_past_sales_photo_idx ON public.mp_past_sales (photo_id);
ALTER TABLE public.mp_past_sales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_past_sales FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_searches (
  day   date    NOT NULL,
  word  text    NOT NULL CHECK (char_length(word) BETWEEN 2 AND 40),
  times integer NOT NULL DEFAULT 0,
  hits  integer NOT NULL DEFAULT 0,          -- how many of them found a photo
  PRIMARY KEY (day, word)
);
COMMENT ON TABLE public.mp_searches IS 'Photo Marketplace (20261228_8170): searched words per day, never who searched. Kept 90 days.';
ALTER TABLE public.mp_searches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_searches FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_price_asks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  photo_id      uuid        NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  price_std     integer,
  price_ext     integer,
  price_std_usd integer,
  price_ext_usd integer,
  note          text        CHECK (note IS NULL OR char_length(note) <= 300),
  status        text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'yes', 'no', 'replaced')),
  asked_at      timestamptz NOT NULL DEFAULT now(),
  asked_by      uuid,
  answered_at   timestamptz
);
COMMENT ON TABLE public.mp_price_asks IS 'Photo Marketplace (20261228_8170): an admin asks for another price; only the photographer''s yes changes it.';
-- P28: mp_price_asks · one open question per photo.
CREATE UNIQUE INDEX mp_price_asks_open_uidx ON public.mp_price_asks (photo_id) WHERE status = 'open';
-- P28: mp_price_asks · FK index.
CREATE INDEX mp_price_asks_photo_idx ON public.mp_price_asks (photo_id);
ALTER TABLE public.mp_price_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_price_asks FROM PUBLIC, anon, authenticated;

-- the one place that says how many licences of a photo are sold
CREATE FUNCTION public.mp_sold_count(_photo uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = _photo AND o.status IN ('paid', 'released'))
       + (SELECT count(*) FROM public.mp_past_sales s WHERE s.photo_id = _photo AND s.removed_at IS NULL)
$fn$;
REVOKE ALL ON FUNCTION public.mp_sold_count(uuid) FROM PUBLIC, anon, authenticated;

-- ── 3 · small changes in functions that stay as they are ────────────────────────────────────────────────────────
-- Each old text must be there exactly once; otherwise nothing is applied.
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    -- buying can be switched off; a photographer's own commission
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  PERFORM public.mp_shop_require_open();$a$,
     $b$  PERFORM public.mp_shop_require_open();
  IF NOT public.mp_may('buy') THEN                                   -- 8170
    RAISE EXCEPTION 'MP-ORDER-009: buying is closed right now' USING ERRCODE = 'insufficient_privilege';
  END IF;$b$),
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  SELECT * INTO _set FROM public.mp_settings WHERE id;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings WHERE id;
  SELECT coalesce(s.own_commission, _set.commission_pct), coalesce(s.own_commission, _set.commission_pct_usd)   -- 8170
    INTO _set.commission_pct, _set.commission_pct_usd FROM public.mp_sellers s WHERE s.user_id = _p.seller_id;$b$),
    ('public.mp_coupon_quote(uuid, text, text, text)',
     $a$  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  SELECT coalesce(s.own_commission, _set.commission_pct), coalesce(s.own_commission, _set.commission_pct_usd)   -- 8170
    INTO _set.commission_pct, _set.commission_pct_usd FROM public.mp_sellers s WHERE s.user_id = _p.seller_id;$b$),
    -- a photographer's own photo limit
    ('public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer)',
     $a$  SELECT * INTO _set FROM public.mp_settings WHERE id;$a$,
     $b$  SELECT * INTO _set FROM public.mp_settings WHERE id;
  SELECT coalesce(s.own_limit, _set.max_photos_per_seller)           -- 8170
    INTO _set.max_photos_per_seller FROM public.mp_sellers s WHERE s.user_id = _uid;$b$),
    -- "who can apply to sell"
    ('public.mp_seller_apply(text, text, text, text)',
     $a$  IF NOT public.feature_allowed('marketplace', _uid) THEN$a$,
     $b$  IF NOT public.feature_allowed('marketplace', _uid) OR NOT public.mp_may('sell') THEN   -- 8170$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8170-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

-- ── 4 · the shop ────────────────────────────────────────────────────────────────────────────────────────────────
-- the words of a search → patterns that must ALL be found. NULL = a blocked word.
CREATE FUNCTION public.mp_search_patterns(_q text)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 80), '\s+', ' ', 'g')));
  _s jsonb;
  _to text;
BEGIN
  IF _w = '' THEN RETURN '{}'; END IF;
  SELECT coalesce(g.live -> 'search', '{}') INTO _s FROM public.mp_page g WHERE g.id;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(_s -> 'blocked', '[]')) b
              WHERE btrim(b) <> '' AND position(lower(btrim(b)) IN _w) > 0) THEN
    RETURN NULL;
  END IF;
  SELECT lower(btrim(x ->> 1)) INTO _to FROM jsonb_array_elements(coalesce(_s -> 'same', '[]')) x
   WHERE _w IN (SELECT lower(btrim(y)) FROM unnest(string_to_array(x ->> 0, ',')) y) LIMIT 1;
  _w := coalesce(nullif(_to, ''), _w);
  RETURN ARRAY(SELECT '%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%'
                 FROM regexp_split_to_table(_w, '\s+') t WHERE t NOT IN ('and', 'the', 'of', 'a', 'in', ''));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_search_patterns(text) FROM PUBLIC, anon, authenticated;

-- one photo card, for every list of the shop (same columns, same rules, in the order given)
CREATE FUNCTION public.mp_shop_cards(_ids uuid[], _total bigint)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, pr.avatar_url, p.title, p.tags, p.price_std, p.price_ext,
         p.preview_key, p.preview_w, p.preview_h, p.reviewed_at, _total, p.price_std_usd, p.price_ext_usd,
         p.category, p.choice, (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id),
         EXISTS (SELECT 1 FROM public.mp_photo_loves l WHERE l.photo_id = p.id AND l.user_id = (SELECT auth.uid())),
         public.mp_sold_count(p.id)
    FROM unnest(_ids) WITH ORDINALITY AS u(pid, n)
    JOIN public.mp_photos p ON p.id = u.pid AND p.status = 'live'
    JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
    JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
   ORDER BY u.n
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_cards(uuid[], bigint) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text);
CREATE FUNCTION public.mp_shop_photos(_q text DEFAULT NULL, _tag text DEFAULT NULL, _seller uuid DEFAULT NULL,
                                      _sort text DEFAULT 'new', _limit integer DEFAULT 24, _offset integer DEFAULT 0,
                                      _shape text DEFAULT NULL, _colour text DEFAULT NULL, _collection text DEFAULT NULL,
                                      _category text DEFAULT NULL, _choice boolean DEFAULT false)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _tg  text := nullif(lower(left(btrim(coalesce(_tag, '')), 40)), '');
  _cat text := nullif(left(btrim(coalesce(_category, '')), 40), '');
  _so  text := coalesce(_sort, 'new');
  _pats text[];
  _rate numeric;
  _cid uuid;
  _ids uuid[];
  _tot bigint;
BEGIN
  PERFORM public.mp_shop_require_open();
  IF _so NOT IN ('new', 'price_low', 'price_high', 'loved', 'loved_month') THEN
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
  _pats := public.mp_search_patterns(_q);
  IF _pats IS NULL THEN RETURN; END IF;                              -- a blocked word finds nothing
  BEGIN
    SELECT nullif((ss.value ->> 'rate')::numeric, 0) INTO _rate FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _rate := NULL;
  END;
  _rate := coalesce(_rate, 85);

  WITH hit AS (
    SELECT p.id AS pid, p.pin AS first, p.reviewed_at AS at, cp.position AS pos,
           coalesce(p.price_std::numeric, p.price_std_usd * _rate / 100) AS price,
           CASE WHEN _so IN ('loved', 'loved_month')
                THEN (SELECT count(*) FROM public.mp_photo_loves l
                       WHERE l.photo_id = p.id AND (_so = 'loved' OR l.at > now() - interval '30 days')) ELSE 0 END AS lv
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
      LEFT JOIN public.mp_collection_photos cp ON cp.collection_id = _cid AND cp.photo_id = p.id
     WHERE p.status = 'live'
       AND (_seller IS NULL OR p.seller_id = _seller)
       AND (_tg IS NULL OR _tg = ANY (p.tags))
       AND (_cat IS NULL OR p.category = _cat)
       AND (NOT coalesce(_choice, false) OR p.choice)
       AND (_shape IS NULL OR p.shape = _shape)
       AND (_colour IS NULL OR _colour = ANY (p.colours))
       AND (_cid IS NULL OR cp.photo_id IS NOT NULL)
       AND (_so <> 'loved_month' OR EXISTS (SELECT 1 FROM public.mp_photo_loves l WHERE l.photo_id = p.id AND l.at > now() - interval '30 days'))
       AND concat_ws(' ', p.title, p.description, array_to_string(p.tags, ' '), replace(p.category, '-', ' '), pr.full_name) ILIKE ALL (_pats)
  ), sorted AS (
    SELECT h.pid, count(*) OVER () AS tot,
           row_number() OVER (ORDER BY CASE WHEN _so = 'price_low' THEN h.price END ASC, CASE WHEN _so = 'price_high' THEN h.price END DESC,
                                       h.lv DESC, h.pos, (h.first AND _so = 'new') DESC, h.at DESC, h.pid) AS n
      FROM hit h
  ), page AS (
    SELECT * FROM sorted ORDER BY n
     LIMIT least(greatest(coalesce(_limit, 24), 1), 60) OFFSET least(greatest(coalesce(_offset, 0), 0), 5000)
  )
  SELECT array_agg(g.pid ORDER BY g.n), max(g.tot) INTO _ids, _tot FROM page g;
  RETURN QUERY SELECT c.* FROM public.mp_shop_cards(_ids, _tot) c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) TO anon, authenticated;

DROP FUNCTION public.mp_shop_similar(uuid, integer);
CREATE FUNCTION public.mp_shop_similar(_id uuid, _limit integer DEFAULT 8)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _me record; _ids uuid[]; _tot bigint;
BEGIN
  PERFORM public.mp_shop_require_open();
  SELECT x.seller_id AS seller, x.tags AS tg, coalesce(x.colours, '{}') AS co, x.shape AS sh, x.category AS ca INTO _me
    FROM public.mp_photos x WHERE x.id = _id AND x.status = 'live';
  IF NOT FOUND THEN RETURN; END IF;
  WITH scored AS (
    SELECT p.id AS pid, p.reviewed_at AS at,
           3 * (SELECT count(*) FROM unnest(p.tags) t WHERE t = ANY (_me.tg))
           + 2 * (SELECT count(*) FROM unnest(p.colours) c WHERE c = ANY (_me.co))
           + 2 * coalesce((p.category = _me.ca)::integer, 0) + (p.shape IS NOT DISTINCT FROM _me.sh)::integer AS pts
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live' AND p.id <> _id AND p.seller_id <> _me.seller
       AND (p.tags && _me.tg OR p.colours && _me.co OR p.category = _me.ca)
  ), best AS (
    SELECT z.pid, count(*) OVER () AS tot, row_number() OVER (ORDER BY z.pts DESC, z.at DESC, z.pid) AS n FROM scored z
  )
  SELECT array_agg(b.pid ORDER BY b.n), max(b.tot) INTO _ids, _tot FROM best b
   WHERE b.n <= least(greatest(coalesce(_limit, 8), 1), 24);
  RETURN QUERY SELECT c.* FROM public.mp_shop_cards(_ids, _tot) c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_similar(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_similar(uuid, integer) TO anon, authenticated;

-- `total` = how many of the rows are the same photo (they come first)
CREATE FUNCTION public.mp_shop_by_picture(_phash text, _colours text[], _shape text, _limit integer DEFAULT 40)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _ids uuid[]; _same bigint;
BEGIN
  IF NOT public.mp_may('picture') THEN
    RAISE EXCEPTION 'MP-SHOP-006: search with a picture is switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(_phash, '') !~ '^[0-9a-f]{16}$' OR cardinality(coalesce(_colours, '{}')) > 3 THEN
    RAISE EXCEPTION 'MP-SHOP-007: this picture could not be read' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  WITH scored AS (
    SELECT p.id AS pid, p.reviewed_at AS at, public.mp_phash_distance(p.phash, _phash) AS far,
           2 * (SELECT count(*) FROM unnest(p.colours) c WHERE c = ANY (coalesce(_colours, '{}'))) AS col,
           (p.shape IS NOT DISTINCT FROM _shape)::integer AS shp
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
  ), best AS (
    SELECT z.pid, z.far <= public.mp_theft_max_distance() AS same,
           row_number() OVER (ORDER BY (z.far <= public.mp_theft_max_distance()) DESC,
                              CASE WHEN z.far <= public.mp_theft_max_distance() THEN z.far END, z.col + z.shp DESC, z.far, z.at DESC, z.pid) AS n
      FROM scored z WHERE z.far <= public.mp_theft_max_distance() OR z.col > 0
  )
  SELECT array_agg(b.pid ORDER BY b.n), count(*) FILTER (WHERE b.same) INTO _ids, _same FROM best b
   WHERE b.n <= least(greatest(coalesce(_limit, 40), 1), 60);
  RETURN QUERY SELECT c.* FROM public.mp_shop_cards(_ids, _same) c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) TO anon, authenticated;

DROP FUNCTION public.mp_shop_photo(uuid);
CREATE FUNCTION public.mp_shop_photo(_id uuid)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               description text, tags text[], price_std integer, price_ext integer, preview_key text,
               preview_w integer, preview_h integer, width integer, height integer, file_type text,
               file_bytes bigint, model_release boolean, property_release boolean, listed_at timestamptz,
               price_std_usd integer, price_ext_usd integer, category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT c.id, c.seller_id, c.seller_name, c.seller_handle, c.seller_avatar, c.title, p.description, c.tags,
           c.price_std, c.price_ext, c.preview_key, c.preview_w, c.preview_h, p.width, p.height,
           CASE p.original_mime WHEN 'image/jpeg' THEN 'JPEG' WHEN 'image/png' THEN 'PNG' ELSE 'TIFF' END,
           p.original_bytes, p.model_release, p.property_release, c.listed_at, c.price_std_usd, c.price_ext_usd,
           c.category, c.choice, c.loves, c.loved, c.sold
      FROM public.mp_shop_cards(ARRAY[_id], 1) c JOIN public.mp_photos p ON p.id = c.id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photo(uuid) TO anon, authenticated;

-- how many photos each category has, and a picture for a category without its own cover
CREATE FUNCTION public.mp_shop_cats()
RETURNS TABLE (category text, photos bigint, preview_key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT p.category, count(*), (array_agg(p.preview_key ORDER BY p.choice DESC, p.pin DESC, p.reviewed_at DESC))[1]
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live' AND p.category IS NOT NULL
     GROUP BY p.category;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_cats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_cats() TO anon, authenticated;

CREATE FUNCTION public.mp_shop_people(_limit integer DEFAULT 5)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text, cover text, photos bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, left(pr.bio, 160),
           coalesce(s.cover, (array_agg(p.preview_key ORDER BY p.choice DESC, p.pin DESC, p.reviewed_at DESC))[1]), count(*)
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

-- collections: in the admin's order (new ones first until an order is set)
CREATE OR REPLACE FUNCTION public.mp_shop_collections(_slug text DEFAULT NULL, _limit integer DEFAULT 60)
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
     ORDER BY c.position, c.created_at DESC, c.id
     LIMIT least(greatest(coalesce(_limit, 60), 1), 100);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_collections(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_collections(text, integer) TO anon, authenticated;

CREATE FUNCTION public.mp_photo_love(_id uuid, _on boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-LOVE-001: sign in to love a photo' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.mp_may('hearts') THEN
    RAISE EXCEPTION 'MP-LOVE-002: hearts are switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.id = _id AND p.status = 'live') THEN
    RAISE EXCEPTION 'MP-LOVE-003: this photo is not in the shop any more' USING ERRCODE = 'no_data_found';
  END IF;
  IF _on THEN
    INSERT INTO public.mp_photo_loves (photo_id, user_id) VALUES (_id, _uid) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.mp_photo_loves WHERE photo_id = _id AND user_id = _uid;
  END IF;
  RETURN jsonb_build_object('loves', (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = _id),
                            'loved', coalesce(_on, false));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_love(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_love(uuid, boolean) TO authenticated;

-- a signed-in member searched a word (the word only, never who)
CREATE FUNCTION public.mp_search_note(_q text, _found boolean)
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

-- "choose topics by themselves": the words searched most in 30 days that also find photos
CREATE FUNCTION public.mp_shop_top_words(_limit integer DEFAULT 6)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN ARRAY(SELECT x.word FROM public.mp_searches x
                WHERE x.day > (now() AT TIME ZONE 'Asia/Kolkata')::date - 30 AND char_length(x.word) <= 24
                GROUP BY x.word HAVING sum(x.hits) >= 3 AND public.mp_search_patterns(x.word) IS NOT NULL
                ORDER BY sum(x.hits) DESC, x.word LIMIT least(greatest(coalesce(_limit, 6), 1), 12));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_top_words(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_top_words(integer) TO anon, authenticated;

-- ── 5 · the photographer ────────────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_my_photos();
CREATE FUNCTION public.mp_my_photos()
RETURNS TABLE (id uuid, status text, title text, description text, tags text[], price_std integer, price_ext integer,
               model_release boolean, property_release boolean, preview_key text, preview_w integer, preview_h integer,
               width integer, height integer, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz, price_std_usd integer, price_ext_usd integer,
               category text, price_ask jsonb)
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
           p.ready_at, p.reviewed_at, p.price_std_usd, p.price_ext_usd, p.category,
           (SELECT jsonb_build_object('id', a.id, 'price_std', a.price_std, 'price_ext', a.price_ext,
                     'price_std_usd', a.price_std_usd, 'price_ext_usd', a.price_ext_usd, 'note', a.note)
              FROM public.mp_price_asks a WHERE a.photo_id = p.id AND a.status = 'open')
      FROM public.mp_photos p
     WHERE p.seller_id = _uid AND p.status <> 'removed'
     ORDER BY p.created_at DESC
     LIMIT 1000;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;

CREATE FUNCTION public.mp_category_ok(_c text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.mp_page g, jsonb_array_elements(coalesce(g.live -> 'cats', '[]')) c WHERE g.id AND c ->> 'id' = _c)
$fn$;
REVOKE ALL ON FUNCTION public.mp_category_ok(text) FROM PUBLIC, anon, authenticated;

-- the photographer chooses the category until the photo is on sale; after that an admin does
CREATE FUNCTION public.mp_photo_category(_id uuid, _category text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller();
BEGIN
  IF NOT public.mp_category_ok(_category) THEN
    RAISE EXCEPTION 'MP-PHOTO-050: choose a category from the list' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET category = _category, updated_at = now()
   WHERE id = _id AND seller_id = _uid AND status IN ('uploading', 'queued', 'processing', 'review', 'rejected');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-051: the category of a photo on sale is changed by our team' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_category(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_category(uuid, text) TO authenticated;

CREATE FUNCTION public.mp_price_answer(_id uuid, _yes boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _a public.mp_price_asks; _p public.mp_photos;
BEGIN
  SELECT a.* INTO _a FROM public.mp_price_asks a JOIN public.mp_photos p ON p.id = a.photo_id AND p.seller_id = _uid
   WHERE a.id = _id AND a.status = 'open' FOR UPDATE OF a;
  IF _a.id IS NULL THEN
    RAISE EXCEPTION 'MP-PRICE-001: this question is closed' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _a.photo_id FOR UPDATE;
  IF _yes THEN
    PERFORM public.mp_check_details(_p.title, _p.description, _p.tags, _a.price_std, _a.price_ext, _a.price_std_usd, _a.price_ext_usd);
    UPDATE public.mp_photos SET price_std = _a.price_std, price_ext = _a.price_ext, price_std_usd = _a.price_std_usd,
           price_ext_usd = _a.price_ext_usd, updated_at = now() WHERE id = _p.id;
  END IF;
  UPDATE public.mp_price_asks SET status = CASE WHEN _yes THEN 'yes' ELSE 'no' END, answered_at = now() WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _yes THEN 'price_ask_yes' ELSE 'price_ask_no' END, _uid, jsonb_build_object('photo', _p.id,
          'old', jsonb_build_array(_p.price_std, _p.price_ext, _p.price_std_usd, _p.price_ext_usd),
          'asked', jsonb_build_array(_a.price_std, _a.price_ext, _a.price_std_usd, _a.price_ext_usd)));
  RETURN CASE WHEN _yes THEN 'yes' ELSE 'no' END;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_price_answer(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_price_answer(uuid, boolean) TO authenticated;

-- ── 6 · the buyer: licence words that stay, and the e-mail ──────────────────────────────────────────────────────
CREATE FUNCTION public.tg_mp_orders_words()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  NEW.licence_words := (SELECT g.live #> ARRAY['lic', CASE NEW.licence WHEN 'standard' THEN 'std' ELSE 'ext' END] FROM public.mp_page g WHERE g.id);
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_orders_words() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_orders_words BEFORE INSERT ON public.mp_orders FOR EACH ROW EXECUTE FUNCTION public.tg_mp_orders_words();

DROP FUNCTION public.mp_my_purchases();
CREATE FUNCTION public.mp_my_purchases()
RETURNS TABLE (id uuid, photo_id uuid, title text, licence text, currency text, paid_minor bigint, status text,
               licence_no text, downloads integer, download_limit integer, paid_at timestamptz, preview_key text,
               seller_id uuid, seller_name text, seller_handle text, can_download boolean, licence_words jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT o.id, o.photo_id, o.title, o.licence, o.currency, o.paid_minor, o.status, o.licence_no, o.downloads, 5,
           o.paid_at, ph.preview_key, o.seller_id, pr.full_name, pr.custom_url,
           (o.status IN ('paid', 'released') AND o.downloads < 5 AND ph.id IS NOT NULL AND ph.original_deleted_at IS NULL),
           o.licence_words
      FROM public.mp_orders o
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.profiles pr ON pr.id = o.seller_id
     WHERE o.buyer_id = _uid AND o.status IN ('paid', 'released', 'refunded')
     ORDER BY o.paid_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;

-- one e-mail about one paid order. false = not sent (no address, or the address refuses our mail).
CREATE FUNCTION public.mp_buyer_mail(_order uuid, _key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders; _email text; _name text; _token text; _w jsonb; _subject text; _line text; _mid text := gen_random_uuid()::text;
  _url constant text := 'https://www.50mmretina.com/marketplace/purchases';
  _html text;
BEGIN
  SELECT * INTO _o FROM public.mp_orders WHERE id = _order AND status IN ('paid', 'released');
  IF _o.id IS NULL OR _o.buyer_id IS NULL THEN RETURN false; END IF;
  SELECT u.email INTO _email FROM auth.users u WHERE u.id = _o.buyer_id;
  IF _email IS NULL OR EXISTS (SELECT 1 FROM public.suppressed_emails s WHERE s.email = lower(_email)) THEN RETURN false; END IF;
  SELECT coalesce(nullif(p.full_name, ''), 'there') INTO _name FROM public.profiles p WHERE p.id = _o.buyer_id;
  SELECT t.token INTO _token FROM public.email_unsubscribe_tokens t WHERE t.email = lower(_email) AND t.used_at IS NULL LIMIT 1;
  IF _token IS NULL THEN
    INSERT INTO public.email_unsubscribe_tokens (token, email)
    VALUES (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), lower(_email)) ON CONFLICT (email) DO NOTHING;
    SELECT t.token INTO _token FROM public.email_unsubscribe_tokens t WHERE t.email = lower(_email) LIMIT 1;
  END IF;
  SELECT g.live -> 'words' INTO _w FROM public.mp_page g WHERE g.id;
  _subject := left(coalesce(nullif(btrim(_w ->> 'mailTitle'), ''), 'Your photo licence from 50mm Retina World'), 120);
  _line := coalesce(nullif(btrim(_w ->> 'thanks'), ''), 'Thank you. Your photo is ready to download.');
  _html := '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/></head><body style="background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,sans-serif;"><div style="padding:32px 24px;max-width:480px;margin:0 auto;color:#1c1c1f;"><h1 style="font-size:20px;margin:0 0 12px;">Hi {name},</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">{line}</p><p style="font-size:15px;line-height:1.6;margin:0 0 24px;"><b>{title}</b><br/>{kind} licence, number {no}</p><a href="'
           || _url || '" style="display:inline-block;background:#141416;color:#ffffff;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;">Open my purchases</a><p style="font-size:13px;color:#5f5f66;line-height:1.5;margin:24px 0 0;">Sign in with the account you bought with. The licence and its rules are kept there.</p></div></body></html>';
  _html := replace(replace(replace(_html, '{kind}', CASE _o.licence WHEN 'standard' THEN 'Standard' ELSE 'Extended' END), '{no}', _o.licence_no),
                   '{line}', replace(replace(replace(_line, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'));
  _html := replace(replace(_html, '{name}', replace(replace(replace(_name, '&', '&amp;'), '<', '&lt;'), '>', '&gt;')),
                   '{title}', replace(replace(replace(_o.title, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'));
  INSERT INTO public.email_send_log (message_id, template_name, recipient_email, status) VALUES (_mid, 'marketplace-licence', _email, 'pending');
  PERFORM public.enqueue_email('transactional_emails', jsonb_build_object(
    'message_id', _mid, 'to', _email, 'from', '50mm Retina World <noreply@www.50mmretina.com>', 'sender_domain', 'notify.www.50mmretina.com',
    'subject', _subject, 'html', _html,
    'text', 'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _o.title || E'\nLicence number ' || _o.licence_no || E'\n\nOpen my purchases: ' || _url,
    'purpose', 'transactional', 'label', 'marketplace-licence', 'idempotency_key', _key, 'unsubscribe_token', _token, 'queued_at', now()::text));
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_buyer_mail(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.tg_mp_orders_mail()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  BEGIN                                                              -- an e-mail problem never stops a payment
    PERFORM public.mp_buyer_mail(NEW.id, 'mp-licence-' || NEW.id::text);
  EXCEPTION WHEN OTHERS THEN
    RAISE LOG 'mp_buyer_mail: order % not mailed: % / %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_orders_mail() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_orders_mail AFTER UPDATE OF status ON public.mp_orders
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IN ('created', 'expired')) EXECUTE FUNCTION public.tg_mp_orders_mail();

-- the notification centre knows the one new notice: "our team suggests another price"
INSERT INTO public.notification_types
  (type, audience, group_key, wording_key, icon, channels, member_can_disable, pref_in_app, pref_push, pref_email, group_by, dedup_window, rate_per_hour)
VALUES ('shop_price_ask', 'member', 'account', 'notif.type.shop_price_ask', 'store', '{in_app,push}', false, NULL, NULL, NULL, 'none', interval '0', NULL)
ON CONFLICT (type) DO NOTHING;

-- ── 7 · admin ───────────────────────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.admin_mp_photos(text);
CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review')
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
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, p.status, p.title, p.description, p.tags, p.price_std,
           p.price_ext, p.model_release, p.property_release, p.preview_key, p.preview_w, p.preview_h, p.width,
           p.height, p.original_bytes, p.dup_of, p.fail_code, p.review_note, p.created_at, p.ready_at, p.reviewed_at,
           p.price_std_usd, p.price_ext_usd, p.category, p.choice, p.pin,
           (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id), public.mp_sold_count(p.id),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status IN ('paid', 'released', 'refunded')),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status = 'refunded'),
           (SELECT count(*) FROM public.mp_past_sales x WHERE x.photo_id = p.id AND x.removed_at IS NULL),
           EXISTS (SELECT 1 FROM public.mp_price_asks a WHERE a.photo_id = p.id AND a.status = 'open')
      FROM public.mp_photos p
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE _status IS NULL OR p.status = _status
     ORDER BY coalesce(p.ready_at, p.created_at) DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text) TO authenticated;

-- _patch: title, description, tags, category, choice, pin, hidden. Prices are never here: they belong to the photographer.
CREATE FUNCTION public.admin_mp_photo_edit(_id uuid, _patch jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _p public.mp_photos; _n public.mp_photos; _bad text;
BEGIN
  IF _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch = '{}'::jsonb THEN
    RAISE EXCEPTION 'MP-EDIT-001: nothing to change' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT k INTO _bad FROM jsonb_object_keys(_patch) k WHERE k NOT IN ('title', 'description', 'tags', 'category', 'choice', 'pin', 'hidden') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-EDIT-002: % cannot be changed here', _bad USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id FOR UPDATE;
  IF _p.id IS NULL OR _p.status NOT IN ('review', 'live', 'hidden', 'rejected') THEN
    RAISE EXCEPTION 'MP-EDIT-003: this photo cannot be edited now' USING ERRCODE = 'no_data_found';
  END IF;
  _n := _p;
  IF _patch ? 'title' THEN _n.title := btrim(_patch ->> 'title'); END IF;
  IF _patch ? 'description' THEN _n.description := nullif(btrim(coalesce(_patch ->> 'description', '')), ''); END IF;
  IF _patch ? 'tags' THEN
    IF jsonb_typeof(_patch -> 'tags') <> 'array' THEN RAISE EXCEPTION 'MP-EDIT-004: topics have the wrong form' USING ERRCODE = 'invalid_parameter_value'; END IF;
    _n.tags := public.mp_clean_tags(ARRAY(SELECT jsonb_array_elements_text(_patch -> 'tags')));
  END IF;
  IF _patch ? 'category' THEN
    IF (_patch ->> 'category') IS NOT NULL AND NOT public.mp_category_ok(_patch ->> 'category') THEN
      RAISE EXCEPTION 'MP-EDIT-005: publish the new category first, then choose it' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _n.category := _patch ->> 'category';
  END IF;
  IF _patch ? 'choice' THEN _n.choice := coalesce((_patch ->> 'choice')::boolean, false); END IF;
  IF _patch ? 'pin' THEN _n.pin := coalesce((_patch ->> 'pin')::boolean, false); END IF;
  IF _patch ? 'hidden' THEN
    IF _p.status NOT IN ('live', 'hidden') THEN
      RAISE EXCEPTION 'MP-EDIT-006: only a photo on sale can be hidden' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _n.status := CASE WHEN (_patch ->> 'hidden')::boolean THEN 'hidden' ELSE 'live' END;
  END IF;
  IF char_length(coalesce(_n.title, '')) NOT BETWEEN 2 AND 120 OR char_length(coalesce(_n.description, '')) > 2000
     OR cardinality(_n.tags) > 20 OR EXISTS (SELECT 1 FROM unnest(_n.tags) t WHERE char_length(t) NOT BETWEEN 1 AND 40) THEN
    RAISE EXCEPTION 'MP-EDIT-007: title 2 to 120 letters, text up to 2000, 20 topics at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET title = _n.title, description = _n.description, tags = _n.tags, category = _n.category,
         choice = _n.choice, pin = _n.pin, status = _n.status, updated_at = now() WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_admin_edit', _p.seller_id, jsonb_build_object('photo', _id, 'title', _p.title, 'new', _patch, 'old',
          (SELECT jsonb_object_agg(k, CASE k WHEN 'hidden' THEN to_jsonb(_p.status = 'hidden') ELSE to_jsonb(_p) -> k END) FROM jsonb_object_keys(_patch) k)));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_edit(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_edit(uuid, jsonb) TO authenticated;

-- many photos at once: _patch as above without words, or {"approve": true}. One that fails does not stop the others.
CREATE FUNCTION public.admin_mp_photos_bulk(_ids uuid[], _patch jsonb)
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

CREATE FUNCTION public.admin_mp_price_ask(_photo uuid, _std integer, _ext integer, _std_usd integer, _ext_usd integer, _note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _p public.mp_photos; _a uuid;
BEGIN
  SELECT * INTO _p FROM public.mp_photos WHERE id = _photo AND status IN ('review', 'live', 'hidden') FOR UPDATE;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'MP-EDIT-003: this photo cannot be edited now' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.mp_check_details(_p.title, _p.description, _p.tags, _std, _ext, _std_usd, _ext_usd);
  IF (_std, _ext, _std_usd, _ext_usd) IS NOT DISTINCT FROM (_p.price_std, _p.price_ext, _p.price_std_usd, _p.price_ext_usd) THEN
    RAISE EXCEPTION 'MP-PRICE-002: these are the prices it has now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_price_asks SET status = 'replaced', answered_at = now() WHERE photo_id = _photo AND status = 'open';
  INSERT INTO public.mp_price_asks (photo_id, price_std, price_ext, price_std_usd, price_ext_usd, note, asked_by)
  VALUES (_photo, _std, _ext, _std_usd, _ext_usd, nullif(left(btrim(coalesce(_note, '')), 300), ''), _uid) RETURNING id INTO _a;
  PERFORM public.notification_centre_emit('shop_price_ask', _p.seller_id, NULL, _a, 'A question about your price',
          'Our team suggests another price for “' || _p.title || '”. Open it to say yes or no.', NULL);
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'price_ask', _p.seller_id, jsonb_build_object('photo', _photo, 'title', _p.title, 'asked', jsonb_build_array(_std, _ext, _std_usd, _ext_usd)));
  RETURN _a;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_price_ask(uuid, integer, integer, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_price_ask(uuid, integer, integer, integer, integer, text) TO authenticated;

CREATE FUNCTION public.admin_mp_past_sale_add(_photo uuid, _buyer text, _sold_on date, _currency text, _amount_minor bigint, _bill text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _s uuid; _seller uuid; _b text := btrim(regexp_replace(coalesce(_buyer, ''), '\s+', ' ', 'g')); _n text := btrim(coalesce(_bill, ''));
BEGIN
  SELECT p.seller_id INTO _seller FROM public.mp_photos p WHERE p.id = _photo AND p.status IN ('review', 'live', 'hidden');
  IF _seller IS NULL THEN RAISE EXCEPTION 'MP-PAST-001: this photo is not in the shop' USING ERRCODE = 'no_data_found'; END IF;
  IF char_length(_b) NOT BETWEEN 2 AND 60 OR char_length(_n) NOT BETWEEN 2 AND 40 OR _sold_on IS NULL
     OR coalesce(_amount_minor, 0) <= 0 OR coalesce(_currency, '') NOT IN ('inr', 'usd') THEN
    RAISE EXCEPTION 'MP-PAST-002: fill in the buyer, the date, the amount and the bill number' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _sold_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'MP-PAST-003: the date is in the future' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_past_sales x WHERE lower(x.bill_no) = lower(_n) AND x.removed_at IS NULL) THEN
    RAISE EXCEPTION 'MP-PAST-004: this bill number is entered already' USING ERRCODE = 'unique_violation';
  END IF;
  INSERT INTO public.mp_past_sales (photo_id, buyer, sold_on, currency, amount_minor, bill_no, created_by)
  VALUES (_photo, _b, _sold_on, _currency, _amount_minor, _n, _uid) RETURNING id INTO _s;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'past_sale_add', _seller, jsonb_build_object('sale', _s, 'photo', _photo, 'sold_on', _sold_on, 'currency', _currency, 'amount_minor', _amount_minor, 'bill', _n));
  RETURN _s;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_past_sale_add(uuid, text, date, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_past_sale_add(uuid, text, date, text, bigint, text) TO authenticated;

CREATE FUNCTION public.admin_mp_past_sale_remove(_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _s public.mp_past_sales;
BEGIN
  UPDATE public.mp_past_sales SET removed_at = now(), removed_by = _uid WHERE id = _id AND removed_at IS NULL RETURNING * INTO _s;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'MP-PAST-005: this sale is removed already' USING ERRCODE = 'no_data_found'; END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'past_sale_remove', NULL, jsonb_build_object('sale', _id, 'photo', _s.photo_id, 'bill', _s.bill_no));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_past_sale_remove(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_past_sale_remove(uuid) TO authenticated;

CREATE FUNCTION public.admin_mp_past_sales()
RETURNS TABLE (id uuid, photo_id uuid, title text, preview_key text, buyer text, sold_on date, currency text, amount_minor bigint, bill_no text, removed boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY SELECT x.id, x.photo_id, p.title, p.preview_key, x.buyer, x.sold_on, x.currency, x.amount_minor, x.bill_no, x.removed_at IS NOT NULL
                 FROM public.mp_past_sales x JOIN public.mp_photos p ON p.id = x.photo_id ORDER BY x.created_at DESC LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_past_sales() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_past_sales() TO authenticated;

CREATE FUNCTION public.admin_mp_order_mail(_order uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _ok boolean; _buyer uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.mp_audit a WHERE a.action = 'order_mail' AND a.detail ->> 'order' = _order::text AND a.at > now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'MP-MAIL-001: it was sent a moment ago. Wait five minutes' USING ERRCODE = 'check_violation';
  END IF;
  SELECT o.buyer_id INTO _buyer FROM public.mp_orders o WHERE o.id = _order;
  _ok := public.mp_buyer_mail(_order, 'mp-licence-' || _order::text || '-' || extract(epoch FROM now())::bigint::text);
  IF _ok THEN
    INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'order_mail', _buyer, jsonb_build_object('order', _order));
  END IF;
  RETURN _ok;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_order_mail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_order_mail(uuid) TO authenticated;

DROP FUNCTION public.admin_mp_sellers(text);
CREATE FUNCTION public.admin_mp_sellers(_status text DEFAULT NULL)
RETURNS TABLE (user_id uuid, full_name text, handle text, avatar_url text, status text, legal_name text, pan_last4 text,
               about_work text, agreement_version text, agreement_accepted_at timestamptz, kyc_checked boolean,
               applied_at timestamptz, reviewed_at timestamptz, admin_note text,
               star boolean, cover text, own_commission numeric, own_limit integer, photos_live bigint, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  IF _status IS NOT NULL AND _status NOT IN ('pending', 'approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT s.user_id, p.full_name, p.custom_url, p.avatar_url, s.status, s.legal_name, s.pan_last4, s.about_work,
           s.agreement_version, s.agreement_accepted_at, s.kyc_checked, s.applied_at, s.reviewed_at, s.admin_note,
           s.star, coalesce(s.cover, (SELECT x.preview_key FROM public.mp_photos x WHERE x.seller_id = s.user_id AND x.status = 'live'
                                       ORDER BY x.choice DESC, x.pin DESC, x.reviewed_at DESC LIMIT 1)),
           s.own_commission, s.own_limit,
           (SELECT count(*) FROM public.mp_photos x WHERE x.seller_id = s.user_id AND x.status = 'live'),
           (SELECT coalesce(sum(public.mp_sold_count(x.id)), 0)::bigint FROM public.mp_photos x WHERE x.seller_id = s.user_id)
      FROM public.mp_sellers s
      JOIN public.profiles p ON p.id = s.user_id
     WHERE _status IS NULL OR s.status = _status
     ORDER BY (s.status = 'pending') DESC, s.star DESC, s.applied_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sellers(text) TO authenticated;

-- _patch: star, cover, own_commission, own_limit (null = back to the normal one)
CREATE FUNCTION public.admin_mp_seller_set(_user uuid, _patch jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _s public.mp_sellers; _n public.mp_sellers;
BEGIN
  IF _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch = '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(_patch) k WHERE k NOT IN ('star', 'cover', 'own_commission', 'own_limit')) THEN
    RAISE EXCEPTION 'MP-EDIT-001: nothing to change' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _s FROM public.mp_sellers WHERE user_id = _user FOR UPDATE;
  IF _s.user_id IS NULL THEN RAISE EXCEPTION 'MP-ADMIN-004: no seller application for this member' USING ERRCODE = 'no_data_found'; END IF;
  _n := _s;
  BEGIN
    IF _patch ? 'star' THEN _n.star := coalesce((_patch ->> 'star')::boolean, false); END IF;
    IF _patch ? 'cover' THEN _n.cover := nullif(_patch ->> 'cover', ''); END IF;
    IF _patch ? 'own_commission' THEN _n.own_commission := (_patch ->> 'own_commission')::numeric(5,2); END IF;
    IF _patch ? 'own_limit' THEN _n.own_limit := (_patch ->> 'own_limit')::integer; END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'MP-SET-003: a value is not a number' USING ERRCODE = 'invalid_parameter_value';
  END;
  IF _n.own_commission NOT BETWEEN 0 AND 50 OR _n.own_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'MP-SELLER-010: commission 0 to 50, photo limit 1 to 1000' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_sellers SET star = _n.star, cover = _n.cover, own_commission = _n.own_commission, own_limit = _n.own_limit, updated_at = now()
   WHERE user_id = _user;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'seller_set', _user, jsonb_build_object('new', _patch, 'old', (SELECT jsonb_object_agg(k, to_jsonb(_s) -> k) FROM jsonb_object_keys(_patch) k)));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_seller_set(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_seller_set(uuid, jsonb) TO authenticated;

CREATE FUNCTION public.admin_mp_collections_order(_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  UPDATE public.mp_collections c SET position = u.n, updated_at = now() FROM unnest(_ids) WITH ORDINALITY AS u(id, n) WHERE c.id = u.id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'collection_order', NULL, jsonb_build_object('count', cardinality(_ids)));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collections_order(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collections_order(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_mp_collections()
RETURNS TABLE (id uuid, slug text, name text, blurb text, shown boolean, updated_at timestamptz, photos jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT c.id, c.slug, c.name, c.blurb, c.shown, c.updated_at,
           coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'preview_key', p.preview_key,
                                                         'on_sale', p.status = 'live') ORDER BY cp.position, p.id)
                       FROM public.mp_collection_photos cp JOIN public.mp_photos p ON p.id = cp.photo_id
                      WHERE cp.collection_id = c.id), '[]'::jsonb)
      FROM public.mp_collections c
     ORDER BY c.position, c.created_at DESC, c.id;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_collections() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_collections() TO authenticated;

-- words of the last 30 days; `hits` 0 = found nothing
CREATE FUNCTION public.admin_mp_searches()
RETURNS TABLE (word text, times bigint, hits bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY SELECT x.word, sum(x.times)::bigint, sum(x.hits)::bigint FROM public.mp_searches x
                WHERE x.day > (now() AT TIME ZONE 'Asia/Kolkata')::date - 30
                GROUP BY x.word ORDER BY (sum(x.hits) = 0) DESC, sum(x.times) DESC, x.word LIMIT 100;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_searches() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_searches() TO authenticated;

CREATE FUNCTION public.admin_mp_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM public.mp_require_admin();
  RETURN jsonb_build_object(
    'photos', (SELECT count(*) FROM public.mp_photos WHERE status = 'review'),
    'photos_oldest', (SELECT min(ready_at) FROM public.mp_photos WHERE status = 'review'),
    'sellers', (SELECT count(*) FROM public.mp_sellers WHERE status = 'pending'),
    'copies', (SELECT count(*) FROM public.mp_theft_flags WHERE status = 'open'),
    'reports', (SELECT count(*) FROM public.mp_reports WHERE status IN ('new', 'in_review')),
    'days', (SELECT jsonb_agg(jsonb_build_object('day', d.day, 'n', coalesce(x.n, 0), 'inr', coalesce(x.inr, 0), 'usd', coalesce(x.usd, 0)) ORDER BY d.day)
               FROM (SELECT _today - g AS day FROM generate_series(0, 13) g) d
               LEFT JOIN (SELECT (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS n,
                                 sum(o.paid_minor) FILTER (WHERE o.currency = 'inr') AS inr, sum(o.paid_minor) FILTER (WHERE o.currency = 'usd') AS usd
                            FROM public.mp_orders o WHERE o.status IN ('paid', 'released') AND o.paid_at > now() - interval '16 days' GROUP BY 1) x ON x.day = d.day),
    'best', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'preview_key', b.preview_key, 'sold', b.n) ORDER BY b.n DESC, b.id)
               FROM (SELECT p.id, p.title, p.preview_key, public.mp_sold_count(p.id) AS n FROM public.mp_photos p WHERE p.status = 'live'
                      ORDER BY 4 DESC, p.id LIMIT 5) b WHERE b.n > 0), '[]'::jsonb));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_dashboard() TO authenticated;

DO $post$
DECLARE _t text; _bad text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['mp_photo_loves', 'mp_past_sales', 'mp_searches', 'mp_price_asks'] LOOP
    IF has_table_privilege('anon', 'public.' || _t, 'SELECT') OR has_table_privilege('authenticated', 'public.' || _t, 'SELECT, INSERT, UPDATE, DELETE') THEN
      RAISE EXCEPTION 'MP-8170-POST-001: % is reachable from the API', _t;
    END IF;
  END LOOP;
  SELECT string_agg(p.proname, ', ') INTO _bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_shop\_%'
     AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proargnames, '{}')) a
                  WHERE a IN ('original_key', 'original_sha256', 'phash', 'legal_name', 'pan_last4', 'original_etag'));
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'MP-8170-POST-002: a shop function returns a private column (%)', _bad; END IF;
  SELECT string_agg(p.proname, ', ') INTO _bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'admin\_mp\_%' AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'MP-8170-POST-003: visitors can call %', _bad; END IF;
  RAISE NOTICE 'MP-8170: marketplace shop and admin tools applied';
END
$post$;

COMMIT;
