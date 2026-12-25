-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8050 · PHOTO MARKETPLACE — step 5: coupons.  Lanes: staging, production.  Needs 20261224_8040.
--
-- The Owner's rule (24 Dec): 50mm SUGGESTS a coupon; it works on a photographer's photos only if THAT photographer
-- accepts it; the discount comes only out of the photographer's share. 50mm's commission stays a % of the SHOWN
-- price, so:   buyer pays = shown − coupon%     photographer = (paid − payment fee) − commission% × shown
--
--   admin_mp_coupon_save(code, %, from, to, uses, note)   ADMIN. Makes a suggestion. Its % never changes later
--                                                          (photographers accepted THAT %); end it and make another.
--   admin_mp_coupon_end(coupon)                           ADMIN. Stops it at once (orders already paid keep it).
--   mp_my_coupons() / mp_coupon_decide(coupon, yes/no)    APPROVED SELLER. Sees the open suggestions, accepts or not.
--   mp_coupon_quote(photo, licence, currency, code)       BUYER. "What would I pay?" — the same checks as buying.
--   mp_order_place(…, _coupon)                            BUYER. The coupon is checked HERE again; the order keeps
--                                                          the coupon and its %, and due_minor = what Razorpay charges.
--   mp_order_paid                                         now compares the payment with due_minor.
--
-- Guards (mp_coupon_pick, one place): code open and in its dates; this photographer accepted it; % ≤ Admin's
-- "largest coupon" (coupon_max_pct) NOW; coupon % + commission % ≤ 90 (≥ 10% of the price is left for the
-- payment fee and the photographer — the share can never go below zero); use limit.
--
-- Rollback: supabase/rollback/20261224_8050_marketplace_coupons_ROLLBACK.sql (refuses once a coupon order exists)
-- PROBE:    supabase/migrations/PROBE_20261224_8050_marketplace_coupons.sql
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
  IF to_regclass('public.mp_orders') IS NULL OR to_regprocedure('public.mp_order_place(uuid, text, text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8050-PRE-001: 20261224_8040 (orders) is not applied';
  END IF;
  IF to_regclass('public.mp_coupons') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8050-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- 1 · coupons and each photographer's answer ─────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_coupons (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text        NOT NULL CHECK (code ~ '^[A-Z0-9]{4,20}$'),
  pct         integer     NOT NULL CHECK (pct BETWEEN 1 AND 90),
  starts_at   timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz NOT NULL,
  max_uses    integer     CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 100000),
  note        text        CHECK (note IS NULL OR char_length(note) <= 300),
  ended_at    timestamptz,
  created_by  uuid        REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mp_coupons_dates CHECK (ends_at > starts_at)
);
COMMENT ON TABLE public.mp_coupons IS
  'Photo Marketplace (20261224_8050): coupons 50mm suggests. Written only by admin_mp_coupon_save / _end. '
  'Works on a photographer''s photos only where mp_coupon_sellers says accepted.';
-- P28: mp_coupons · a handful of rows · one code = one coupon (buyers type it).
CREATE UNIQUE INDEX mp_coupons_code_uidx ON public.mp_coupons (code);
-- P28: mp_coupons · FK index (P35) · who made it.
CREATE INDEX mp_coupons_created_by_idx ON public.mp_coupons (created_by);
ALTER TABLE public.mp_coupons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_coupons FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_coupon_sellers (
  coupon_id   uuid        NOT NULL REFERENCES public.mp_coupons (id) ON DELETE CASCADE,
  seller_id   uuid        NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  accepted    boolean     NOT NULL,
  decided_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (coupon_id, seller_id)
);
COMMENT ON TABLE public.mp_coupon_sellers IS
  'Photo Marketplace (20261224_8050): a photographer''s yes / no to one coupon. Written only by mp_coupon_decide().';
-- P28: mp_coupon_sellers · FK index (P35) · a photographer's answers.
CREATE INDEX mp_coupon_sellers_seller_idx ON public.mp_coupon_sellers (seller_id);
ALTER TABLE public.mp_coupon_sellers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_coupon_sellers FROM PUBLIC, anon, authenticated;

-- 2 · orders remember the coupon; due_minor = what is charged (computed, so it can never disagree) ────────────────
ALTER TABLE public.mp_orders
  ADD COLUMN coupon_id    uuid    REFERENCES public.mp_coupons (id),
  ADD COLUMN discount_pct integer NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 90),
  ADD COLUMN due_minor    bigint  GENERATED ALWAYS AS (shown_minor - (shown_minor * discount_pct) / 100) STORED,
  ADD CONSTRAINT mp_orders_coupon_pair CHECK ((coupon_id IS NULL) = (discount_pct = 0));
COMMENT ON COLUMN public.mp_orders.due_minor IS
  'What the buyer is charged: shown price less the coupon % (8050). Commission stays a % of shown_minor.';
-- P28: mp_orders · FK index (P35) · uses of one coupon (its use limit).
CREATE INDEX mp_orders_coupon_idx ON public.mp_orders (coupon_id);

CREATE OR REPLACE FUNCTION public.tg_mp_orders_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'MP-ORDER-090: orders are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (OLD.status = NEW.status
          OR (OLD.status = 'created' AND NEW.status IN ('paid', 'expired'))
          OR (OLD.status = 'expired' AND NEW.status = 'paid')            -- a late payment is still honoured
          OR (OLD.status = 'paid'    AND NEW.status IN ('released', 'refunded'))
          OR (OLD.status = 'released' AND NEW.status = 'refunded')) THEN
    RAISE EXCEPTION 'MP-ORDER-091: an order cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id AND NEW.buyer_id IS NOT NULL
     OR NEW.seller_id IS DISTINCT FROM OLD.seller_id AND NEW.seller_id IS NOT NULL
     OR NEW.photo_id IS DISTINCT FROM OLD.photo_id AND NEW.photo_id IS NOT NULL
     OR NEW.licence IS DISTINCT FROM OLD.licence OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.shown_minor IS DISTINCT FROM OLD.shown_minor OR NEW.commission_pct IS DISTINCT FROM OLD.commission_pct
     OR NEW.coupon_id IS DISTINCT FROM OLD.coupon_id OR NEW.discount_pct IS DISTINCT FROM OLD.discount_pct
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'MP-ORDER-092: what was ordered never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('paid', 'released', 'refunded') AND (
       NEW.paid_minor IS DISTINCT FROM OLD.paid_minor OR NEW.fee_minor IS DISTINCT FROM OLD.fee_minor
       OR NEW.tax_minor IS DISTINCT FROM OLD.tax_minor OR NEW.commission_minor IS DISTINCT FROM OLD.commission_minor
       OR NEW.photographer_minor IS DISTINCT FROM OLD.photographer_minor
       OR NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id
       OR NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id OR NEW.licence_no IS DISTINCT FROM OLD.licence_no
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.hold_until IS DISTINCT FROM OLD.hold_until
       OR (OLD.released_at IS NOT NULL AND (NEW.released_at IS DISTINCT FROM OLD.released_at
           OR NEW.wallet_usd IS DISTINCT FROM OLD.wallet_usd OR NEW.usd_rate IS DISTINCT FROM OLD.usd_rate))) THEN
    RAISE EXCEPTION 'MP-ORDER-093: a paid order''s money is never edited — refund it instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'created' AND NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id AND OLD.gateway_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'MP-ORDER-094: the Razorpay order of an order never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$fn$;

-- 3 · the ONE coupon check (internal: called by quote and place, never by a member directly) ─────────────────────
CREATE FUNCTION public.mp_coupon_pick(_code text, _seller uuid, _commission_pct numeric)
RETURNS public.mp_coupons
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _c public.mp_coupons;
  _max integer;
  _k text := upper(btrim(coalesce(_code, '')));
BEGIN
  IF _k !~ '^[A-Z0-9]{4,20}$' THEN
    RAISE EXCEPTION 'MP-COUPON-001: this coupon code is not valid' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _c FROM public.mp_coupons c WHERE c.code = _k;
  IF _c.id IS NULL OR _c.ended_at IS NOT NULL OR now() < _c.starts_at OR now() >= _c.ends_at THEN
    RAISE EXCEPTION 'MP-COUPON-001: this coupon code is not valid (or has ended)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_coupon_sellers cs
                  WHERE cs.coupon_id = _c.id AND cs.seller_id = _seller AND cs.accepted) THEN
    RAISE EXCEPTION 'MP-COUPON-002: this photographer does not take this coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT s.coupon_max_pct INTO _max FROM public.mp_settings s WHERE s.id;
  IF _c.pct > _max THEN
    RAISE EXCEPTION 'MP-COUPON-003: this coupon is not allowed now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _c.pct + _commission_pct > 90 THEN
    RAISE EXCEPTION 'MP-COUPON-004: this coupon cannot be used with this price' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _c.max_uses IS NOT NULL AND (SELECT count(*) FROM public.mp_orders o
                                   WHERE o.coupon_id = _c.id AND o.status IN ('paid', 'released')) >= _c.max_uses THEN
    RAISE EXCEPTION 'MP-COUPON-005: this coupon has been used up' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN _c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_coupon_pick(text, uuid, numeric) FROM PUBLIC, anon, authenticated;

-- 4 · buying with a coupon ───────────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_order_place(uuid, text, text);
CREATE FUNCTION public.mp_order_place(_photo uuid, _licence text, _currency text, _coupon text DEFAULT NULL)
RETURNS TABLE (order_id uuid, amount_minor bigint, currency text, title text, gateway_order_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _p public.mp_photos;
  _set public.mp_settings;
  _price integer;
  _minor bigint;
  _o public.mp_orders;
  _c public.mp_coupons;
  _pct numeric;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = _uid AND (pr.is_suspended OR pr.is_banned)) THEN
    RAISE EXCEPTION 'MP-ORDER-002: this account cannot buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') OR _currency IS NULL OR _currency NOT IN ('inr', 'usd') THEN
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
  _price := CASE WHEN _currency = 'inr' THEN CASE WHEN _licence = 'standard' THEN _p.price_std ELSE _p.price_ext END
                 ELSE CASE WHEN _licence = 'standard' THEN _p.price_std_usd ELSE _p.price_ext_usd END END;
  IF _price IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-004: this photo is not sold in %', CASE WHEN _currency = 'inr' THEN '₹' ELSE '$' END
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _minor := CASE WHEN _currency = 'inr' THEN _price::bigint * 100 ELSE _price::bigint END;   -- ₹ whole rupees, $ cents

  IF EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence
                AND o.status IN ('paid', 'released')) THEN
    RAISE EXCEPTION 'MP-ORDER-005: you already own this licence — see My purchases' USING ERRCODE = 'unique_violation';
  END IF;

  SELECT * INTO _set FROM public.mp_settings WHERE id;
  _pct := CASE WHEN _currency = 'inr' THEN _set.commission_pct ELSE _set.commission_pct_usd END;
  IF nullif(btrim(coalesce(_coupon, '')), '') IS NOT NULL THEN       -- a coupon only if THIS photographer accepted it
    _c := public.mp_coupon_pick(_coupon, _p.seller_id, _pct);
  END IF;

  -- the same unpaid checkout again within 30 minutes reuses its order (no new Razorpay order every click)
  SELECT o.* INTO _o FROM public.mp_orders o
   WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence AND o.currency = _currency
     AND o.status = 'created' AND o.shown_minor = _minor AND o.created_at > now() - interval '30 minutes'
     AND o.coupon_id IS NOT DISTINCT FROM _c.id AND o.commission_pct = _pct
   ORDER BY o.created_at DESC LIMIT 1;
  IF _o.id IS NOT NULL THEN
    RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct,
                                coupon_id, discount_pct)
  VALUES (_uid, _p.seller_id, _p.id, _p.title, _licence, _currency, _minor, _pct, _c.id, coalesce(_c.pct, 0))
  RETURNING * INTO _o;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_place', _p.seller_id, jsonb_build_object('order', _o.id, 'photo', _p.id, 'licence', _licence,
          'currency', _currency, 'shown_minor', _minor, 'coupon', _c.code, 'due_minor', _o.due_minor));
  RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_place(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_place(uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mp_order_paid(_order uuid, _gateway_order_id text, _payment_id text, _paid_minor bigint,
                                     _fee_minor bigint, _tax_minor bigint, _detail jsonb DEFAULT NULL)
RETURNS TABLE (status text, licence_no text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _s record;
  _hold integer;
  _no text;
BEGIN
  IF _payment_id IS NULL OR _payment_id !~ '^pay_[A-Za-z0-9]{6,40}$' THEN
    RAISE EXCEPTION 'MP-PAY-006: not a Razorpay payment id' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders WHERE id = _order FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status IN ('paid', 'released', 'refunded') THEN
    IF _o.gateway_payment_id = _payment_id THEN                      -- the same payment again: same answer
      RETURN QUERY SELECT _o.status, _o.licence_no;
      RETURN;
    END IF;
    RAISE EXCEPTION 'MP-PAY-002: this order is already paid by another payment' USING ERRCODE = 'unique_violation';
  END IF;
  IF _o.gateway_order_id IS DISTINCT FROM _gateway_order_id THEN
    RAISE EXCEPTION 'MP-PAY-003: the payment belongs to another Razorpay order' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x WHERE x.gateway_payment_id = _payment_id) THEN
    RAISE EXCEPTION 'MP-PAY-004: this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  IF _paid_minor IS DISTINCT FROM _o.due_minor THEN                  -- due = shown price less the coupon (8050)
    RAISE EXCEPTION 'MP-PAY-005: paid % but the order is %', _paid_minor, _o.due_minor USING ERRCODE = 'check_violation';
  END IF;
  IF _fee_minor IS NULL OR _fee_minor < 0 OR _tax_minor IS NULL OR _tax_minor < 0 OR _tax_minor > _fee_minor THEN
    RAISE EXCEPTION 'MP-PAY-008: the payment fee is not known yet' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _paid_minor, _fee_minor, _o.commission_pct);
  SELECT hold_days INTO _hold FROM public.mp_settings WHERE id;
  _no := '50MM-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
         || lpad(nextval('public.mp_licence_seq')::text, 6, '0');
  UPDATE public.mp_orders
     SET status = 'paid', gateway_payment_id = _payment_id, gateway_detail = _detail, paid_minor = _paid_minor,
         fee_minor = _fee_minor, tax_minor = _tax_minor, commission_minor = _s.commission_paise,
         photographer_minor = _s.photographer_paise, licence_no = _no, paid_at = now(),
         hold_until = now() + make_interval(days => _hold)
   WHERE id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_o.buyer_id, 'order_paid', _o.seller_id, jsonb_build_object('order', _o.id, 'licence_no', _no,
          'currency', _o.currency, 'paid_minor', _paid_minor, 'fee_minor', _fee_minor,
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise,
          'discount_pct', _o.discount_pct));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) TO service_role;

CREATE FUNCTION public.mp_coupon_quote(_photo uuid, _licence text, _currency text, _code text)
RETURNS TABLE (code text, pct integer, shown_minor bigint, due_minor bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _p public.mp_photos;
  _set public.mp_settings;
  _price integer;
  _minor bigint;
  _c public.mp_coupons;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') OR _currency IS NULL OR _currency NOT IN ('inr', 'usd') THEN
    RAISE EXCEPTION 'MP-ORDER-007: choose a licence and a currency' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT ph.* INTO _p FROM public.mp_photos ph
    JOIN public.mp_sellers s ON s.user_id = ph.seller_id AND s.status = 'approved'
   WHERE ph.id = _photo AND ph.status = 'live';
  IF _p.id IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-008: this photo is not for sale' USING ERRCODE = 'no_data_found';
  END IF;
  _price := CASE WHEN _currency = 'inr' THEN CASE WHEN _licence = 'standard' THEN _p.price_std ELSE _p.price_ext END
                 ELSE CASE WHEN _licence = 'standard' THEN _p.price_std_usd ELSE _p.price_ext_usd END END;
  IF _price IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-004: this photo is not sold in %', CASE WHEN _currency = 'inr' THEN '₹' ELSE '$' END
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _minor := CASE WHEN _currency = 'inr' THEN _price::bigint * 100 ELSE _price::bigint END;
  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  _c := public.mp_coupon_pick(_code, _p.seller_id,
                              CASE WHEN _currency = 'inr' THEN _set.commission_pct ELSE _set.commission_pct_usd END);
  RETURN QUERY SELECT _c.code, _c.pct, _minor, _minor - (_minor * _c.pct) / 100;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_coupon_quote(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_coupon_quote(uuid, text, text, text) TO authenticated;

-- 5 · photographers: see the open suggestions, say yes or no ─────────────────────────────────────────────────────
CREATE FUNCTION public.mp_my_coupons()
RETURNS TABLE (id uuid, code text, pct integer, starts_at timestamptz, ends_at timestamptz, note text,
               accepted boolean, my_uses bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _uid AND s.status = 'approved') THEN
    RAISE EXCEPTION 'MP-COUPON-020: approved photographers only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT c.id, c.code, c.pct, c.starts_at, c.ends_at, c.note, cs.accepted,
           (SELECT count(*) FROM public.mp_orders o
             WHERE o.coupon_id = c.id AND o.seller_id = _uid AND o.status IN ('paid', 'released'))
      FROM public.mp_coupons c
      LEFT JOIN public.mp_coupon_sellers cs ON cs.coupon_id = c.id AND cs.seller_id = _uid
     WHERE c.ended_at IS NULL AND c.ends_at > now()
     ORDER BY c.starts_at DESC
     LIMIT 100;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_coupons() TO authenticated;

CREATE FUNCTION public.mp_coupon_decide(_coupon uuid, _accept boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _c public.mp_coupons;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live()
     OR NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _uid AND s.status = 'approved') THEN
    RAISE EXCEPTION 'MP-COUPON-020: approved photographers only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _accept IS NULL THEN
    RAISE EXCEPTION 'MP-COUPON-021: say yes or no' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _c FROM public.mp_coupons c WHERE c.id = _coupon;
  IF _c.id IS NULL OR _c.ended_at IS NOT NULL OR _c.ends_at <= now() THEN
    RAISE EXCEPTION 'MP-COUPON-022: this offer has ended' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO public.mp_coupon_sellers AS cs (coupon_id, seller_id, accepted, decided_at)
  VALUES (_c.id, _uid, _accept, now())
  ON CONFLICT (coupon_id, seller_id) DO UPDATE SET accepted = EXCLUDED.accepted, decided_at = EXCLUDED.decided_at;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _accept THEN 'coupon_accept' ELSE 'coupon_decline' END, _uid,
          jsonb_build_object('coupon', _c.id, 'code', _c.code, 'pct', _c.pct));
  RETURN CASE WHEN _accept THEN 'accepted' ELSE 'declined' END;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_coupon_decide(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_coupon_decide(uuid, boolean) TO authenticated;

-- 6 · admin: suggest, end, list ──────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_coupon_save(_code text, _pct integer, _starts_at timestamptz, _ends_at timestamptz,
                                            _max_uses integer DEFAULT NULL, _note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _k text := upper(btrim(coalesce(_code, '')));
  _n text := nullif(btrim(coalesce(_note, '')), '');
  _from timestamptz := coalesce(_starts_at, now());
  _max integer;
  _id uuid;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _k !~ '^[A-Z0-9]{4,20}$' THEN
    RAISE EXCEPTION 'MP-COUPON-010: the code is 4 to 20 letters or numbers' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_coupons c WHERE c.code = _k) THEN
    RAISE EXCEPTION 'MP-COUPON-011: that code was already used — choose another' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT s.coupon_max_pct INTO _max FROM public.mp_settings s WHERE s.id;
  IF _pct IS NULL OR _pct < 1 OR _pct > _max THEN
    RAISE EXCEPTION 'MP-COUPON-012: the discount must be 1 to % percent (Settings → largest coupon)', _max
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _ends_at IS NULL OR _ends_at <= _from OR _ends_at <= now() OR _ends_at > _from + interval '366 days' THEN
    RAISE EXCEPTION 'MP-COUPON-013: the end date must be after the start and in the future (at most a year)'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _max_uses IS NOT NULL AND (_max_uses < 1 OR _max_uses > 100000) THEN
    RAISE EXCEPTION 'MP-COUPON-014: uses must be 1 to 100000, or empty for no limit' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _n IS NOT NULL AND char_length(_n) > 300 THEN
    RAISE EXCEPTION 'MP-COUPON-015: the note is at most 300 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO public.mp_coupons (code, pct, starts_at, ends_at, max_uses, note, created_by)
  VALUES (_k, _pct, _from, _ends_at, _max_uses, _n, _uid)
  RETURNING id INTO _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'coupon_create', NULL, jsonb_build_object('coupon', _id, 'code', _k, 'pct', _pct,
          'starts_at', _from, 'ends_at', _ends_at, 'max_uses', _max_uses));
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_save(text, integer, timestamptz, timestamptz, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupon_save(text, integer, timestamptz, timestamptz, integer, text) TO authenticated;

CREATE FUNCTION public.admin_mp_coupon_end(_coupon uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.mp_coupons c SET ended_at = now() WHERE c.id = _coupon AND c.ended_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-COUPON-016: no open coupon with that id' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'coupon_end', NULL, jsonb_build_object('coupon', _coupon));
  RETURN 'ended';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_end(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupon_end(uuid) TO authenticated;

CREATE FUNCTION public.admin_mp_coupons()
RETURNS TABLE (id uuid, code text, pct integer, starts_at timestamptz, ends_at timestamptz, max_uses integer, note text,
               ended_at timestamptz, created_at timestamptz, accepted bigint, declined bigint, uses bigint)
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
  RETURN QUERY
    SELECT c.id, c.code, c.pct, c.starts_at, c.ends_at, c.max_uses, c.note, c.ended_at, c.created_at,
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND cs.accepted),
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND NOT cs.accepted),
           (SELECT count(*) FROM public.mp_orders o WHERE o.coupon_id = c.id AND o.status IN ('paid', 'released'))
      FROM public.mp_coupons c
     ORDER BY c.created_at DESC
     LIMIT 200;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupons() TO authenticated;

DO $post$
BEGIN
  IF to_regprocedure('public.mp_order_place(uuid, text, text, text)') IS NULL
     OR to_regprocedure('public.mp_order_place(uuid, text, text)') IS NOT NULL
     OR to_regprocedure('public.mp_coupon_pick(text, uuid, numeric)') IS NULL THEN
    RAISE EXCEPTION 'MP-8050-POST-001: functions not in place';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_orders' AND column_name = 'due_minor'
                    AND is_generated = 'ALWAYS') THEN
    RAISE EXCEPTION 'MP-8050-POST-002: mp_orders.due_minor missing';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_coupon_pick(text, uuid, numeric)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_coupon_quote(uuid, text, text, text)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.mp_coupons', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_coupon_sellers', 'INSERT') THEN
    RAISE EXCEPTION 'MP-8050-POST-003: a member can reach coupon internals';
  END IF;
  RAISE NOTICE 'MP-8050: marketplace coupons applied';
END
$post$;

COMMIT;
