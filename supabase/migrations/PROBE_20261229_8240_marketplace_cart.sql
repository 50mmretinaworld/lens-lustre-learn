-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8240 marketplace: the cart (300 photos) and one payment for many photos.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '90s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE
  _a uuid; _b uuid; _s1 uuid; _s2 uuid; _t text; _j jsonb; _n bigint; _m bigint; _c uuid; _k record; _k2 record; _o record; _e text;
  _p1 uuid := 'c0000001-0000-4000-8000-000000008240'; _p2 uuid := 'c0000002-0000-4000-8000-000000008240';
  _p3 uuid := 'c0000003-0000-4000-8000-000000008240'; _p4 uuid := 'c0000004-0000-4000-8000-000000008240';
  _items jsonb; _price bigint;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_cart') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8240 is not applied'; END IF;

  -- who may call what
  FOREACH _t IN ARRAY ARRAY['mp_cart_ids()', 'mp_cart_list()', 'mp_cart_put(uuid,text)', 'mp_cart_change(uuid[],text,boolean)', 'mp_cart_drop(uuid[])',
                            'mp_basket_quote(jsonb,text,text)', 'mp_checkout_place(jsonb,text,text,bigint)', 'mp_my_unconfirmed()'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['mp_basket_lines(uuid,jsonb,text,text)', 'mp_checkout_gateway(uuid,uuid)', 'mp_checkout_attach(uuid,text)', 'mp_checkout_precheck(uuid)',
                            'mp_checkout_void(uuid,text,text)', 'mp_checkout_paid(uuid,text,text,bigint,bigint,bigint,jsonb)', 'mp_checkout_back(uuid,text)',
                            'mp_orders_by_gateway(text,text)', 'mp_mail_queue(uuid,text,text,text,text,text)', 'mp_checkout_mail(uuid,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: a member may call %', _t; END IF;
  END LOOP;
  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'public.mp_basket_quote(jsonb,text,text)'::regprocedure) <> 'v' THEN RAISE EXCEPTION 'PROBE FAIL: the quote would run read-only'; END IF;

  -- one admin, one buyer, two photographers, four photos, one coupon of 20 % that only the first photographer takes
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT x.ids[1], x.ids[2], x.ids[3] INTO _b, _s1, _s2 FROM (SELECT array_agg(q.id) AS ids FROM (
    SELECT p.id FROM public.profiles p JOIN auth.users u ON u.id = p.id AND u.email IS NOT NULL WHERE NOT p.is_suspended AND NOT p.is_banned
       AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.suppressed_emails e WHERE e.email = lower(u.email))
       AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.created_at LIMIT 3) q) x;
  IF _a IS NULL OR _s2 IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,buy}', '"all"') WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT v.s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t, (VALUES (_s1), (_s2)) v(s) WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, v.s, 'live', v.ti, '{probe8240}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || v.s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t, (VALUES (_p1, _s1, 'Zq one'), (_p2, _s1, 'Zq two <b>'), (_p3, _s2, 'Zq three'), (_p4, _s2, 'Zq four')) v(p, s, ti) WHERE t.id;
  SELECT p.price_std::bigint * 100 INTO _price FROM public.mp_photos p WHERE p.id = _p1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  _c := public.admin_mp_coupon_save('ZQPROBE40', 20, NULL, now() + interval '5 days', NULL, NULL);
  INSERT INTO public.mp_coupon_sellers (coupon_id, seller_id, accepted) VALUES (_c, _s1, true);

  -- the photographer cannot put the own photo into the cart
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s1, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s1::text, true);
  BEGIN PERFORM public.mp_cart_put(_p1, 'standard'); RAISE EXCEPTION 'PROBE FAIL: own photo in the cart'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- the buyer: put, count, licence, tick, remove
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  DELETE FROM public.mp_cart WHERE user_id = _b;
  PERFORM public.mp_cart_put(_p1), public.mp_cart_put(_p2), public.mp_cart_put(_p3);
  _n := public.mp_cart_put(_p4, 'extended');                        -- counted in its own statement: mp_cart_ids is STABLE
  IF _n <> 4 OR cardinality(public.mp_cart_ids()) <> 4 THEN RAISE EXCEPTION 'PROBE FAIL: four photos'; END IF;
  IF public.mp_cart_put(_p4, 'standard') <> 4 THEN RAISE EXCEPTION 'PROBE FAIL: the same photo twice'; END IF;
  PERFORM public.mp_cart_change(ARRAY[_p3], NULL, false);
  UPDATE public.mp_cart SET seen_std = seen_std + 50 WHERE user_id = _b AND photo_id = _p1;
  SELECT count(*) INTO _n FROM public.mp_cart_list() l WHERE l.state = 'ok' AND l.licence = 'standard' AND (l.photo_id <> _p3 OR NOT l.chosen) AND (l.photo_id <> _p1 OR l.seen_std > l.price_std);
  IF _n <> 4 THEN RAISE EXCEPTION 'PROBE FAIL: the cart list (%)', _n; END IF;
  IF public.mp_cart_drop(ARRAY[_p4]) <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: remove'; END IF;

  -- 300 and not one more
  ALTER TABLE public.mp_cart DROP CONSTRAINT mp_cart_photo_id_fkey;
  INSERT INTO public.mp_cart (user_id, photo_id) SELECT _b, gen_random_uuid() FROM generate_series(1, 297);
  BEGIN PERFORM public.mp_cart_put(_p4); RAISE EXCEPTION 'PROBE FAIL: 301 photos'; EXCEPTION WHEN check_violation THEN NULL; END;
  DELETE FROM public.mp_cart WHERE user_id = _b AND photo_id NOT IN (_p1, _p2, _p3);

  -- the quote: the coupon counts only for the photographer who takes it, and the list says what it saves here
  _items := jsonb_build_array(jsonb_build_object('photo', _p1, 'licence', 'standard'), jsonb_build_object('photo', _p2, 'licence', 'standard'), jsonb_build_object('photo', _p3, 'licence', 'standard'));
  _j := public.mp_basket_quote(_items, 'inr', NULL);
  IF (_j ->> 'due')::bigint <> 3 * _price THEN RAISE EXCEPTION 'PROBE FAIL: plain sum %', _j; END IF;
  SELECT (x ->> 'save')::bigint, (x ->> 'photos')::bigint INTO _n, _m FROM jsonb_array_elements(_j -> 'coupons') x WHERE x ->> 'code' = 'ZQPROBE40';
  IF _n IS DISTINCT FROM 2 * (_price * 20 / 100) OR _m <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: what the coupon saves: % on %', _n, _m; END IF;
  _j := public.mp_basket_quote(_items, 'inr', 'zqprobe40');
  IF (_j ->> 'due')::bigint <> 3 * _price - 2 * (_price * 20 / 100) THEN RAISE EXCEPTION 'PROBE FAIL: sum with the coupon %', _j; END IF;
  BEGIN PERFORM public.mp_basket_quote(jsonb_build_array(_items -> 2), 'inr', 'ZQPROBE40'); RAISE EXCEPTION 'PROBE FAIL: a coupon nobody here takes'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.mp_basket_quote(_items || (_items -> 0), 'inr', NULL); RAISE EXCEPTION 'PROBE FAIL: one photo twice'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- one checkout: another sum is refused; the same basket again is the same checkout; a single purchase stays apart
  BEGIN PERFORM public.mp_checkout_place(_items, 'inr', 'ZQPROBE40', 1); RAISE EXCEPTION 'PROBE FAIL: a wrong sum was taken'; EXCEPTION WHEN check_violation THEN NULL; END;
  SELECT * INTO _k FROM public.mp_checkout_place(_items, 'inr', 'ZQPROBE40', (_j ->> 'due')::bigint);
  SELECT * INTO _k2 FROM public.mp_checkout_place(_items, 'inr', 'ZQPROBE40', (_j ->> 'due')::bigint);
  IF _k.checkout_id IS NULL OR _k.checkout_id <> _k2.checkout_id OR _k.photos <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: the same basket made two checkouts'; END IF;
  SELECT count(*), sum(o.due_minor) INTO _n, _m FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id;
  IF _n <> 3 OR _m <> _k.amount_minor THEN RAISE EXCEPTION 'PROBE FAIL: % orders, % of %', _n, _m, _k.amount_minor; END IF;
  PERFORM public.mp_checkout_attach(_k.checkout_id, 'order_Probe8240a');
  IF NOT EXISTS (SELECT 1 FROM public.mp_my_unconfirmed() u WHERE u.kind = 'checkout' AND u.id = _k.checkout_id) THEN RAISE EXCEPTION 'PROBE FAIL: an open payment is not asked about again'; END IF;
  SELECT * INTO _o FROM public.mp_order_place(_p3, 'standard', 'inr', NULL, 'web');
  IF EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.id = _o.order_id AND o.checkout_id IS NOT NULL) OR _o.gateway_order_id IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a single purchase took a cart order'; END IF;
  SELECT count(*) INTO _n FROM public.mp_orders o, LATERAL public.mp_order_gateway(o.id, _b) g WHERE o.checkout_id = _k.checkout_id;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: the single confirm can reach a cart order'; END IF;

  -- paid, while the second photo went off sale: two licences, its money goes back, the fee is shared to the last paisa, ONE e-mail
  IF public.mp_checkout_precheck(_k.checkout_id) <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: three can be sold'; END IF;
  UPDATE public.mp_photos SET status = 'hidden' WHERE id = _p2;
  IF NOT EXISTS (SELECT 1 FROM public.mp_cart_list() l WHERE l.photo_id = _p2 AND l.state = 'gone') THEN RAISE EXCEPTION 'PROBE FAIL: not on sale any more is not told'; END IF;
  SELECT count(*) INTO _m FROM public.email_send_log e WHERE e.template_name = 'marketplace-licence';
  _j := public.mp_checkout_paid(_k.checkout_id, 'order_Probe8240a', 'pay_Probe8240a', _k.amount_minor, 7, 1, '{}');
  IF (_j ->> 'sold')::int <> 2 OR (_j ->> 'back_minor')::bigint <> _price - _price * 20 / 100 THEN RAISE EXCEPTION 'PROBE FAIL: paid %', _j; END IF;
  IF public.mp_checkout_paid(_k.checkout_id, 'order_Probe8240a', 'pay_Probe8240a', _k.amount_minor, 7, 1, '{}') ->> 'sold' <> '2' THEN RAISE EXCEPTION 'PROBE FAIL: called again'; END IF;
  SELECT count(*), count(DISTINCT o.licence_no) INTO _n, _price FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id AND o.status = 'paid'
     AND o.photographer_minor = o.paid_minor - o.fee_minor - o.commission_minor AND o.paid_minor = o.due_minor;
  IF _n <> 2 OR _price <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: % licences, % numbers', _n, _price; END IF;
  IF (SELECT count(*) FROM public.email_send_log e WHERE e.template_name = 'marketplace-licence') <> _m + 1 THEN RAISE EXCEPTION 'PROBE FAIL: not exactly one e-mail'; END IF;
  IF public.mp_cart_ids() <> ARRAY[_p2] THEN RAISE EXCEPTION 'PROBE FAIL: bought photos stay in the cart'; END IF;
  SELECT count(*) INTO _n FROM public.mp_my_purchases() x WHERE x.photo_id IN (_p1, _p3);
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: My purchases shows %', _n; END IF;
  BEGIN PERFORM public.mp_cart_put(_p1); RAISE EXCEPTION 'PROBE FAIL: an owned licence in the cart'; EXCEPTION WHEN unique_violation THEN NULL; END;
  IF NOT public.mp_checkout_back(_k.checkout_id, NULL) OR public.mp_checkout_back(_k.checkout_id, NULL) THEN RAISE EXCEPTION 'PROBE FAIL: two calls may send the money back'; END IF;
  IF NOT public.mp_checkout_back(_k.checkout_id, 'rfnd_Probe8240') THEN RAISE EXCEPTION 'PROBE FAIL: money back'; END IF;
  SELECT * INTO _k2 FROM public.mp_checkout_gateway(_k.checkout_id, _b);
  IF NOT _k2.back_done OR _k2.sold <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: the money that went back is not written down'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_checkout_gateway(_k.checkout_id, _s1)) THEN RAISE EXCEPTION 'PROBE FAIL: someone else reads the checkout'; END IF;

  -- a full refund at Razorpay ends every licence of that payment
  FOR _o IN SELECT x.id FROM public.mp_orders_by_gateway('pay_Probe8240a', 'order_Probe8240a') AS x(id) LOOP PERFORM public.mp_order_reverse(_o.id, 'pay_Probe8240a', 'refund probe'); END LOOP;
  SELECT count(*) INTO _n FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id AND o.status = 'refunded';
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: % of 2 licences ended', _n; END IF;

  -- a payment refused as a whole
  _items := jsonb_build_array(_items -> 0, _items -> 2);
  _j := public.mp_basket_quote(_items, 'inr', NULL);
  SELECT * INTO _k FROM public.mp_checkout_place(_items, 'inr', NULL, (_j ->> 'due')::bigint);
  IF public.mp_checkout_void(_k.checkout_id, 'pay_Probe8240b', 'probe') <> 'voided' OR public.mp_checkout_void(_k.checkout_id, 'pay_Probe8240b', 'probe') <> 'already_voided' THEN RAISE EXCEPTION 'PROBE FAIL: void'; END IF;
  BEGIN PERFORM public.mp_checkout_paid(_k.checkout_id, NULL, 'pay_Probe8240b', _k.amount_minor, 0, 0, NULL); RAISE EXCEPTION 'PROBE FAIL: a closed checkout was paid'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  RAISE NOTICE 'PROBE PASS: 8240';
END
$p$;

ROLLBACK;
