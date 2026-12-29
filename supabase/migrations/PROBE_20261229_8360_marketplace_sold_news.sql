-- PROBE · 20261229_8360 marketplace: the photographer is told about a sale and about the money.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
BEGIN;
SET LOCAL statement_timeout = '90s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE
  _a uuid; _b uuid; _s1 uuid; _s2 uuid; _j jsonb; _k record; _x record; _n bigint; _m bigint; _day text;
  _p1 uuid := 'c0000001-0000-4000-8000-000000008360'; _p2 uuid := 'c0000002-0000-4000-8000-000000008360'; _p3 uuid := 'c0000003-0000-4000-8000-000000008360';
  _items jsonb;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.tg_mp_orders_sale_news()') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8360 is not applied'; END IF;
  IF has_function_privilege('authenticated', 'public.mp_sale_words(text,text,text,text,bigint,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_mp_orders_sale_news()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_mail_test(text,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_mail_test(text,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call what'; END IF;

  -- one admin, one buyer, two photographers: the first has two photos in the payment, the second one
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT x.ids[1], x.ids[2], x.ids[3] INTO _b, _s1, _s2 FROM (SELECT array_agg(q.id) AS ids FROM (
    SELECT p.id FROM public.profiles p WHERE NOT p.is_suspended AND NOT p.is_banned
       AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.created_at LIMIT 3) q) x;
  IF _a IS NULL OR _s2 IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,buy}', '"all"'), mails = mails - 'sold' - 'paid' WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT v.s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t, (VALUES (_s1), (_s2)) v(s) WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, v.s, 'live', v.ti, '{probe8360}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || v.s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t, (VALUES (_p1, _s1, 'Zq one'), (_p2, _s1, 'Zq two'), (_p3, _s2, 'Zq {amount}')) v(p, s, ti) WHERE t.id;

  -- one payment for three photos
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  _items := jsonb_build_array(jsonb_build_object('photo', _p1, 'licence', 'standard'), jsonb_build_object('photo', _p2, 'licence', 'standard'), jsonb_build_object('photo', _p3, 'licence', 'extended'));
  _j := public.mp_basket_quote(_items, 'inr', NULL);
  SELECT * INTO _k FROM public.mp_checkout_place(_items, 'inr', NULL, (_j ->> 'due')::bigint);
  PERFORM public.mp_checkout_attach(_k.checkout_id, 'order_Probe8360a');
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id IN (_s1, _s2) AND u.type IN ('shop_photo_sold', 'shop_photo_paid');
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a message before the payment'; END IF;
  _j := public.mp_checkout_paid(_k.checkout_id, 'order_Probe8360a', 'pay_Probe8360a', _k.amount_minor, 7, 1, '{}');
  IF (_j ->> 'sold')::int <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: the payment itself: %', _j; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;

  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id IN (_s1, _s2) AND u.type = 'shop_photo_sold';
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: % messages for one payment to two photographers', _n; END IF;
  SELECT public.mp_money_text(sum(o.photographer_minor)::bigint, 'inr') AS amount, to_char(max(o.hold_until) AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY') AS until_day
    INTO _x FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id AND o.seller_id = _s1;
  _day := _x.until_day;
  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id = _s1 AND u.type = 'shop_photo_sold' AND u.title = '2 of your photos are sold'
     AND u.message = _x.amount || ' is yours, held until ' || _day || '.';
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the words for two photos'; END IF;
  SELECT public.mp_money_text(o.photographer_minor, 'inr') AS amount INTO _x FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id AND o.seller_id = _s2;
  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id = _s2 AND u.type = 'shop_photo_sold' AND u.title = 'Your photo is sold'
     AND u.message = '“Zq {amount}”, Extended licence. ' || _x.amount || ' is yours, held until ' || _day || '.';
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the words for one photo'; END IF;

  -- the money goes to the Wallet: the orders change as mp_release_run changes them; a sum of 0 is no message
  UPDATE public.mp_orders o SET status = 'released', released_at = now(), wallet_usd = CASE WHEN o.seller_id = _s1 THEN 0.50 ELSE 0 END, usd_rate = 85
   WHERE o.checkout_id = _k.checkout_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  SELECT count(*), count(*) FILTER (WHERE u.user_id = _s1 AND u.title = 'Money is in your Wallet' AND u.message LIKE '₹% for 2 photos.') INTO _n, _m
    FROM public.user_notifications u WHERE u.user_id IN (_s1, _s2) AND u.type = 'shop_photo_paid';
  IF _n <> 1 OR _m <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: % messages about the money, % right (one expected)', _n, _m; END IF;

  -- a refund afterwards sends neither message
  PERFORM public.mp_order_reverse(o.id, 'pay_Probe8360a', 'refund probe') FROM public.mp_orders o WHERE o.checkout_id = _k.checkout_id AND o.seller_id = _s2;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id IN (_s1, _s2) AND u.type IN ('shop_photo_sold', 'shop_photo_paid');
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: % messages after a refund, three expected', _n; END IF;

  -- the admin's words are kept and used, and the test goes into the admin's own bell
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  _j := public.admin_mp_mails_save('{"sold": {"subject": "Sold", "body": "{photo}: {amount}, {day}"}}');
  IF _j #>> '{mails,sold,subject}' IS DISTINCT FROM 'Sold' THEN RAISE EXCEPTION 'PROBE FAIL: the words were not kept'; END IF;
  IF public.mp_sale_words('sold', 'body', _j #>> '{mails,sold,body}', 'Zq {day}', 1, 'standard', '₹5', '1 Mar 2027') <> 'Zq {day}: ₹5, 1 Mar 2027' THEN
    RAISE EXCEPTION 'PROBE FAIL: the words of the admin';
  END IF;
  PERFORM public.admin_mp_mail_test('sold', '{"subject": "", "body": ""}');
  PERFORM public.admin_mp_mail_test('paid', '{"subject": "Paid", "body": "{amount}"}');
  PERFORM public.admin_mp_mail_test('live', '{"subject": "", "body": ""}');
  SELECT count(*) INTO _n FROM public.user_notifications u WHERE u.user_id = _a AND u.created_at >= now()
     AND ((u.type = 'shop_photo_sold' AND u.message LIKE '%Standard licence. ₹239 is yours, held until %')
          OR (u.type = 'shop_photo_paid' AND u.title = 'Paid' AND u.message = '₹239') OR u.type = 'shop_photo_live');
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: % of 3 test messages', _n; END IF;
  BEGIN
    PERFORM public.admin_mp_mail_test('other', '{"subject": "", "body": ""}');
    RAISE EXCEPTION 'PROBE FAIL: an unknown kind';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  RAISE NOTICE 'PROBE PASS: 8360';
END
$p$;

ROLLBACK;
