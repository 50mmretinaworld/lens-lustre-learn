-- ROLLBACK · 20261224_8050 marketplace coupons.
-- Puts back mp_order_place / mp_order_paid / the order guard exactly as 8040 made them (text copied from that file),
-- drops the coupon functions, the coupon columns of mp_orders and the two coupon tables.
-- REFUSES once any order carries a coupon (that money record would lose its discount) — refund / settle first.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.mp_coupons') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8050 REFUSED: 8050 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE coupon_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ROLLBACK 8050 REFUSED: % order(s) used a coupon', (SELECT count(*) FROM public.mp_orders WHERE coupon_id IS NOT NULL);
  END IF;
END
$pre$;

DROP FUNCTION public.admin_mp_coupons();
DROP FUNCTION public.admin_mp_coupon_end(uuid);
DROP FUNCTION public.admin_mp_coupon_save(text, integer, timestamptz, timestamptz, integer, text);
DROP FUNCTION public.mp_coupon_decide(uuid, boolean);
DROP FUNCTION public.mp_my_coupons();
DROP FUNCTION public.mp_coupon_quote(uuid, text, text, text);
DROP FUNCTION public.mp_order_place(uuid, text, text, text);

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
  IF _paid_minor IS DISTINCT FROM _o.shown_minor THEN                -- coupons (step 5) will lower paid on purpose
    RAISE EXCEPTION 'MP-PAY-005: paid % but the order is %', _paid_minor, _o.shown_minor USING ERRCODE = 'check_violation';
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
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) TO service_role;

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

DROP FUNCTION public.mp_coupon_pick(text, uuid, numeric);

ALTER TABLE public.mp_orders
  DROP CONSTRAINT mp_orders_coupon_pair,
  DROP COLUMN due_minor,
  DROP COLUMN discount_pct,
  DROP COLUMN coupon_id;

CREATE FUNCTION public.mp_order_place(_photo uuid, _licence text, _currency text)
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

  -- the same unpaid checkout again within 30 minutes reuses its order (no new Razorpay order every click)
  SELECT o.* INTO _o FROM public.mp_orders o
   WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence AND o.currency = _currency
     AND o.status = 'created' AND o.shown_minor = _minor AND o.created_at > now() - interval '30 minutes'
   ORDER BY o.created_at DESC LIMIT 1;
  IF _o.id IS NOT NULL THEN
    RETURN QUERY SELECT _o.id, _o.shown_minor, _o.currency, _o.title, _o.gateway_order_id;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO _set FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct)
  VALUES (_uid, _p.seller_id, _p.id, _p.title, _licence, _currency, _minor,
          CASE WHEN _currency = 'inr' THEN _set.commission_pct ELSE _set.commission_pct_usd END)
  RETURNING * INTO _o;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_place', _p.seller_id, jsonb_build_object('order', _o.id, 'photo', _p.id, 'licence', _licence,
          'currency', _currency, 'shown_minor', _minor));
  RETURN QUERY SELECT _o.id, _o.shown_minor, _o.currency, _o.title, _o.gateway_order_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_place(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_place(uuid, text, text) TO authenticated;

DROP TABLE public.mp_coupon_sellers;
DROP TABLE public.mp_coupons;

DO $post$
BEGIN
  IF to_regclass('public.mp_coupons') IS NOT NULL
     OR to_regprocedure('public.mp_order_place(uuid, text, text)') IS NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'mp_orders' AND column_name = 'due_minor') THEN
    RAISE EXCEPTION 'ROLLBACK 8050 FAIL: not back to the 8040 state';
  END IF;
  RAISE NOTICE 'ROLLBACK 8050: coupons removed';
END
$post$;

COMMIT;
