-- ROLLBACK · 20261224_8040 marketplace orders.
-- REFUSES once any order was paid (a real money record: licence, Wallet credit, refund trail). Unpaid / expired
-- checkouts and the download log of nothing are dropped with the tables.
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
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE status IN ('paid', 'released', 'refunded')) THEN
    RAISE EXCEPTION 'ROLLBACK 8040 REFUSED: % paid order(s) exist — money records are never dropped',
      (SELECT count(*) FROM public.mp_orders WHERE status IN ('paid', 'released', 'refunded'));
  END IF;
END
$pre$;

DELETE FROM public.cron_tasks WHERE task = 'marketplace-release';
DELETE FROM public.jobs WHERE kind = 'cron.marketplace-release';
DELETE FROM public.job_kinds WHERE kind = 'cron.marketplace-release';

DROP FUNCTION public.mp_download_claim(uuid, text, text);
DROP FUNCTION public.admin_mp_orders(text);
DROP FUNCTION public.mp_my_sales();
DROP FUNCTION public.mp_my_purchases();
DROP FUNCTION public.admin_mp_order_refund(uuid, text);
DROP FUNCTION public.mp_release_run(jsonb);
DROP FUNCTION public.mp_usd_rate();
DROP FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb);
DROP FUNCTION public.mp_order_attach(uuid, text);
DROP FUNCTION public.mp_order_gateway(uuid, uuid);
DROP FUNCTION public.mp_order_place(uuid, text, text);
DROP TABLE public.mp_downloads;
DROP TRIGGER mp_orders_guard ON public.mp_orders;
DROP TABLE public.mp_orders;
DROP FUNCTION public.tg_mp_orders_guard();
DROP SEQUENCE public.mp_licence_seq;

DO $post$
BEGIN
  IF to_regclass('public.mp_orders') IS NOT NULL OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'marketplace-release') THEN
    RAISE EXCEPTION 'ROLLBACK 8040 FAIL: not back to the 8030 state';
  END IF;
  RAISE NOTICE 'ROLLBACK 8040: orders removed';
END
$post$;

COMMIT;
