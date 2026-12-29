-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8270 marketplace: Admin Orders list, money back, Sales box, money by month, earlier settings, coupons.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- It never calls Razorpay: mp_refund_done is given the answer Razorpay would give.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _b uuid; _s uuid; _o1 uuid := '8c1f27aa-0000-4000-8000-000000008270'; _o2 uuid := '8c1f27ab-0000-4000-8000-000000008271';
  _o3 uuid := '8c1f27ac-0000-4000-8000-000000008272'; _c uuid; _j jsonb; _n bigint; _t text; _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_order_refunds') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8270 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['admin_mp_orders_list(text,date,date,text,integer,integer,uuid)', 'admin_mp_refund_ask(uuid,text)', 'admin_mp_sales(date,date)',
                            'admin_mp_money_months(integer)', 'admin_mp_settings_history(integer)', 'admin_mp_coupon_totals()', 'admin_mp_coupon_orders(uuid)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.mp_refund_done(uuid,text,boolean,text)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: a member may finish a refund'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p WHERE p.id <> _a AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _b) AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  IF _a IS NULL OR _b IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;

  -- one held sale, one sale in the same cart payment is not possible here (one payment id per order today), one abandoned checkout
  INSERT INTO public.mp_orders (id, buyer_id, seller_id, title, licence, currency, shown_minor, commission_pct, status, gateway_order_id, gateway_payment_id,
                                paid_minor, fee_minor, commission_minor, photographer_minor, licence_no, paid_at, hold_until)
  VALUES (_o1, _b, _s, 'Zqprobe harbour', 'standard', 'inr', 49900, 10, 'paid', 'order_probe8270a', 'pay_probe8270a', 49900, 1178, 4990, 43732,
          '50MM-2026-998270', now(), now() + interval '7 days'),
         (_o2, _b, _s, 'Zqprobe tower', 'extended', 'usd', 1000, 20, 'paid', 'order_probe8270b', 'pay_probe8270b', 1000, 40, 200, 760,
          '50MM-2026-998271', now(), now() + interval '7 days');
  INSERT INTO public.mp_orders (id, buyer_id, seller_id, title, licence, currency, shown_minor, commission_pct, status)
  VALUES (_o3, _b, _s, 'Zqprobe tea hills', 'standard', 'inr', 34900, 10, 'expired');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  -- found by short number, payment id, Razorpay order id, licence, title, photo-less; tabs and totals
  IF (public.admin_mp_orders_list('8c1f-27aa') -> 'rows') @> jsonb_build_array(jsonb_build_object('id', _o1)) IS NOT TRUE THEN RAISE EXCEPTION 'PROBE FAIL: short number'; END IF;
  IF jsonb_array_length(public.admin_mp_orders_list('PAY_PROBE8270A') -> 'rows') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: payment id'; END IF;
  IF jsonb_array_length(public.admin_mp_orders_list('order_probe8270b') -> 'rows') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: Razorpay order id'; END IF;
  IF jsonb_array_length(public.admin_mp_orders_list('50MM-2026-998270') -> 'rows') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: licence number'; END IF;
  _j := public.admin_mp_orders_list('zqprobe', _today, _today);
  IF (_j -> 'counts') IS DISTINCT FROM '{"all": 3, "paid": 2, "created": 0, "expired": 1, "refunded": 0}'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: counts %', _j -> 'counts'; END IF;
  IF (_j #>> '{sums,0,currency}') <> 'inr' OR (_j #>> '{sums,0,photographer}')::bigint <> 43732 OR (_j #>> '{sums,1,paid}')::bigint <> 1000 THEN RAISE EXCEPTION 'PROBE FAIL: sums %', _j -> 'sums'; END IF;
  _j := public.admin_mp_orders_list('zqprobe', NULL, NULL, 'expired');
  IF (_j #>> '{rows,0,due_minor}')::bigint <> 34900 OR (_j ->> 'total')::int <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the abandoned tab %', _j; END IF;
  IF jsonb_array_length(public.admin_mp_orders_list('zqprobe', NULL, NULL, 'all', 1, 1) -> 'rows') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: pages'; END IF;
  IF jsonb_array_length(public.admin_mp_orders_list(NULL, _today + 1, _today + 2) -> 'rows') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: the date range'; END IF;

  -- money back: claimed once, a failure may be asked again, done once
  _j := public.admin_mp_refund_ask(_o1, 'Wrong photo');
  IF _j ->> 'state' <> 'go' OR (_j ->> 'amount_minor')::bigint <> 49900 OR _j ->> 'payment_id' <> 'pay_probe8270a' THEN RAISE EXCEPTION 'PROBE FAIL: ask %', _j; END IF;
  BEGIN
    PERFORM public.admin_mp_refund_ask(_o1, 'Again');
    RAISE EXCEPTION 'PROBE FAIL: a second ask while the first runs';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF public.mp_refund_done(_o1, NULL, false, 'Razorpay 400: test') <> 'failed' THEN RAISE EXCEPTION 'PROBE FAIL: failed'; END IF;
  IF public.admin_mp_refund_ask(_o1, 'Wrong photo') ->> 'state' <> 'go' THEN RAISE EXCEPTION 'PROBE FAIL: ask after a failure'; END IF;
  IF public.mp_refund_done(_o1, 'rfnd_probe8270', true) <> 'refunded' THEN RAISE EXCEPTION 'PROBE FAIL: done'; END IF;
  IF public.mp_refund_done(_o1, 'rfnd_probe8270', true) <> 'already_refunded' THEN RAISE EXCEPTION 'PROBE FAIL: done twice'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.id = _o1 AND o.status = 'refunded' AND o.refunded_by = _a AND o.refund_note = 'Wrong photo') THEN
    RAISE EXCEPTION 'PROBE FAIL: the order is not refunded by the admin';
  END IF;
  IF public.admin_mp_refund_ask(_o1, 'x') ->> 'state' <> 'done' THEN RAISE EXCEPTION 'PROBE FAIL: a refunded order is asked again'; END IF;
  BEGIN
    PERFORM public.admin_mp_refund_ask(_o3, 'x');
    RAISE EXCEPTION 'PROBE FAIL: an unpaid order is given money back';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (public.admin_mp_orders_list('8c1f-27aa') #>> '{rows,0,refund,status}') <> 'sent' THEN RAISE EXCEPTION 'PROBE FAIL: the row does not show the refund'; END IF;
  IF public.mp_refund_done(_o2, 'rfnd_probe8271', true) <> 'no_request' THEN RAISE EXCEPTION 'PROBE FAIL: done without a request'; END IF;

  -- Sales box, money by month, earlier settings, coupons
  _j := public.admin_mp_sales(_today - 6, _today);
  IF jsonb_array_length(_j -> 'days') <> 7 OR (_j #>> '{now,usd}')::bigint < 1000 THEN RAISE EXCEPTION 'PROBE FAIL: sales %', _j; END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_money_months(2) m WHERE m.currency = 'inr' AND m.refunded >= 49900;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: money by month'; END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_settings_history();
  IF _n < 1 THEN RAISE EXCEPTION 'PROBE FAIL: no settings history'; END IF;
  INSERT INTO public.mp_coupons (code, pct, ends_at, created_by) VALUES ('ZQPROBE8270', 10, now() + interval '9 days', _a) RETURNING id INTO _c;
  PERFORM * FROM public.admin_mp_coupon_totals();
  SELECT count(*) INTO _n FROM public.admin_mp_coupon_orders(_c);
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: coupon orders'; END IF;

  -- a member may call none of it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  FOREACH _t IN ARRAY ARRAY['admin_mp_orders_list()', 'admin_mp_refund_ask(gen_random_uuid(), ''x'')', 'admin_mp_sales(current_date, current_date)',
                            'admin_mp_money_months()', 'admin_mp_settings_history()', 'admin_mp_coupon_totals()', 'admin_mp_coupon_orders(gen_random_uuid())'] LOOP
    BEGIN
      EXECUTE 'SELECT public.' || _t;
      RAISE EXCEPTION 'PROBE FAIL: a member could call %', _t;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  RAISE NOTICE 'PROBE PASS: 8270';
END
$p$;

ROLLBACK;
