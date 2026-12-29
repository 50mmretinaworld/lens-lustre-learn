-- ROLLBACK of 20261229_8240: the cart and one payment for many photos.
-- Lost: what members keep in their carts, and unpaid cart checkouts. Refuses when a cart payment was already made: those
-- orders share one Razorpay payment, which the old rules cannot hold.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_checkouts k WHERE k.status = 'paid') THEN
    RAISE EXCEPTION 'MP-8240-BACK: cart payments were already made — hide the cart in the page instead of rolling back';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DROP TRIGGER mp_orders_mail ON public.mp_orders;
CREATE TRIGGER mp_orders_mail AFTER UPDATE OF status ON public.mp_orders
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IN ('created', 'expired')) EXECUTE FUNCTION public.tg_mp_orders_mail();

DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_order_place(uuid, text, text, text, text)', $a$ AND o.channel = _channel AND o.checkout_id IS NULL$a$, $b$ AND o.channel = _channel$b$),
    ('public.mp_order_place(uuid, text, text, text, text)', $a$WHERE o.buyer_id = _uid AND o.checkout_id IS NULL AND o.created_at$a$, $b$WHERE o.buyer_id = _uid AND o.created_at$b$),
    ('public.mp_order_gateway(uuid, uuid)', $a$ AND o.buyer_id = _buyer AND o.checkout_id IS NULL$a$, $b$ AND o.buyer_id = _buyer$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8240-BACK: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

DROP TRIGGER mp_orders_cart ON public.mp_orders;
DROP FUNCTION public.tg_mp_orders_cart();
DROP FUNCTION public.mp_checkout_mail(uuid, text);
DROP FUNCTION public.mp_html(text);
DROP FUNCTION public.mp_mail_queue(uuid, text, text, text, text, text);
DROP FUNCTION public.mp_orders_by_gateway(text, text);
DROP FUNCTION public.mp_my_unconfirmed();
DROP FUNCTION public.mp_checkout_back(uuid, text);
DROP FUNCTION public.mp_checkout_paid(uuid, text, text, bigint, bigint, bigint, jsonb);
DROP FUNCTION public.mp_checkout_void(uuid, text, text);
DROP FUNCTION public.mp_checkout_precheck(uuid);
DROP FUNCTION public.mp_checkout_attach(uuid, text);
DROP FUNCTION public.mp_checkout_gateway(uuid, uuid);
DROP FUNCTION public.mp_checkout_place(jsonb, text, text, bigint);
DROP FUNCTION public.mp_basket_quote(jsonb, text, text);
DROP FUNCTION public.mp_cart_list();
DROP FUNCTION public.mp_cart_drop(uuid[]);
DROP FUNCTION public.mp_cart_change(uuid[], text, boolean);
DROP FUNCTION public.mp_cart_put(uuid, text);
DROP FUNCTION public.mp_cart_ids();
DROP FUNCTION public.mp_buyer_require();
DROP FUNCTION public.mp_basket_lines(uuid, jsonb, text, text);

-- unpaid orders of a cart: closed, and without the Razorpay order they shared
UPDATE public.mp_orders o SET status = 'expired' WHERE o.checkout_id IS NOT NULL AND o.status = 'created';
UPDATE public.mp_orders o SET gateway_order_id = NULL WHERE o.checkout_id IS NOT NULL AND o.gateway_order_id IS NOT NULL;

DROP INDEX public.mp_orders_shared_payment_idx;
DROP INDEX public.mp_orders_shared_order_idx;
DROP INDEX public.mp_orders_gateway_order_uidx;
DROP INDEX public.mp_orders_gateway_payment_uidx;
DROP INDEX public.mp_orders_checkout_idx;
ALTER TABLE public.mp_orders DROP COLUMN checkout_id;
CREATE UNIQUE INDEX mp_orders_gateway_order_uidx ON public.mp_orders (gateway_order_id) WHERE gateway_order_id IS NOT NULL;
CREATE UNIQUE INDEX mp_orders_gateway_payment_uidx ON public.mp_orders (gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
DROP TABLE public.mp_checkouts;
DROP TABLE public.mp_cart;

COMMIT;
