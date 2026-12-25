-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8060 · PHOTO MARKETPLACE — step 6 (and the base of step 7): buying INSIDE the apps.
-- Lanes: staging, production.  Needs 20261224_8050.
--
-- Google (Play Billing) and Apple (In-App Purchase) sell fixed products, not any amount. So each Admin price step is
-- one store product:  ₹ step 199  → "mp_inr_199"      $ step 500 (cents) → "mp_usd_500"
-- (the Owner creates them once in Play Console / App Store Connect from the list admin_mp_store_products gives).
--
--   mp_order_place(…, _coupon, _channel)   BUYER. channel web | android | ios. In an app the amount (after a
--                                          coupon) must BE a price step — else "buy it on the website".
--                                          The order is tied to its store (gateway) and that never changes.
--   mp_store_order(order, buyer)           SERVER (edge function mp-store-verify): what that function needs.
--   mp_store_paid(order, store, …)         SERVER, after it asked Google / Apple ITSELF that the purchase is real,
--                                          for that product, for THIS order (the order id rides in the purchase as
--                                          the account token). Each purchase token once. The store's cut is the
--                                          Admin "store fee %" (Google / Apple do not report it per sale):
--                                          photographer = (paid − store fee) − commission% × shown.
--   admin_mp_store_products()              ADMIN: every product id the stores must have, with its price.
--
-- Rollback: supabase/rollback/20261224_8060_marketplace_store_orders_ROLLBACK.sql (refuses once an app order exists)
-- PROBE:    supabase/migrations/PROBE_20261224_8060_marketplace_store_orders.sql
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
  IF to_regprocedure('public.mp_order_place(uuid, text, text, text)') IS NULL OR to_regclass('public.mp_coupons') IS NULL THEN
    RAISE EXCEPTION 'MP-8060-PRE-001: 20261224_8050 (coupons) is not applied';
  END IF;
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8060-PRE-002: already applied — roll back first';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.mp_orders'::regclass
         AND conname IN ('mp_orders_gateway_check', 'mp_orders_gateway_order_id_check', 'mp_orders_gateway_payment_id_check')) <> 3 THEN
    RAISE EXCEPTION 'MP-8060-PRE-003: the 8040 gateway checks are not as expected';
  END IF;
END
$pre$;

-- 1 · an order belongs to one store; each store's ids have their own shape ───────────────────────────────────────
ALTER TABLE public.mp_orders
  DROP CONSTRAINT mp_orders_gateway_check,
  DROP CONSTRAINT mp_orders_gateway_order_id_check,
  DROP CONSTRAINT mp_orders_gateway_payment_id_check,
  ADD CONSTRAINT mp_orders_gateway_check CHECK (gateway IN ('razorpay', 'google_play', 'app_store')),
  ADD CONSTRAINT mp_orders_channel_gateway CHECK (
    (channel = 'web' AND gateway = 'razorpay') OR (channel = 'android' AND gateway = 'google_play')
    OR (channel = 'ios' AND gateway = 'app_store')),
  ADD CONSTRAINT mp_orders_gateway_ids CHECK (CASE gateway
    WHEN 'razorpay' THEN (gateway_order_id IS NULL OR gateway_order_id ~ '^order_[A-Za-z0-9]{6,40}$')
                     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^pay_[A-Za-z0-9]{6,40}$')
    WHEN 'google_play' THEN (gateway_order_id IS NULL OR gateway_order_id ~ '^GPA\.[0-9-]{10,60}(\.\.[0-9]{1,5})?$')
                     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^[A-Za-z0-9._-]{20,700}$')
    ELSE (gateway_order_id IS NULL OR gateway_order_id ~ '^[0-9]{6,40}$')
     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^[0-9]{6,40}$') END);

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
     OR NEW.channel IS DISTINCT FROM OLD.channel OR NEW.gateway IS DISTINCT FROM OLD.gateway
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

-- 2 · price step ↔ store product ─────────────────────────────────────────────────────────────────────────────────
-- The product id for an amount, or NULL when that amount is not one of Admin's steps (then the app cannot sell it).
CREATE FUNCTION public.mp_store_product(_currency text, _minor bigint)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT CASE
    WHEN _currency = 'inr' AND _minor % 100 = 0 AND (_minor / 100)::integer = ANY (s.price_steps) THEN 'mp_inr_' || (_minor / 100)
    WHEN _currency = 'usd' AND _minor::integer = ANY (s.price_steps_usd) THEN 'mp_usd_' || _minor
  END
  FROM public.mp_settings s WHERE s.id;
$fn$;
REVOKE ALL ON FUNCTION public.mp_store_product(text, bigint) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_mp_store_products()
RETURNS TABLE (product_id text, currency text, price_minor bigint, price_text text)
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
    SELECT 'mp_inr_' || x, 'inr'::text, x::bigint * 100, '₹' || x FROM public.mp_settings s, unnest(s.price_steps) x WHERE s.id
    UNION ALL
    SELECT 'mp_usd_' || x, 'usd'::text, x::bigint, '$' || to_char(x / 100.0, 'FM999990.00') FROM public.mp_settings s, unnest(s.price_steps_usd) x WHERE s.id
    ORDER BY 2, 3;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_store_products() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_store_products() TO authenticated;

-- 3 · buying (web as before; android / ios take the store product) ─────────────────────────────────────────────
DROP FUNCTION public.mp_order_place(uuid, text, text, text);
CREATE FUNCTION public.mp_order_place(_photo uuid, _licence text, _currency text, _coupon text DEFAULT NULL,
                                      _channel text DEFAULT 'web')
RETURNS TABLE (order_id uuid, amount_minor bigint, currency text, title text, gateway_order_id text, product_id text)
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
  _due bigint;
  _product text;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = _uid AND (pr.is_suspended OR pr.is_banned)) THEN
    RAISE EXCEPTION 'MP-ORDER-002: this account cannot buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') OR _currency IS NULL OR _currency NOT IN ('inr', 'usd')
     OR _channel IS NULL OR _channel NOT IN ('web', 'android', 'ios') THEN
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
  _due := _minor - (_minor * coalesce(_c.pct, 0)) / 100;
  -- in the apps the store sells fixed price steps: the amount must BE one of Admin's steps (8060)
  IF _channel <> 'web' THEN
    _product := public.mp_store_product(_currency, _due);
    -- the store's cut is larger than Razorpay's: coupon + commission + store % must leave the photographer a share
    IF _c.id IS NOT NULL AND _c.pct + _pct + _set.store_fee_pct > 95 THEN
      _product := NULL;
    END IF;
    IF _product IS NULL THEN
      IF _c.id IS NOT NULL THEN
        RAISE EXCEPTION 'MP-APP-002: this coupon works only on the website' USING ERRCODE = 'invalid_parameter_value';
      END IF;
      RAISE EXCEPTION 'MP-APP-001: this price cannot be paid in the app — buy it on the website' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;

  -- the same unpaid checkout again within 30 minutes reuses its order (no new Razorpay order every click)
  SELECT o.* INTO _o FROM public.mp_orders o
   WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence AND o.currency = _currency
     AND o.status = 'created' AND o.shown_minor = _minor AND o.created_at > now() - interval '30 minutes'
     AND o.coupon_id IS NOT DISTINCT FROM _c.id AND o.commission_pct = _pct AND o.channel = _channel
   ORDER BY o.created_at DESC LIMIT 1;
  IF _o.id IS NOT NULL THEN
    RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id, _product;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct,
                                coupon_id, discount_pct, channel, gateway)
  VALUES (_uid, _p.seller_id, _p.id, _p.title, _licence, _currency, _minor, _pct, _c.id, coalesce(_c.pct, 0), _channel,
          CASE _channel WHEN 'web' THEN 'razorpay' WHEN 'android' THEN 'google_play' ELSE 'app_store' END)
  RETURNING * INTO _o;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_place', _p.seller_id, jsonb_build_object('order', _o.id, 'photo', _p.id, 'licence', _licence,
          'currency', _currency, 'shown_minor', _minor, 'coupon', _c.code, 'due_minor', _o.due_minor, 'channel', _channel));
  RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id, _product;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_place(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_place(uuid, text, text, text, text) TO authenticated;

-- 4 · server: one app order, and recording a store purchase ─────────────────────────────────────────────────────
CREATE FUNCTION public.mp_store_order(_order uuid, _buyer uuid)
RETURNS TABLE (status text, channel text, gateway text, currency text, due_minor bigint, product_id text,
               licence_no text, gateway_payment_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT o.status, o.channel, o.gateway, o.currency, o.due_minor, public.mp_store_product(o.currency, o.due_minor),
         o.licence_no, o.gateway_payment_id
    FROM public.mp_orders o WHERE o.id = _order AND o.buyer_id = _buyer AND o.channel <> 'web';
$fn$;
REVOKE ALL ON FUNCTION public.mp_store_order(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_store_order(uuid, uuid) TO service_role;

CREATE FUNCTION public.mp_store_paid(_order uuid, _store text, _product_id text, _store_order_id text, _token text,
                                     _detail jsonb DEFAULT NULL)
RETURNS TABLE (status text, licence_no text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _set public.mp_settings;
  _fee bigint;
  _s record;
  _no text;
BEGIN
  IF _store IS NULL OR _store NOT IN ('google_play', 'app_store') THEN
    RAISE EXCEPTION 'MP-PAY-020: unknown store' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _token IS NULL OR (_store = 'google_play' AND _token !~ '^[A-Za-z0-9._-]{20,700}$')
     OR (_store = 'app_store' AND _token !~ '^[0-9]{6,40}$') THEN
    RAISE EXCEPTION 'MP-PAY-021: not a purchase token of that store' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.id IS NULL OR _o.gateway IS DISTINCT FROM _store THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status IN ('paid', 'released', 'refunded') THEN
    IF _o.gateway_payment_id = _token THEN                         -- the same purchase again: same answer
      RETURN QUERY SELECT _o.status, _o.licence_no;
      RETURN;
    END IF;
    RAISE EXCEPTION 'MP-PAY-002: this order is already paid by another payment' USING ERRCODE = 'unique_violation';
  END IF;
  IF _product_id IS DISTINCT FROM public.mp_store_product(_o.currency, _o.due_minor) THEN
    RAISE EXCEPTION 'MP-PAY-022: the store product does not match this order' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x WHERE x.gateway_payment_id = _token) THEN
    RAISE EXCEPTION 'MP-PAY-004: this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  _fee := round(_o.due_minor * _set.store_fee_pct / 100)::bigint;
  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _o.due_minor, _fee, _o.commission_pct);
  _no := '50MM-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
         || lpad(nextval('public.mp_licence_seq')::text, 6, '0');
  UPDATE public.mp_orders o
     SET status = 'paid', gateway_order_id = coalesce(_store_order_id, o.gateway_order_id), gateway_payment_id = _token,
         gateway_detail = coalesce(_detail, '{}'::jsonb) || jsonb_build_object('product_id', _product_id,
                          'store_fee_pct', _set.store_fee_pct),
         paid_minor = _o.due_minor, fee_minor = _fee, tax_minor = 0, commission_minor = _s.commission_paise,
         photographer_minor = _s.photographer_paise, licence_no = _no, paid_at = now(),
         hold_until = now() + make_interval(days => _set.hold_days)
   WHERE o.id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_o.buyer_id, 'order_paid', _o.seller_id, jsonb_build_object('order', _o.id, 'licence_no', _no, 'store', _store,
          'currency', _o.currency, 'paid_minor', _o.due_minor, 'fee_minor', _fee,
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise,
          'discount_pct', _o.discount_pct));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_store_paid(uuid, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_store_paid(uuid, text, text, text, text, jsonb) TO service_role;

DO $post$
BEGIN
  IF to_regprocedure('public.mp_order_place(uuid, text, text, text, text)') IS NULL
     OR to_regprocedure('public.mp_order_place(uuid, text, text, text)') IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.mp_orders'::regclass AND conname = 'mp_orders_gateway_ids') THEN
    RAISE EXCEPTION 'MP-8060-POST-001: not in place';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_store_paid(uuid, text, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_store_order(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_store_product(text, bigint)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8060-POST-002: a member can reach a server-only function';
  END IF;
  RAISE NOTICE 'MP-8060: marketplace in-app store orders applied';
END
$post$;

COMMIT;
