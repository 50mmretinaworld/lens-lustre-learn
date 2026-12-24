-- ROLLBACK · 20261224_8061 marketplace Google token rule.
-- Puts back the table check and mp_store_paid exactly as 8060 wrote them (text copied from that file). NOTE: that
-- 8060 text is the broken one (Postgres refuses '{20,700}', so every Google purchase check errors). To remove the
-- app-store orders as a whole, run this and then the 8060 rollback.
-- REFUSES once any Google order carries a purchase token (the 8060 check cannot even be tested against it).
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
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NULL
     OR pg_get_functiondef('public.mp_store_paid(uuid, text, text, text, text, jsonb)'::regprocedure) LIKE '%{20,700}%' THEN
    RAISE EXCEPTION 'ROLLBACK 8061 REFUSED: 8061 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE gateway = 'google_play' AND gateway_payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ROLLBACK 8061 REFUSED: Google orders with a purchase token exist';
  END IF;
END
$pre$;

ALTER TABLE public.mp_orders
  DROP CONSTRAINT mp_orders_gateway_ids,
  ADD CONSTRAINT mp_orders_gateway_ids CHECK (CASE gateway
    WHEN 'razorpay' THEN (gateway_order_id IS NULL OR gateway_order_id ~ '^order_[A-Za-z0-9]{6,40}$')
                     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^pay_[A-Za-z0-9]{6,40}$')
    WHEN 'google_play' THEN (gateway_order_id IS NULL OR gateway_order_id ~ '^GPA\.[0-9-]{10,60}(\.\.[0-9]{1,5})?$')
                     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^[A-Za-z0-9._-]{20,700}$')
    ELSE (gateway_order_id IS NULL OR gateway_order_id ~ '^[0-9]{6,40}$')
     AND (gateway_payment_id IS NULL OR gateway_payment_id ~ '^[0-9]{6,40}$') END);

CREATE OR REPLACE FUNCTION public.mp_store_paid(_order uuid, _store text, _product_id text, _store_order_id text, _token text,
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
  RAISE NOTICE 'ROLLBACK 8061: 8060 token rule text restored';
END
$post$;

COMMIT;
