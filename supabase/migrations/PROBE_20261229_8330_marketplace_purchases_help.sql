-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8330 marketplace: receipt, licence paper and check, help with a purchase, more downloads.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _b uuid; _s uuid; _x uuid; _o uuid := '8c33aa01-0000-4000-8000-000000008330'; _ask uuid; _j jsonb; _t text; _n integer; _r record;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_order_asks') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8330 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['mp_order_help(uuid,text,text)', 'admin_mp_order_asks(boolean,integer)', 'admin_mp_order_ask_answer(uuid,text,integer)', 'mp_my_receipt(uuid)', 'mp_my_purchases()'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  IF NOT has_function_privilege('anon', 'public.mp_licence_paper(text)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: the licence check is closed'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE p.id <> _a AND btrim(coalesce(p.full_name, '')) <> '' AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _b) AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  IF _a IS NULL OR _b IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;

  INSERT INTO public.mp_orders (id, buyer_id, seller_id, title, licence, currency, shown_minor, commission_pct, status, gateway_order_id, gateway_payment_id,
                                paid_minor, fee_minor, commission_minor, photographer_minor, licence_no, paid_at, hold_until, downloads)
  VALUES (_o, _b, _s, 'Zqprobe <harbour>', 'extended', 'inr', 49900, 10, 'paid', 'order_probe8330a', 'pay_probe8330a', 49900, 1178, 4990, 43732,
          '50MM-2026-998330', now(), now() + interval '7 days', 4);

  -- the buyer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  _j := public.mp_my_receipt(_o);
  IF _j ->> 'licence_no' <> '50MM-2026-998330' OR (_j ->> 'paid_minor')::bigint <> 49900 OR coalesce(_j ->> 'buyer_name', '') = '' THEN RAISE EXCEPTION 'PROBE FAIL: receipt %', _j; END IF;
  BEGIN
    PERFORM public.mp_order_help(_o, 'more');
    RAISE EXCEPTION 'PROBE FAIL: more downloads while one is left';
  EXCEPTION WHEN check_violation THEN NULL; END;
  _ask := public.mp_order_help(_o, 'download', '  The file stops at 40%.  ');
  BEGIN
    PERFORM public.mp_order_help(_o, 'download', 'again');
    RAISE EXCEPTION 'PROBE FAIL: the same request twice';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.mp_orders SET downloads = 5 WHERE id = _o;
  SELECT m.can_download AS can, m.download_limit AS lim, m.asks INTO _r FROM public.mp_my_purchases() m WHERE m.id = _o;
  IF _r.lim <> 5 OR NOT (_r.asks ? 'download') THEN RAISE EXCEPTION 'PROBE FAIL: my purchases %', _r; END IF;
  PERFORM public.mp_order_help(_o, 'more');

  -- somebody else sees nothing of it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  BEGIN PERFORM public.mp_my_receipt(_o); RAISE EXCEPTION 'PROBE FAIL: a stranger reads the receipt'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.mp_order_help(_o, 'file'); RAISE EXCEPTION 'PROBE FAIL: a stranger asks'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.admin_mp_order_asks(); RAISE EXCEPTION 'PROBE FAIL: a member reads the requests'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- the team
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  SELECT count(*) INTO _n FROM public.admin_mp_order_asks() q WHERE q.order_id = _o;
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: % requests in Admin', _n; END IF;
  _j := public.admin_mp_orders_list(_seller => _s, _held => true, _limit => 1000);
  IF NOT (_j -> 'rows') @> jsonb_build_array(jsonb_build_object('id', _o, 'download_limit', 5)) OR EXISTS (SELECT 1 FROM jsonb_array_elements(_j -> 'rows') e WHERE e ->> 'seller_id' <> _s::text OR e ->> 'status' <> 'paid') THEN RAISE EXCEPTION 'PROBE FAIL: the orders of one photographer'; END IF;
  IF (public.admin_mp_orders_list(_seller => _b, _q => 'zqprobe') ->> 'total')::int <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: another photographer has these orders'; END IF;
  SELECT q.id INTO _x FROM public.admin_mp_order_asks() q WHERE q.order_id = _o AND q.kind = 'more';
  PERFORM public.admin_mp_order_ask_answer(_x, NULL, 3);
  SELECT o.downloads_more INTO _n FROM public.mp_orders o WHERE o.id = _o;
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: % more downloads', _n; END IF;
  BEGIN PERFORM public.admin_mp_order_ask_answer(_x, 'again'); RAISE EXCEPTION 'PROBE FAIL: answered twice'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM public.admin_mp_order_ask_answer(_ask, '  '); RAISE EXCEPTION 'PROBE FAIL: an empty answer'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.admin_mp_order_ask_answer(_ask, 'Please try again.');
  SELECT q.answer INTO _t FROM public.admin_mp_order_asks(true) q WHERE q.id = _x;
  IF _t <> 'You have 3 more downloads now.' THEN RAISE EXCEPTION 'PROBE FAIL: the answer reads %', _t; END IF;

  -- the licence check: open to everybody with the code, never the number alone, never the buyer
  _j := public.mp_licence_paper(' 50mm-2026-998330-8C33AA01 ');
  IF _j ->> 'state' IS DISTINCT FROM 'valid' OR _j ->> 'title' <> 'Zqprobe <harbour>' OR _j::text ILIKE '%buyer%' THEN RAISE EXCEPTION 'PROBE FAIL: licence check %', _j; END IF;
  IF public.mp_licence_paper('50MM-2026-998330') IS NOT NULL OR public.mp_licence_paper('50MM-2026-998330-00000000') IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a number alone opens a licence'; END IF;

  -- the e-mail with the receipt
  _t := public.mp_receipt_html(ARRAY[_o]);
  IF position('₹499' IN _t) = 0 OR position('8c33-aa01' IN _t) = 0 OR position('Zqprobe &lt;harbour&gt;' IN _t) = 0 OR position('pay_probe8330a' IN _t) = 0 THEN RAISE EXCEPTION 'PROBE FAIL: receipt in the mail %', _t; END IF;
  IF position('order 8c33-aa01: ₹499' IN public.mp_receipt_text(ARRAY[_o])) = 0 THEN RAISE EXCEPTION 'PROBE FAIL: receipt text'; END IF;
  IF position('mp_receipt_html' IN pg_get_functiondef('public.mp_checkout_mail(uuid,text)'::regprocedure)) = 0 THEN RAISE EXCEPTION 'PROBE FAIL: the cart mail has no receipt'; END IF;
  PERFORM public.mp_buyer_mail(_o, 'probe-8330');
END
$p$;

SELECT 'PROBE PASS: 8330 receipt, licence check, help, more downloads' AS result;
ROLLBACK;
