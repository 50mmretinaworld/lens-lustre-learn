-- ROLLBACK · 20261224_8060 marketplace in-app store orders.
-- Puts back mp_order_place and the order guard exactly as 8050 made them (text copied from that file), the 8040
-- gateway checks (Razorpay only), and drops the store functions.
-- REFUSES once any app order exists (android / ios) — those records need their store ids.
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
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8060 REFUSED: 8060 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE channel <> 'web' OR gateway <> 'razorpay') THEN
    RAISE EXCEPTION 'ROLLBACK 8060 REFUSED: % app order(s) exist', (SELECT count(*) FROM public.mp_orders WHERE channel <> 'web');
  END IF;
END
$pre$;

DROP FUNCTION public.mp_store_paid(uuid, text, text, text, text, jsonb);
DROP FUNCTION public.mp_store_order(uuid, uuid);
DROP FUNCTION public.mp_order_place(uuid, text, text, text, text);
DROP FUNCTION public.admin_mp_store_products();
DROP FUNCTION public.mp_store_product(text, bigint);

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

ALTER TABLE public.mp_orders
  DROP CONSTRAINT mp_orders_gateway_ids,
  DROP CONSTRAINT mp_orders_channel_gateway,
  DROP CONSTRAINT mp_orders_gateway_check,
  ADD CONSTRAINT mp_orders_gateway_check CHECK (gateway IN ('razorpay')),
  ADD CONSTRAINT mp_orders_gateway_order_id_check
    CHECK (gateway_order_id IS NULL OR gateway_order_id ~ '^order_[A-Za-z0-9]{6,40}$'),
  ADD CONSTRAINT mp_orders_gateway_payment_id_check
    CHECK (gateway_payment_id IS NULL OR gateway_payment_id ~ '^pay_[A-Za-z0-9]{6,40}$');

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

DO $post$
BEGIN
  IF to_regprocedure('public.mp_order_place(uuid, text, text, text)') IS NULL
     OR to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8060 FAIL: not back to the 8050 state';
  END IF;
  RAISE NOTICE 'ROLLBACK 8060: in-app store orders removed';
END
$post$;

COMMIT;
