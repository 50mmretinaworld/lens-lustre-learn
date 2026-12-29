-- ROLLBACK of 20261229_8270: Admin Orders list, money back through Razorpay, Sales box, money by month, earlier settings,
-- coupons looked into. Lost: the money-back requests (mp_order_refunds). Orders, refunds already made, coupons and
-- settings stay. Deploy the Edge Functions of before (no mp-refund) together with this: mp-razorpay-webhook of 8270
-- calls mp_refund_done only for refunds it made, and goes on as before when that function is not there.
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

REVOKE ALL ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_refund_ask(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_refund_done(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_mp_sales(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_money_months(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_settings_history(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_totals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_orders(uuid) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid);
DROP FUNCTION public.admin_mp_refund_ask(uuid, text);
DROP FUNCTION public.mp_refund_done(uuid, text, boolean, text);
DROP FUNCTION public.admin_mp_sales(date, date);
DROP FUNCTION public.admin_mp_money_months(integer);
DROP FUNCTION public.admin_mp_settings_history(integer);
DROP FUNCTION public.admin_mp_coupon_totals();
DROP FUNCTION public.admin_mp_coupon_orders(uuid);
DROP TABLE public.mp_order_refunds;

COMMIT;
