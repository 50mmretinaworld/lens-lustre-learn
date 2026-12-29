-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8240 · PHOTO MARKETPLACE — the cart (300 photos) and one payment for many photos
-- (Owner, 29 Dec 2026).   Lanes: staging, production.   Needs 8080, 8170, 8220.
--
--   mp_cart             what a member keeps: photo, licence, chosen or not, and the prices of the day it was put there.
--   mp_checkouts        one payment for many photos. Every photo keeps its OWN order in mp_orders: own licence number,
--                       own coupon %, own commission, own hold and photographer share. The orders of one payment share
--                       its Razorpay ids, so those two are unique per checkout now, not per order.
--   mp_basket_lines     the ONE place that decides price, coupon and "can it be sold to you" for a list of photos.
--   mp_checkout_place   the buyer: makes the checkout and its orders. The amount the buyer saw is sent along; when the
--                       database comes to another sum nothing is made and the page shows the new one.
--   mp_checkout_paid    the payment server: a photo that can no longer be sold at that moment is closed and its money
--                       is written down to go back (back_minor); all others become licences. The Razorpay fee is shared
--                       by what each photo cost, to the last paisa.
--   one e-mail per payment (mp_checkout_mail), not one per photo. mp_mail_queue: the one door to the mail queue.
--
-- Pages that are open while this is applied keep working: buying one photo is unchanged.
--
-- Rollback: supabase/rollback/20261229_8240_marketplace_cart_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8240_marketplace_cart.sql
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
  IF to_regprocedure('public.mp_shop_coupons(uuid, text)') IS NULL OR to_regclass('public.mp_cart') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8240-PRE-001: 8220 is not applied, or 8240 already is';
  END IF;
END
$pre$;

-- ── 1 · tables ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_cart (
  user_id       uuid        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  photo_id      uuid        NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  licence       text        NOT NULL DEFAULT 'standard' CHECK (licence IN ('standard', 'extended')),
  chosen        boolean     NOT NULL DEFAULT true,
  seen_std      integer,                                             -- the prices of the day it was put into the cart
  seen_ext      integer,
  seen_std_usd  integer,
  seen_ext_usd  integer,
  added_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, photo_id)
);
COMMENT ON TABLE public.mp_cart IS 'Photo Marketplace (8240): the cart of a member, at most 300 photos. Read and written only by the mp_cart_* functions.';
-- P28: mp_cart · at most 300 rows a member · FK index for a photo that goes away, and "who keeps this photo" of the cart e-mails.
CREATE INDEX mp_cart_photo_idx ON public.mp_cart (photo_id);
ALTER TABLE public.mp_cart ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_cart FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_checkouts (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id            uuid        REFERENCES public.profiles (id) ON DELETE SET NULL,
  currency            text        NOT NULL CHECK (currency IN ('inr', 'usd')),
  photos              integer     NOT NULL CHECK (photos BETWEEN 1 AND 300),
  due_minor           bigint      NOT NULL CHECK (due_minor > 0),
  coupon_id           uuid        REFERENCES public.mp_coupons (id),
  basket              text        NOT NULL,                          -- a fingerprint: the same basket again uses the same checkout
  status              text        NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'void')),
  gateway_order_id    text        CHECK (gateway_order_id IS NULL OR gateway_order_id ~ '^order_[A-Za-z0-9]{6,40}$'),
  gateway_payment_id  text        CHECK (gateway_payment_id IS NULL OR gateway_payment_id ~ '^pay_[A-Za-z0-9]{6,40}$'),
  fee_minor           bigint      CHECK (fee_minor IS NULL OR fee_minor >= 0),
  tax_minor           bigint      CHECK (tax_minor IS NULL OR tax_minor >= 0),
  back_minor          bigint      NOT NULL DEFAULT 0 CHECK (back_minor >= 0),   -- money of photos that could not be sold any more
  back_ref            text        CHECK (back_ref IS NULL OR char_length(back_ref) <= 60),
  back_try_at         timestamptz,                                   -- one server call at a time sends it back
  back_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  CONSTRAINT mp_checkouts_paid_complete CHECK (status <> 'paid' OR (gateway_order_id IS NOT NULL AND gateway_payment_id IS NOT NULL
             AND fee_minor IS NOT NULL AND paid_at IS NOT NULL)),
  CONSTRAINT mp_checkouts_back_fits CHECK (back_minor <= due_minor)
);
COMMENT ON TABLE public.mp_checkouts IS 'Photo Marketplace (8240): one Razorpay payment for many photos. Each photo has its own row in mp_orders (checkout_id).';
-- P28: mp_checkouts · few rows · one gateway order and one payment belong to one checkout (no double use), and the confirm looks up by them.
CREATE UNIQUE INDEX mp_checkouts_gateway_order_uidx ON public.mp_checkouts (gateway_order_id) WHERE gateway_order_id IS NOT NULL;
CREATE UNIQUE INDEX mp_checkouts_gateway_payment_uidx ON public.mp_checkouts (gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
-- P28: mp_checkouts · a buyer's last checkouts (use again, hourly limit) · FK index of the coupon.
CREATE INDEX mp_checkouts_buyer_idx ON public.mp_checkouts (buyer_id, created_at DESC);
CREATE INDEX mp_checkouts_coupon_idx ON public.mp_checkouts (coupon_id);
ALTER TABLE public.mp_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_checkouts FROM PUBLIC, anon, authenticated;

ALTER TABLE public.mp_orders ADD COLUMN checkout_id uuid REFERENCES public.mp_checkouts (id);
COMMENT ON COLUMN public.mp_orders.checkout_id IS '8240: the payment this photo was bought in together with others; NULL = bought alone.';
-- P28: mp_orders · only cart orders · all photos of one payment (confirm, refund, mail).
CREATE INDEX mp_orders_checkout_idx ON public.mp_orders (checkout_id) WHERE checkout_id IS NOT NULL;
DROP INDEX public.mp_orders_gateway_order_uidx;
DROP INDEX public.mp_orders_gateway_payment_uidx;
-- P28: mp_orders · replaces the two dropped above · one payment is one order, except cart orders, which share theirs.
CREATE UNIQUE INDEX mp_orders_gateway_order_uidx ON public.mp_orders (gateway_order_id) WHERE gateway_order_id IS NOT NULL AND checkout_id IS NULL;
CREATE UNIQUE INDEX mp_orders_gateway_payment_uidx ON public.mp_orders (gateway_payment_id) WHERE gateway_payment_id IS NOT NULL AND checkout_id IS NULL;

-- ── 2 · one rule for a list of photos ───────────────────────────────────────────────────────────────────────────
-- _items: [{"photo": uuid, "licence": "standard"|"extended"}, …]. problem: NULL = can be bought; else gone · own · owned · currency.
-- A coupon counts only for photographers who accepted it; when its uses run out the remaining photos pay the normal price.
CREATE FUNCTION public.mp_basket_lines(_uid uuid, _items jsonb, _currency text, _coupon text)
RETURNS TABLE (photo_id uuid, licence text, seller_id uuid, title text, shown_minor bigint, commission_pct numeric,
               coupon_id uuid, pct integer, due_minor bigint, problem text)
LANGUAGE plpgsql
VOLATILE   -- mp_coupon_pick locks the coupon row
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _r record;
  _c public.mp_coupons;
  _seen jsonb := '{}'::jsonb;                                        -- photographer → may the coupon be used
  _ok boolean;
  _left bigint;
  _why text;
  _any boolean := false;
  _k text := nullif(btrim(coalesce(_coupon, '')), '');
BEGIN
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 300
     OR _currency IS NULL OR _currency NOT IN ('inr', 'usd') THEN
    RAISE EXCEPTION 'MP-CART-002: choose 1 to 300 photos and a currency' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_items) i
              WHERE jsonb_typeof(i) <> 'object' OR coalesce(i ->> 'licence', '') NOT IN ('standard', 'extended')
                 OR coalesce(i ->> 'photo', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR (SELECT count(DISTINCT i ->> 'photo') FROM jsonb_array_elements(_items) i) <> jsonb_array_length(_items) THEN
    RAISE EXCEPTION 'MP-CART-002: every photo once, with a licence' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  FOR _r IN
    SELECT (i.v ->> 'photo')::uuid AS pid, i.v ->> 'licence' AS lic, p.seller_id AS sid, p.title AS ttl,
           (p.id IS NOT NULL AND p.status = 'live' AND s.user_id IS NOT NULL AND pr.id IS NOT NULL) AS live,
           (CASE WHEN _currency = 'inr' THEN (CASE WHEN i.v ->> 'licence' = 'standard' THEN p.price_std ELSE p.price_ext END)::bigint * 100
                 ELSE (CASE WHEN i.v ->> 'licence' = 'standard' THEN p.price_std_usd ELSE p.price_ext_usd END)::bigint END) AS shown,
           coalesce(s.own_commission, CASE WHEN _currency = 'inr' THEN t.commission_pct ELSE t.commission_pct_usd END) AS com,
           EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.photo_id = p.id
                      AND o.licence = i.v ->> 'licence' AND o.status IN ('paid', 'released')) AS owned
      FROM jsonb_array_elements(_items) WITH ORDINALITY i(v, n)
      CROSS JOIN public.mp_settings t
      LEFT JOIN public.mp_photos p ON p.id = (i.v ->> 'photo')::uuid
      LEFT JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE t.id
     ORDER BY i.n
  LOOP
    photo_id := _r.pid; licence := _r.lic; seller_id := _r.sid; title := _r.ttl; shown_minor := _r.shown; commission_pct := _r.com;
    coupon_id := NULL; pct := 0;
    problem := CASE WHEN NOT _r.live THEN 'gone' WHEN _r.sid = _uid THEN 'own' WHEN _r.owned THEN 'owned'
                    WHEN _r.shown IS NULL THEN 'currency' END;
    IF problem IS NULL AND _k IS NOT NULL THEN
      IF NOT _seen ? (_r.sid::text) THEN
        BEGIN
          _c := public.mp_coupon_pick(_k, _r.sid, _r.com);
          _ok := true;
          IF _left IS NULL AND _c.max_uses IS NOT NULL THEN
            SELECT _c.max_uses - count(*) INTO _left FROM public.mp_orders o
             WHERE o.coupon_id = _c.id AND (o.status IN ('paid', 'released') OR (o.status = 'created'
                   AND o.created_at > now() - interval '2 hours' AND o.buyer_id IS DISTINCT FROM _uid));
          END IF;
        EXCEPTION WHEN invalid_parameter_value THEN
          _ok := false; _why := coalesce(_why, SQLERRM);
        END;
        _seen := _seen || jsonb_build_object(_r.sid::text, _ok);
      END IF;
      IF (_seen ->> _r.sid::text)::boolean AND (_left IS NULL OR _left > 0) THEN
        coupon_id := _c.id; pct := _c.pct; _any := true;
        _left := _left - 1;
      END IF;
    END IF;
    due_minor := shown_minor - (shown_minor * pct) / 100;            -- the same sum as mp_orders.due_minor
    RETURN NEXT;
  END LOOP;
  IF _k IS NOT NULL AND NOT _any THEN
    RAISE EXCEPTION '%', coalesce(_why, 'MP-COUPON-001: this coupon code is not valid') USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_basket_lines(uuid, jsonb, text, text) FROM PUBLIC, anon, authenticated;

-- who may buy at all: the same questions as mp_order_place
CREATE FUNCTION public.mp_buyer_require()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = _uid AND (pr.is_suspended OR pr.is_banned)) THEN
    RAISE EXCEPTION 'MP-ORDER-002: this account cannot buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF NOT public.mp_may('buy') THEN
    RAISE EXCEPTION 'MP-ORDER-009: buying is closed right now' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN _uid;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_buyer_require() FROM PUBLIC, anon, authenticated;

-- ── 3 · the cart ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_cart_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce(array_agg(c.photo_id ORDER BY c.added_at DESC), '{}') FROM public.mp_cart c WHERE c.user_id = auth.uid()
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_cart_ids() TO authenticated;

-- put a photo into the cart, or change its licence when it is there already. Answers how many photos the cart holds.
CREATE FUNCTION public.mp_cart_put(_photo uuid, _licence text DEFAULT 'standard')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_buyer_require(); _p public.mp_photos; _n integer;
BEGIN
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') THEN
    RAISE EXCEPTION 'MP-ORDER-007: choose a licence and a currency' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT ph.* INTO _p FROM public.mp_photos ph
    JOIN public.mp_sellers s ON s.user_id = ph.seller_id AND s.status = 'approved'
    JOIN public.profiles pr ON pr.id = ph.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
   WHERE ph.id = _photo AND ph.status = 'live';
  IF _p.id IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-008: this photo is not for sale' USING ERRCODE = 'no_data_found';
  END IF;
  IF _p.seller_id = _uid THEN
    RAISE EXCEPTION 'MP-ORDER-003: you cannot buy your own photo' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence
                AND o.status IN ('paid', 'released')) THEN
    RAISE EXCEPTION 'MP-ORDER-005: you already own this licence — see My purchases' USING ERRCODE = 'unique_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mp_cart:' || _uid::text, 0));       -- two tabs cannot pass 300 together
  SELECT count(*) INTO _n FROM public.mp_cart c WHERE c.user_id = _uid AND c.photo_id <> _photo;
  IF _n >= 300 THEN
    RAISE EXCEPTION 'MP-CART-001: your cart is full (300 photos)' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.mp_cart (user_id, photo_id, licence, seen_std, seen_ext, seen_std_usd, seen_ext_usd)
  VALUES (_uid, _photo, _licence, _p.price_std, _p.price_ext, _p.price_std_usd, _p.price_ext_usd)
  ON CONFLICT (user_id, photo_id) DO UPDATE SET licence = excluded.licence, chosen = true;
  RETURN _n + 1;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_put(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_cart_put(uuid, text) TO authenticated;

-- the licence or the tick of photos in the cart; NULL leaves that part as it is
CREATE FUNCTION public.mp_cart_change(_photos uuid[], _licence text DEFAULT NULL, _chosen boolean DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _n integer;
BEGIN
  IF _uid IS NULL OR _licence IS NOT NULL AND _licence NOT IN ('standard', 'extended') OR cardinality(_photos) > 300 THEN
    RAISE EXCEPTION 'MP-CART-002: choose photos of your cart' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_cart c SET licence = coalesce(_licence, c.licence), chosen = coalesce(_chosen, c.chosen)
   WHERE c.user_id = _uid AND c.photo_id = ANY (_photos);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_change(uuid[], text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_cart_change(uuid[], text, boolean) TO authenticated;

CREATE FUNCTION public.mp_cart_drop(_photos uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _n integer;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege'; END IF;
  DELETE FROM public.mp_cart c WHERE c.user_id = _uid AND c.photo_id = ANY (_photos);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_drop(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_cart_drop(uuid[]) TO authenticated;

-- everything the cart page shows. `state`: ok · gone (not on sale any more) · owned (this licence is already yours) · own
CREATE FUNCTION public.mp_cart_list()
RETURNS TABLE (photo_id uuid, licence text, chosen boolean, added_at timestamptz, state text, title text, preview_key text,
               preview_w integer, preview_h integer, seller_id uuid, seller_name text, seller_handle text,
               price_std integer, price_ext integer, price_std_usd integer, price_ext_usd integer,
               seen_std integer, seen_ext integer, seen_std_usd integer, seen_ext_usd integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
    SELECT c.photo_id, c.licence, c.chosen, c.added_at,
           CASE WHEN p.status <> 'live' OR s.user_id IS NULL OR pr.is_suspended OR pr.is_banned THEN 'gone'
                WHEN p.seller_id = _uid THEN 'own'
                WHEN EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.photo_id = c.photo_id AND o.licence = c.licence
                                AND o.status IN ('paid', 'released')) THEN 'owned'
                ELSE 'ok' END,
           p.title,
           -- the picture of a photo our team took down is not shown again
           CASE WHEN p.status = 'removed' AND p.removed_by_admin THEN NULL ELSE p.preview_key END, p.preview_w, p.preview_h,
           p.seller_id, pr.full_name, pr.custom_url,
           p.price_std, p.price_ext, p.price_std_usd, p.price_ext_usd, c.seen_std, c.seen_ext, c.seen_std_usd, c.seen_ext_usd
      FROM public.mp_cart c
      JOIN public.mp_photos p ON p.id = c.photo_id
      JOIN public.profiles pr ON pr.id = p.seller_id
      LEFT JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
     WHERE c.user_id = _uid
     ORDER BY c.added_at DESC, c.photo_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_cart_list() TO authenticated;

-- "what would I pay?" for a list of photos, with every code that brings something, the best first.
-- { shown, due, lines: [{photo, shown, due, problem}], coupons: [{code, pct, offer, ends_at, save, photos}] }
CREATE FUNCTION public.mp_basket_quote(_items jsonb, _currency text, _coupon text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_buyer_require(); _out jsonb; _r record; _save bigint; _n bigint; _list jsonb := '[]'::jsonb;
BEGIN
  -- the coupon rows are locked in one fixed order, the order of mp_shop_coupons: two buyers never wait for each other
  PERFORM 1 FROM public.mp_coupons c WHERE c.ended_at IS NULL AND (c.listed OR c.code = upper(btrim(coalesce(_coupon, ''))))
    ORDER BY c.pct DESC, c.ends_at, c.code FOR UPDATE;
  SELECT jsonb_build_object('shown', coalesce(sum(l.shown_minor) FILTER (WHERE l.problem IS NULL), 0),
                            'due', coalesce(sum(l.due_minor) FILTER (WHERE l.problem IS NULL), 0),
                            'lines', jsonb_agg(jsonb_build_object('photo', l.photo_id, 'shown', l.shown_minor, 'due', l.due_minor, 'problem', l.problem)))
    INTO _out FROM public.mp_basket_lines(_uid, _items, _currency, _coupon) l;
  FOR _r IN SELECT c.code, c.pct, c.offer, c.ends_at FROM public.mp_coupons c
             WHERE c.listed AND c.ended_at IS NULL AND now() >= c.starts_at AND now() < c.ends_at
               AND EXISTS (SELECT 1 FROM jsonb_array_elements(_items) i JOIN public.mp_photos p ON p.id = (i ->> 'photo')::uuid
                             JOIN public.mp_coupon_sellers cs ON cs.coupon_id = c.id AND cs.seller_id = p.seller_id AND cs.accepted)
             ORDER BY c.pct DESC, c.ends_at, c.code LIMIT 10 LOOP
    BEGIN
      SELECT sum(l.shown_minor - l.due_minor), count(*) INTO _save, _n
        FROM public.mp_basket_lines(_uid, _items, _currency, _r.code) l WHERE l.problem IS NULL AND l.pct > 0;
      IF _save > 0 THEN
        _list := _list || jsonb_build_object('code', _r.code, 'pct', _r.pct, 'offer', _r.offer, 'ends_at', _r.ends_at, 'save', _save, 'photos', _n);
      END IF;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;                -- used up, or not for these photographers now
    END;
  END LOOP;
  RETURN _out || jsonb_build_object('coupons', (SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'save')::bigint DESC, x ->> 'code'), '[]'::jsonb)
                                                  FROM jsonb_array_elements(_list) x));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_basket_quote(jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_basket_quote(jsonb, text, text) TO authenticated;

-- ── 4 · one payment for the chosen photos ───────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_checkout_place(_items jsonb, _currency text, _coupon text, _expect_minor bigint)
RETURNS TABLE (checkout_id uuid, amount_minor bigint, currency text, photos integer, gateway_order_id text, title text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_buyer_require();
  _lines jsonb; _sum bigint; _n integer; _bad integer; _key text; _cid uuid; _first text;
  _k public.mp_checkouts;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('mp_checkout:' || _uid::text, 0));   -- a double click makes one checkout
  SELECT jsonb_agg(to_jsonb(l)), sum(l.due_minor), count(*), count(l.problem), min(l.title), (min(l.coupon_id::text))::uuid,
         md5(string_agg(concat_ws('/', l.photo_id, l.licence, l.shown_minor, l.due_minor, l.commission_pct, l.coupon_id), ',' ORDER BY l.photo_id))
    INTO _lines, _sum, _n, _bad, _first, _cid, _key FROM public.mp_basket_lines(_uid, _items, _currency, _coupon) l;
  IF _bad > 0 OR _expect_minor IS DISTINCT FROM _sum THEN
    RAISE EXCEPTION 'MP-CART-003: a price or a photo changed. Look at the new total and press Buy again' USING ERRCODE = 'check_violation';
  END IF;
  IF _currency = 'inr' AND _sum < 100 THEN                           -- Razorpay takes no less than ₹1
    RAISE EXCEPTION 'MP-ORDER-010: add one more photo to use this coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- the same basket again within 30 minutes: the same checkout, no new Razorpay order
  SELECT k.* INTO _k FROM public.mp_checkouts k
   WHERE k.buyer_id = _uid AND k.status = 'created' AND k.currency = _currency AND k.basket = _key AND k.due_minor = _sum
     AND k.created_at > now() - interval '30 minutes'
   ORDER BY k.created_at DESC LIMIT 1;
  IF _k.id IS NULL THEN
    IF (SELECT count(*) FROM public.mp_checkouts k WHERE k.buyer_id = _uid AND k.created_at > now() - interval '1 hour') >= 20 THEN
      RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.mp_checkouts (buyer_id, currency, photos, due_minor, coupon_id, basket)
    VALUES (_uid, _currency, _n, _sum, _cid, _key) RETURNING * INTO _k;
    INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, coupon_id,
                                  discount_pct, channel, gateway, checkout_id)
    SELECT _uid, l.seller_id, l.photo_id, l.title, l.licence, _currency, l.shown_minor, l.commission_pct, l.coupon_id, l.pct,
           'web', 'razorpay', _k.id
      FROM jsonb_to_recordset(_lines) AS l(photo_id uuid, licence text, seller_id uuid, title text, shown_minor bigint, commission_pct numeric,
                                           coupon_id uuid, pct integer);
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (_uid, 'checkout_place', _uid, jsonb_build_object('checkout', _k.id, 'photos', _n, 'currency', _currency, 'due_minor', _sum, 'coupon', _cid));
  END IF;
  RETURN QUERY SELECT _k.id, _k.due_minor, _k.currency, _k.photos, _k.gateway_order_id, _first;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_place(jsonb, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_checkout_place(jsonb, text, text, bigint) TO authenticated;

-- ── 5 · the payment server (service role only) ──────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_checkout_gateway(_checkout uuid, _buyer uuid)
RETURNS TABLE (status text, gateway_order_id text, currency text, due_minor bigint, back_minor bigint, back_done boolean, payment_id text, sold bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT k.status, k.gateway_order_id, k.currency, k.due_minor, k.back_minor, k.back_at IS NOT NULL, k.gateway_payment_id,
         (SELECT count(*) FROM public.mp_orders o WHERE o.checkout_id = k.id AND o.status IN ('paid', 'released', 'refunded'))
    FROM public.mp_checkouts k WHERE k.id = _checkout AND k.buyer_id = _buyer
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_gateway(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_gateway(uuid, uuid) TO service_role;

CREATE FUNCTION public.mp_checkout_attach(_checkout uuid, _gateway_order_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _k public.mp_checkouts;
BEGIN
  SELECT * INTO _k FROM public.mp_checkouts k WHERE k.id = _checkout FOR UPDATE;
  IF _k.id IS NULL OR _k.status <> 'created' THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _k.gateway_order_id IS NOT NULL AND _k.gateway_order_id <> _gateway_order_id THEN
    RAISE EXCEPTION 'MP-PAY-009: this checkout already has a Razorpay order' USING ERRCODE = 'unique_violation';
  END IF;
  UPDATE public.mp_checkouts k SET gateway_order_id = _gateway_order_id WHERE k.id = _checkout;
  UPDATE public.mp_orders o SET gateway_order_id = _gateway_order_id
   WHERE o.checkout_id = _checkout AND o.gateway_order_id IS NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_attach(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_attach(uuid, text) TO service_role;

-- how many photos of this checkout can still be sold (0 = do not take the money)
CREATE FUNCTION public.mp_checkout_precheck(_checkout uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _r record; _n integer := 0;
BEGIN
  FOR _r IN SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout ORDER BY o.id LOOP
    IF public.mp_order_precheck(_r.id) = 'ok' THEN _n := _n + 1; END IF;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_precheck(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_precheck(uuid) TO service_role;

-- a payment that is given back in full: the checkout and its orders are closed for good; safe to call twice
CREATE FUNCTION public.mp_checkout_void(_checkout uuid, _payment_ref text, _reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _k public.mp_checkouts; _r record;
BEGIN
  SELECT * INTO _k FROM public.mp_checkouts k WHERE k.id = _checkout FOR UPDATE;
  IF _k.id IS NULL THEN RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found'; END IF;
  IF _k.status = 'void' THEN RETURN 'already_voided'; END IF;
  IF _k.status = 'paid' THEN
    RAISE EXCEPTION 'MP-PAY-041: this checkout is already paid — reverse its orders instead' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR _r IN SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout AND o.status IN ('created', 'expired') ORDER BY o.id LOOP
    PERFORM public.mp_order_void(_r.id, _payment_ref, _reason);
  END LOOP;
  UPDATE public.mp_checkouts k SET status = 'void' WHERE k.id = _checkout;
  RETURN 'voided';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_void(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_void(uuid, text, text) TO service_role;

-- Razorpay says: captured. Answers { status, sold, back_minor, back_done }. Safe to call again.
CREATE FUNCTION public.mp_checkout_paid(_checkout uuid, _gateway_order_id text, _payment_id text, _paid_minor bigint,
                                        _fee_minor bigint, _tax_minor bigint, _detail jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _k public.mp_checkouts; _r record; _s record; _hold integer; _chk text;
  _upto bigint := 0; _fee_upto bigint := 0; _tax_upto bigint := 0; _f bigint; _t bigint; _x bigint;
  _back bigint := 0; _sold integer := 0;
BEGIN
  IF _payment_id IS NULL OR _payment_id !~ '^pay_[A-Za-z0-9]{6,40}$' THEN
    RAISE EXCEPTION 'MP-PAY-006: not a Razorpay payment id' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _k FROM public.mp_checkouts k WHERE k.id = _checkout FOR UPDATE;
  IF _k.id IS NULL THEN RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found'; END IF;
  IF _k.status = 'paid' THEN
    IF _k.gateway_payment_id <> _payment_id THEN
      RAISE EXCEPTION 'MP-PAY-002: this order is already paid by another payment' USING ERRCODE = 'unique_violation';
    END IF;
    RETURN jsonb_build_object('status', 'paid', 'back_minor', _k.back_minor, 'back_done', _k.back_at IS NOT NULL,
      'sold', (SELECT count(*) FROM public.mp_orders o WHERE o.checkout_id = _k.id AND o.status IN ('paid', 'released', 'refunded')));
  END IF;
  IF _k.status = 'void' THEN RAISE EXCEPTION 'MP-PAY-041: this checkout is closed' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _k.gateway_order_id IS DISTINCT FROM _gateway_order_id THEN
    RAISE EXCEPTION 'MP-PAY-003: the payment belongs to another Razorpay order' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x WHERE x.gateway_payment_id = _payment_id) THEN
    RAISE EXCEPTION 'MP-PAY-004: this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  IF _paid_minor IS DISTINCT FROM _k.due_minor THEN
    RAISE EXCEPTION 'MP-PAY-005: paid % but the order is %', _paid_minor, _k.due_minor USING ERRCODE = 'check_violation';
  END IF;
  IF _fee_minor IS NULL OR _fee_minor < 0 OR _tax_minor IS NULL OR _tax_minor < 0 OR _tax_minor > _fee_minor THEN
    RAISE EXCEPTION 'MP-PAY-008: the payment fee is not known yet' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT hold_days INTO _hold FROM public.mp_settings WHERE id;

  FOR _r IN SELECT o.* FROM public.mp_orders o WHERE o.checkout_id = _checkout ORDER BY o.id FOR UPDATE LOOP
    -- the fee, shared by price; the shares always add up to the whole fee
    _upto := _upto + _r.due_minor;
    _x := round(_fee_minor::numeric * _upto / _k.due_minor)::bigint; _f := _x - _fee_upto; _fee_upto := _x;
    _x := round(_tax_minor::numeric * _upto / _k.due_minor)::bigint; _t := least(_x - _tax_upto, _f); _tax_upto := _x;
    _chk := public.mp_order_precheck(_r.id);
    IF _chk = 'ok' THEN
      BEGIN
        SELECT * INTO _s FROM public.mp_money_split(_r.shown_minor, _r.due_minor, _f, _r.commission_pct);
      EXCEPTION WHEN check_violation OR invalid_parameter_value THEN
        _chk := 'no_share_left';                                     -- the photographer would get less than nothing
      END;
    END IF;
    IF _chk <> 'ok' THEN
      PERFORM public.mp_order_void(_r.id, _payment_id, _chk);
      _back := _back + _r.due_minor;
      CONTINUE;
    END IF;
    UPDATE public.mp_orders o
       SET status = 'paid', gateway_payment_id = _payment_id, gateway_detail = _detail, paid_minor = _r.due_minor, fee_minor = _f,
           tax_minor = _t, commission_minor = _s.commission_paise, photographer_minor = _s.photographer_paise,
           licence_no = public.mp_licence_next(), paid_at = now(), hold_until = now() + make_interval(days => _hold)
     WHERE o.id = _r.id;
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (_r.buyer_id, 'order_paid', _r.seller_id, jsonb_build_object('order', _r.id, 'checkout', _checkout, 'currency', _r.currency,
            'paid_minor', _r.due_minor, 'fee_minor', _f, 'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise,
            'discount_pct', _r.discount_pct));
    _sold := _sold + 1;
  END LOOP;

  UPDATE public.mp_checkouts k SET status = 'paid', gateway_payment_id = _payment_id, fee_minor = _fee_minor, tax_minor = _tax_minor,
         back_minor = _back, paid_at = now() WHERE k.id = _checkout;
  IF _sold > 0 THEN
    BEGIN                                                            -- an e-mail problem never stops a payment
      PERFORM public.mp_checkout_mail(_checkout, 'mp-checkout-' || _checkout::text);
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'mp_checkout_mail: % not mailed: % / %', _checkout, SQLSTATE, SQLERRM;
    END;
  END IF;
  RETURN jsonb_build_object('status', 'paid', 'sold', _sold, 'back_minor', _back, 'back_done', false);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_paid(uuid, text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_paid(uuid, text, text, bigint, bigint, bigint, jsonb) TO service_role;

-- the money of photos that could not be sold. Without a refund id: "may I send it back now?" (one caller in two minutes);
-- with the refund id: it went back.
CREATE FUNCTION public.mp_checkout_back(_checkout uuid, _refund_ref text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _k public.mp_checkouts;
BEGIN
  IF nullif(btrim(coalesce(_refund_ref, '')), '') IS NULL THEN
    UPDATE public.mp_checkouts k SET back_try_at = now()
     WHERE k.id = _checkout AND k.status = 'paid' AND k.back_minor > 0 AND k.back_at IS NULL
       AND (k.back_try_at IS NULL OR k.back_try_at < now() - interval '2 minutes') RETURNING * INTO _k;
    RETURN _k.id IS NOT NULL;
  END IF;
  UPDATE public.mp_checkouts k SET back_at = now(), back_ref = left(_refund_ref, 60)
   WHERE k.id = _checkout AND k.status = 'paid' AND k.back_minor > 0 AND k.back_at IS NULL RETURNING * INTO _k;
  IF _k.id IS NOT NULL THEN
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (NULL, 'checkout_part_back', _k.buyer_id, jsonb_build_object('checkout', _k.id, 'back_minor', _k.back_minor, 'refund', left(_refund_ref, 60)));
  END IF;
  RETURN _k.id IS NOT NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_back(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_checkout_back(uuid, text) TO service_role;

-- What this buyer started and the site never heard the end of (browser closed while paying, no network): My purchases asks
-- Razorpay about them once more, so a payment is never left without its licences. The last three days, the newest first.
CREATE FUNCTION public.mp_my_unconfirmed()
RETURNS TABLE (kind text, id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT x.kind, x.id FROM (
    SELECT 'checkout' AS kind, k.id, k.created_at FROM public.mp_checkouts k
     WHERE k.buyer_id = auth.uid() AND k.created_at > now() - interval '3 days' AND k.gateway_order_id IS NOT NULL
       AND (k.status = 'created' OR (k.status = 'paid' AND k.back_minor > 0 AND k.back_at IS NULL))
    UNION ALL
    SELECT 'order', o.id, o.created_at FROM public.mp_orders o
     WHERE o.buyer_id = auth.uid() AND o.created_at > now() - interval '3 days' AND o.checkout_id IS NULL AND o.gateway = 'razorpay'
       AND o.gateway_order_id IS NOT NULL AND o.status IN ('created', 'expired') AND NOT coalesce(o.gateway_detail ? 'mp_void', false)
  ) x ORDER BY x.created_at DESC LIMIT 6
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_unconfirmed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_unconfirmed() TO authenticated;

-- every order of a Razorpay event (a payment can hold many now); none when unknown or when the two ids disagree
CREATE FUNCTION public.mp_orders_by_gateway(_payment_id text, _gateway_order_id text)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT o.id FROM public.mp_orders o
   WHERE nullif(btrim(_payment_id), '') IS NOT NULL
     AND (o.gateway_payment_id = btrim(_payment_id)
          OR (o.gateway_payment_id IS NULL AND o.gateway_order_id = nullif(btrim(_gateway_order_id), '')))
     AND (nullif(btrim(_gateway_order_id), '') IS NULL OR o.gateway_order_id IS NULL OR o.gateway_order_id = btrim(_gateway_order_id))
   ORDER BY o.id
$fn$;
REVOKE ALL ON FUNCTION public.mp_orders_by_gateway(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_orders_by_gateway(text, text) TO service_role;
-- the event reader looks up by both ids; they were unique indexes over every order before
-- P28: mp_orders · only cart orders · the webhook finds all photos of a payment or gateway order.
CREATE INDEX mp_orders_shared_payment_idx ON public.mp_orders (gateway_payment_id) WHERE checkout_id IS NOT NULL AND gateway_payment_id IS NOT NULL;
CREATE INDEX mp_orders_shared_order_idx ON public.mp_orders (gateway_order_id) WHERE checkout_id IS NOT NULL AND gateway_order_id IS NOT NULL;

-- ── 6 · e-mail ──────────────────────────────────────────────────────────────────────────────────────────────────
-- The one door from the marketplace to the mail queue. false = not sent (no address, or the address refuses our mail).
CREATE FUNCTION public.mp_mail_queue(_user uuid, _subject text, _html text, _text text, _label text, _key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _email text; _token text; _mid text := gen_random_uuid()::text;
BEGIN
  SELECT u.email INTO _email FROM auth.users u WHERE u.id = _user;
  IF _email IS NULL OR EXISTS (SELECT 1 FROM public.suppressed_emails s WHERE s.email = lower(_email)) THEN RETURN false; END IF;
  SELECT t.token INTO _token FROM public.email_unsubscribe_tokens t WHERE t.email = lower(_email) AND t.used_at IS NULL LIMIT 1;
  IF _token IS NULL THEN
    INSERT INTO public.email_unsubscribe_tokens (token, email)
    VALUES (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), lower(_email)) ON CONFLICT (email) DO NOTHING;
    SELECT t.token INTO _token FROM public.email_unsubscribe_tokens t WHERE t.email = lower(_email) LIMIT 1;
  END IF;
  INSERT INTO public.email_send_log (message_id, template_name, recipient_email, status) VALUES (_mid, _label, _email, 'pending');
  PERFORM public.enqueue_email('transactional_emails', jsonb_build_object(
    'message_id', _mid, 'to', _email, 'from', '50mm Retina World <noreply@www.50mmretina.com>', 'sender_domain', 'notify.www.50mmretina.com',
    'subject', left(_subject, 120), 'html', _html, 'text', _text, 'purpose', 'transactional', 'label', _label,
    'idempotency_key', _key, 'unsubscribe_token', _token, 'queued_at', now()::text));
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_mail_queue(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_html(_t text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT replace(replace(replace(replace(coalesce(_t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$fn$;
REVOKE ALL ON FUNCTION public.mp_html(text) FROM PUBLIC, anon, authenticated;

-- one e-mail for one payment, every photo with its licence number
CREATE FUNCTION public.mp_checkout_mail(_checkout uuid, _key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _k public.mp_checkouts; _name text; _w jsonb; _line text; _rows text; _plain text;
  _url constant text := 'https://www.50mmretina.com/marketplace/purchases?tab=bought';
BEGIN
  SELECT * INTO _k FROM public.mp_checkouts k WHERE k.id = _checkout AND k.status = 'paid';
  IF _k.id IS NULL OR _k.buyer_id IS NULL THEN RETURN false; END IF;
  SELECT coalesce(nullif(p.full_name, ''), 'there') INTO _name FROM public.profiles p WHERE p.id = _k.buyer_id;
  SELECT g.live -> 'words' INTO _w FROM public.mp_page g WHERE g.id;
  _line := coalesce(nullif(btrim(_w ->> 'thanks'), ''), 'Thank you. Your photos are ready to download.');
  SELECT string_agg('<p style="font-size:15px;line-height:1.5;margin:0 0 12px;"><b>' || public.mp_html(o.title) || '</b><br/>'
                    || CASE o.licence WHEN 'standard' THEN 'Standard' ELSE 'Extended' END || ' licence, number ' || o.licence_no || '</p>', '' ORDER BY o.title, o.id),
         string_agg(o.title || ': licence number ' || o.licence_no, E'\n' ORDER BY o.title, o.id)
    INTO _rows, _plain FROM public.mp_orders o WHERE o.checkout_id = _checkout AND o.status IN ('paid', 'released');
  IF _rows IS NULL THEN RETURN false; END IF;
  RETURN public.mp_mail_queue(_k.buyer_id, coalesce(nullif(btrim(_w ->> 'mailTitle'), ''), 'Your photo licence from 50mm Retina World'),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/></head><body style="background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,sans-serif;"><div style="padding:32px 24px;max-width:480px;margin:0 auto;color:#1c1c1f;"><h1 style="font-size:20px;margin:0 0 12px;">Hi '
      || public.mp_html(_name) || ',</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || public.mp_html(_line) || '</p>' || _rows
      || '<a href="' || _url || '" style="display:inline-block;background:#141416;color:#ffffff;padding:12px 28px;margin-top:12px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;">Open my purchases</a><p style="font-size:13px;color:#5f5f66;line-height:1.5;margin:24px 0 0;">Sign in with the account you bought with. The licences and their rules are kept there.</p></div></body></html>',
    'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _plain || E'\n\nOpen my purchases: ' || _url, 'marketplace-licence', _key);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_checkout_mail(uuid, text) FROM PUBLIC, anon, authenticated;

-- an order that is part of a cart payment is in that payment's one e-mail
DROP TRIGGER mp_orders_mail ON public.mp_orders;
CREATE TRIGGER mp_orders_mail AFTER UPDATE OF status ON public.mp_orders
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IN ('created', 'expired') AND NEW.checkout_id IS NULL) EXECUTE FUNCTION public.tg_mp_orders_mail();

-- a bought photo leaves the cart, bought alone or with others
CREATE FUNCTION public.tg_mp_orders_cart()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  DELETE FROM public.mp_cart c WHERE c.user_id = NEW.buyer_id AND c.photo_id = NEW.photo_id AND c.licence = NEW.licence;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_orders_cart() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_orders_cart AFTER UPDATE OF status ON public.mp_orders
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IN ('created', 'expired')) EXECUTE FUNCTION public.tg_mp_orders_cart();

-- ── 7 · small changes in functions that stay as they are ────────────────────────────────────────────────────────
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    -- buying one photo never takes over an order that belongs to a cart payment, and has its own hourly limit
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$     AND o.coupon_id IS NOT DISTINCT FROM _c.id AND o.commission_pct = _pct AND o.channel = _channel$a$,
     $b$     AND o.coupon_id IS NOT DISTINCT FROM _c.id AND o.commission_pct = _pct AND o.channel = _channel AND o.checkout_id IS NULL$b$),
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour')$a$,
     $b$WHERE o.buyer_id = _uid AND o.checkout_id IS NULL AND o.created_at > now() - interval '1 hour')$b$),
    -- the confirm of one order never touches an order of a cart payment (it would give the whole payment back)
    ('public.mp_order_gateway(uuid, uuid)',
     $a$WHERE o.id = _order AND o.buyer_id = _buyer$a$,
     $b$WHERE o.id = _order AND o.buyer_id = _buyer AND o.checkout_id IS NULL$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8240-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

DO $post$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['mp_checkout_gateway(uuid,uuid)', 'mp_checkout_attach(uuid,text)', 'mp_checkout_precheck(uuid)', 'mp_checkout_void(uuid,text,text)',
      'mp_checkout_paid(uuid,text,text,bigint,bigint,bigint,jsonb)', 'mp_checkout_back(uuid,text)', 'mp_orders_by_gateway(text,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || _f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8240-POST-001: % is not for the payment server only', _f;
    END IF;
  END LOOP;
  FOREACH _f IN ARRAY ARRAY['mp_cart_ids()', 'mp_cart_list()', 'mp_cart_put(uuid,text)', 'mp_cart_change(uuid[],text,boolean)', 'mp_cart_drop(uuid[])',
      'mp_basket_quote(jsonb,text,text)', 'mp_checkout_place(jsonb,text,text,bigint)', 'mp_my_unconfirmed()'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8240-POST-002: who may call %', _f;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.mp_cart', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_checkouts', 'SELECT')
     OR has_function_privilege('authenticated', 'public.mp_mail_queue(uuid,text,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_basket_lines(uuid,jsonb,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8240-POST-003: a member can reach what only the functions may';
  END IF;
END
$post$;

COMMIT;
