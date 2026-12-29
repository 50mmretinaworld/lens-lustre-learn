-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8220 marketplace: photo numbers, Admin photo pages, coupon list, figure words, button colours.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _p1 uuid := 'ab12cd34-0000-4000-8000-000000008220'; _p2 uuid := 'ff0ab12c-0000-4000-8000-000000008221';
  _j jsonb; _n bigint; _c uuid; _e text; _t text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.mp_shop_find(text,integer)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8220 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['admin_mp_find(text,integer)', 'admin_mp_photo_counts(text,text,uuid,boolean)', 'admin_mp_coupon_set(uuid,jsonb)', 'admin_mp_figure_words(jsonb)', 'admin_mp_coupons()',
                            'admin_mp_photos(text,text,text,text,uuid,boolean,integer,integer,uuid[])'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;

  IF (SELECT p.provolatile FROM pg_proc p WHERE p.oid = 'public.mp_shop_coupons(uuid,text)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'PROBE FAIL: the coupon list would run read-only through the API and fail';
  END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,guest}', 'true') WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, _s, v.st, v.ti, '{probe8220}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t, (VALUES (_p1, 'live', 'Zqprobe harbour'), (_p2, 'hidden', 'Zqprobe tower')) v(p, st, ti) WHERE t.id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  -- a number, short or whole, with and without #; words; the shop never shows a hidden photo
  IF public.mp_shop_find('#ab12cd34') #>> '{photos,0,id}' IS DISTINCT FROM _p1::text OR public.mp_shop_find('AB12CD34') #>> '{photos,0,title}' IS DISTINCT FROM 'Zqprobe harbour'
     THEN RAISE EXCEPTION 'PROBE FAIL: a whole number does not find its photo'; END IF;
  IF NOT public.mp_shop_find('#ab12c', 12) -> 'photos' @> jsonb_build_array(jsonb_build_object('id', _p1)) THEN RAISE EXCEPTION 'PROBE FAIL: half a number finds nothing'; END IF;
  IF public.mp_shop_find('zqprobe', 12) -> 'photos' @> jsonb_build_array(jsonb_build_object('id', _p2)) THEN RAISE EXCEPTION 'PROBE FAIL: the shop shows a hidden photo'; END IF;
  _j := public.admin_mp_find('#ab12c', 20) -> 'photos';
  IF NOT (_j @> jsonb_build_array(jsonb_build_object('id', _p1)) AND _j @> jsonb_build_array(jsonb_build_object('id', _p2, 'status', 'hidden'))) THEN RAISE EXCEPTION 'PROBE FAIL: Admin does not find both states'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => '#ab12cd34') x WHERE x.id = _p1;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the shop list does not know the number'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'zqprobe harbour') x;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the shop list does not find words any more'; END IF;

  -- Admin's list: search, count, page, and exactly these photos
  IF public.admin_mp_photo_counts('zqprobe') IS DISTINCT FROM '{"live": 1, "hidden": 1}'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: counts %', public.admin_mp_photo_counts('zqprobe'); END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_photos('hidden', 'zqprobe') x WHERE x.id = _p2;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the Admin list does not search'; END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_photos(_status => NULL, _seller => _s, _limit => 1, _offset => 1);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the Admin list has no second page'; END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_photos(_ids => ARRAY[_p1, _p2]);
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: chosen photos'; END IF;
  PERFORM public.admin_mp_photos(_status => 'live');                    -- the call of the page before 8220

  -- coupons: only accepted, listed ones; the line and the last day can change, the percent cannot
  _c := public.admin_mp_coupon_save('ZQPROBE20', 10, NULL, now() + interval '5 days', NULL, NULL);
  SELECT count(*) INTO _n FROM public.mp_shop_coupons(_p1) x WHERE x.code = 'ZQPROBE20';
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a coupon nobody accepted is shown'; END IF;
  INSERT INTO public.mp_coupon_sellers (coupon_id, seller_id, accepted) VALUES (_c, _s, true);
  PERFORM public.admin_mp_coupon_set(_c, jsonb_build_object('offer', ' Festival ', 'ends_at', now() + interval '9 days'));
  SELECT x.offer INTO _t FROM public.mp_shop_coupons(_p1) x WHERE x.code = 'ZQPROBE20';
  IF _t IS DISTINCT FROM 'Festival' THEN RAISE EXCEPTION 'PROBE FAIL: the coupon is not shown with its line'; END IF;
  PERFORM public.admin_mp_coupon_set(_c, '{"listed": false}');
  SELECT count(*) INTO _n FROM public.mp_shop_coupons(_p1) x WHERE x.code = 'ZQPROBE20';
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a secret coupon is shown'; END IF;
  BEGIN
    PERFORM public.admin_mp_coupon_set(_c, '{"pct": 50}');
    RAISE EXCEPTION 'PROBE FAIL: the percent could be changed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- words of the figures: live at once; colours: a colour or empty
  PERFORM public.admin_mp_figure_words('{"lovePre": "Our pick", "soldPost": "sold, says our team"}');
  IF public.mp_shop_page() #>> '{figureWords,lovePre}' IS DISTINCT FROM 'Our pick' THEN RAISE EXCEPTION 'PROBE FAIL: the shop does not get the words'; END IF;
  PERFORM public.mp_page_check('{"look": {"buttons": {"buy": "", "cart": "#ea580c"}}}');
  BEGIN
    PERFORM public.mp_page_check('{"look": {"buttons": {"cart": "red;}"}}}');
    RAISE EXCEPTION 'PROBE FAIL: a wrong colour was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- a member who is no admin
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  FOREACH _t IN ARRAY ARRAY['admin_mp_find(''ab'')', 'admin_mp_photo_counts()', 'admin_mp_figure_words(''{}'')', 'admin_mp_coupon_set(gen_random_uuid(), ''{}'')'] LOOP
    BEGIN
      EXECUTE 'SELECT public.' || _t;
      RAISE EXCEPTION 'PROBE FAIL: a member could call %', _t;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  RAISE NOTICE 'PROBE PASS: 8220';
END
$p$;

ROLLBACK;
