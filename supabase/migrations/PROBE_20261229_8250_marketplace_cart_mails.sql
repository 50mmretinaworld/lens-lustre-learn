-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8250 marketplace: cart reminder e-mails.
-- WRITES NOTHING: one transaction, ROLLBACK (the mail queue is inside it, so nobody gets an e-mail). FAILS before apply.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE
  _a uuid; _b uuid; _s uuid; _t text; _j jsonb; _n bigint; _c uuid; _key uuid; _d jsonb;
  _p1 uuid := 'c0000001-0000-4000-8000-000000008250'; _p2 uuid := 'c0000002-0000-4000-8000-000000008250';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_cart_mail') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8250 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['mp_cart_mail_run(jsonb)', 'mp_cart_mail_compose(uuid)', 'mp_cart_mail_html(text,text,jsonb,uuid)', 'mp_cart_mail_samples()'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: a member may call %', _t; END IF;
  END LOOP;
  IF NOT has_function_privilege('anon', 'public.mp_cart_mail_choice(uuid,boolean)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: the stop link needs a sign-in'; END IF;
  IF has_function_privilege('anon', 'public.admin_mp_cart_mail_save(jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: a visitor may call the Admin function'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks t WHERE t.task = 'marketplace-cart-mail' AND t.enabled) THEN RAISE EXCEPTION 'PROBE FAIL: no daily task'; END IF;
  IF public.mp_money_text(100, 'inr') <> '₹1' OR public.mp_money_text(180, 'inr') <> '₹1.80' OR public.mp_money_text(149900, 'inr') <> '₹1,499' OR public.mp_money_text(550, 'usd') <> '$5.50' THEN RAISE EXCEPTION 'PROBE FAIL: money words'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id AND u.email IS NOT NULL WHERE r.role::text = 'admin'
     AND NOT EXISTS (SELECT 1 FROM public.suppressed_emails e WHERE e.email = lower(u.email)) LIMIT 1;
  SELECT x.ids[1], x.ids[2] INTO _b, _s FROM (SELECT array_agg(q.id) AS ids FROM (
    SELECT p.id FROM public.profiles p JOIN auth.users u ON u.id = p.id AND u.email IS NOT NULL WHERE NOT p.is_suspended AND NOT p.is_banned
       AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.suppressed_emails e WHERE e.email = lower(u.email))
       AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.created_at LIMIT 2) q) x;
  IF _a IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,buy}', '"all"') WHERE id;
  DELETE FROM public.mp_cart WHERE true;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, _s, 'live', v.ti, '{probe8250}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t, (VALUES (_p1, 'Zq one <b>'), (_p2, 'Zq two')) v(p, ti) WHERE t.id;
  INSERT INTO public.mp_cart (user_id, photo_id, seen_std, seen_ext, added_at)
  SELECT _b, p.id, p.price_std, p.price_ext, now() - interval '3 days' FROM public.mp_photos p WHERE p.id IN (_p1, _p2);

  -- three days: too early. sixteen days: "waiting", one e-mail, the title cannot bring its own HTML
  UPDATE public.mp_cart_mail SET is_on = true, days = 15 WHERE id;
  IF public.mp_cart_mail_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: an e-mail after three days'; END IF;
  UPDATE public.mp_cart SET added_at = now() - interval '16 days' WHERE user_id = _b;
  _j := public.mp_cart_mail_compose(_b);
  IF _j ->> 'kind' <> 'wait' OR _j ->> 'subject' <> 'Your cart is waiting' OR position('<b>Zq one &lt;b&gt;</b>' IN _j ->> 'html') = 0 THEN RAISE EXCEPTION 'PROBE FAIL: the waiting e-mail %', _j ->> 'subject'; END IF;
  IF public.mp_cart_mail_run() <> 1 OR public.mp_cart_mail_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: not exactly one e-mail'; END IF;
  SELECT count(*) INTO _n FROM public.email_send_log e WHERE e.template_name = 'marketplace-cart' AND e.created_at >= now();
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: % e-mails in the book', _n; END IF;

  -- a price drop, then the same drop is no news any more
  UPDATE public.mp_cart SET told_std = told_std + 50 WHERE user_id = _b AND photo_id = _p1;
  _j := public.mp_cart_mail_compose(_b);
  IF _j ->> 'kind' <> 'drop' OR _j ->> 'subject' <> 'Price dropped on 1 photo in your cart' OR position('One photo you kept cost less now.' IN _j ->> 'html') = 0 OR position('<s ' IN _j ->> 'html') = 0 THEN RAISE EXCEPTION 'PROBE FAIL: price drop %', _j ->> 'subject'; END IF;

  -- a new coupon together with the drop stands in the same e-mail; alone it is an offer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  UPDATE public.mp_cart_mail_people SET last_at = now() - interval '16 days' WHERE user_id = _b;
  _c := public.admin_mp_coupon_save('ZQPROBE50', 20, NULL, now() + interval '5 days', NULL, NULL);
  INSERT INTO public.mp_coupon_sellers (coupon_id, seller_id, accepted) VALUES (_c, _s, true);
  _j := public.mp_cart_mail_compose(_b);
  IF _j ->> 'kind' <> 'drop' OR position('ZQPROBE50: 20% off' IN _j ->> 'html') = 0 THEN RAISE EXCEPTION 'PROBE FAIL: all the news in one e-mail'; END IF;
  IF public.mp_cart_mail_run() <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the second e-mail'; END IF;
  UPDATE public.mp_cart_mail_people SET last_at = now() - interval '16 days' WHERE user_id = _b;
  _j := public.mp_cart_mail_compose(_b);
  IF _j ->> 'kind' <> 'offer' OR _j ->> 'subject' <> 'ZQPROBE50: 20% off the photos in your cart' THEN RAISE EXCEPTION 'PROBE FAIL: offer %', _j ->> 'subject'; END IF;

  -- "Stop these emails", without a sign-in
  SELECT m.stop_key INTO _key FROM public.mp_cart_mail_people m WHERE m.user_id = _b;
  IF position(_key::text IN _j ->> 'html') = 0 OR public.mp_cart_mail_choice(_key) <> 'on' OR public.mp_cart_mail_choice(_key, true) <> 'stopped' THEN RAISE EXCEPTION 'PROBE FAIL: the stop link'; END IF;
  IF public.mp_cart_mail_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: an e-mail after the member stopped them'; END IF;
  IF public.mp_cart_mail_choice(_key, false) <> 'on' OR public.mp_cart_mail_choice(gen_random_uuid(), true) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: the stop link, back on'; END IF;

  -- nothing on sale in the cart, or switched off: no e-mail
  UPDATE public.mp_photos SET status = 'hidden' WHERE id IN (_p1, _p2);
  IF public.mp_cart_mail_compose(_b) IS NOT NULL OR public.mp_cart_mail_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: an e-mail about photos that are not on sale'; END IF;
  UPDATE public.mp_photos SET status = 'live' WHERE id IN (_p1, _p2);
  _d := public.admin_mp_cart_mail();
  PERFORM public.admin_mp_cart_mail_save(_d || '{"on": false}');
  IF public.mp_cart_mail_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: switched off, and still one'; END IF;

  -- Admin: save, wrong values, a test to the own address
  _d := public.admin_mp_cart_mail_save(jsonb_set(_d, '{words,wait,subject}', '" We kept {photos} for you "'));
  IF _d #>> '{words,wait,subject}' <> 'We kept {photos} for you' THEN RAISE EXCEPTION 'PROBE FAIL: the words were not kept'; END IF;
  BEGIN PERFORM public.admin_mp_cart_mail_save(_d || '{"days": 0}'); RAISE EXCEPTION 'PROBE FAIL: every 0 days'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.admin_mp_cart_mail_save(jsonb_set(_d, '{words,drop,line}', '""')); RAISE EXCEPTION 'PROBE FAIL: an empty line'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.admin_mp_cart_mail_test(k, _d) FROM unnest(ARRAY['drop', 'offer', 'wait']) k;
  SELECT count(*) INTO _n FROM public.email_send_log e WHERE e.template_name = 'marketplace-cart-test' AND e.created_at >= now();
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: % of 3 tests', _n; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  BEGIN PERFORM public.admin_mp_cart_mail(); RAISE EXCEPTION 'PROBE FAIL: a member reads the Admin page'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PROBE PASS: 8250';
END
$p$;

ROLLBACK;
