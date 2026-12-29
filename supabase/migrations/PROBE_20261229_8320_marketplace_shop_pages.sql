-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8320 marketplace: the public shop pages (plurals, "Did you mean", one rate, the shop about text,
-- full licence texts and the tax line in the page check).
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _p1 uuid := 'ab12cd34-0000-4000-8000-000000008320';
  _j jsonb; _t text; _n bigint; _bio text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.mp_shop_fix(text)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8320 is not applied'; END IF;

  -- who may call what
  FOREACH _t IN ARRAY ARRAY['mp_shop_fix(text)', 'mp_shop_rate()', 'mp_shop_people(integer)', 'mp_shop_seller(text)',
                            'mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)'] LOOP
    IF NOT has_function_privilege('anon', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: guests cannot call %', _t; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.admin_mp_seller_about(uuid,text)', 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.admin_mp_seller_about(uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_search_stem(text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_shop_about(text,text,jsonb,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: who may call the inside or admin functions';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('public.mp_shop_fix(text)'::regprocedure, 'public.mp_shop_rate()'::regprocedure, 'public.admin_mp_seller_about(uuid,text)'::regprocedure,
               'public.mp_shop_people(integer)'::regprocedure, 'public.mp_shop_seller(text)'::regprocedure)
             AND (NOT prosecdef OR NOT coalesce(proconfig, '{}') @> ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'PROBE FAIL: a function runs without its own search_path';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.admin_mp_seller_about(uuid,text)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'PROBE FAIL: the admin writer is not VOLATILE (PostgREST would run it read only)';
  END IF;

  -- plurals and the rate
  IF public.mp_search_stem('temples') <> 'temple' OR public.mp_search_stem('beaches') <> 'beach' OR public.mp_search_stem('glass') <> 'glass'
     OR public.mp_search_stem('lotus') <> 'lotus' OR public.mp_search_stem('puppies') <> 'pupp' OR public.mp_search_stem('bus') <> 'bus' THEN
    RAISE EXCEPTION 'PROBE FAIL: the plural rule is wrong';
  END IF;
  IF public.mp_shop_rate() IS DISTINCT FROM coalesce(public.mp_usd_rate(), 85) THEN RAISE EXCEPTION 'PROBE FAIL: the shop rate is not the one rate'; END IF;
  IF position('mp_shop_rate()' IN pg_get_functiondef('public.mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: the price order does not use the one rate';
  END IF;

  -- the page check: full licence texts and the tax line
  PERFORM public.mp_page_check('{"lic": {"std": {"full": "Plain words."}, "ext": {"full": ""}}, "words": {"tax": "Price includes GST."}}');
  PERFORM public.mp_page_check('{"words": {"tax": ""}}');
  BEGIN
    PERFORM public.mp_page_check(jsonb_build_object('lic', jsonb_build_object('std', jsonb_build_object('full', repeat('x', 8001)))));
    RAISE EXCEPTION 'PROBE FAIL: a full licence of 8001 letters was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.mp_page_check('{"words": {"tax": 5}}');
    RAISE EXCEPTION 'PROBE FAIL: a tax line that is not words was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- a photographer with one photo on sale
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,guest}', 'true') WHERE id;
  UPDATE public.profiles SET bio = 'Zqprobe profile words', privacy_settings = coalesce(privacy_settings, '{}'::jsonb) || '{"bio": "public", "city_country": "public"}', current_city = 'Zqtown'
   WHERE id = _s;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT _p1, _s, 'live', 'Zqprobe zqvaranasi ghats', '{zqtemple}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || _p1 || '.jpg', 'image/jpeg', 5000000,
         md5(_p1::text), encode(sha256(convert_to(_p1::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || _p1 || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t WHERE t.id;

  -- a guest: plurals find the photo, a small mistake is corrected, a known word needs nothing
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true), set_config('request.jwt.claim.sub', '', true);
  IF NOT EXISTS (SELECT 1 FROM public.mp_shop_photos(_q => 'zqtemples') x WHERE x.id = _p1) THEN RAISE EXCEPTION 'PROBE FAIL: "zqtemples" does not find "zqtemple"'; END IF;
  _j := public.mp_shop_fix('zqvaranassi');
  IF _j ->> 'fix' IS DISTINCT FROM 'zqvaranasi' OR NOT (_j -> 'close') ? 'zqvaranasi' THEN RAISE EXCEPTION 'PROBE FAIL: the correction is %', _j; END IF;
  IF public.mp_shop_fix('zqprobe') ->> 'fix' IS NOT NULL OR public.mp_shop_fix('#ab12') ->> 'fix' IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a word that is found was corrected'; END IF;
  SELECT x.total INTO _n FROM public.mp_shop_photos(_q => (_j ->> 'fix')) x LIMIT 1;
  IF coalesce(_n, 0) < 1 THEN RAISE EXCEPTION 'PROBE FAIL: the corrected word finds nothing'; END IF;

  -- the about text: the profile's own words, the place, and the best photo on the card
  SELECT x.bio, x.place INTO _bio, _t FROM public.mp_shop_seller(_s::text) x;
  IF _bio IS DISTINCT FROM 'Zqprobe profile words' OR _t IS DISTINCT FROM 'Zqtown' THEN RAISE EXCEPTION 'PROBE FAIL: the photographer page reads % / %', _bio, _t; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_shop_people(24) x WHERE x.seller_id = _s AND x.best = 'market/preview/' || _p1 || '.webp') THEN
    RAISE EXCEPTION 'PROBE FAIL: the photographer card has no best photo';
  END IF;
  UPDATE public.profiles SET privacy_settings = privacy_settings || '{"bio": "only_me", "city_country": "friends"}' WHERE id = _s;
  SELECT x.bio, x.place INTO _bio, _t FROM public.mp_shop_seller(_s::text) x;
  IF _bio IS NOT NULL OR _t IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: words the member keeps to themselves are shown in the shop'; END IF;

  -- a member who is not an admin cannot change it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  BEGIN
    PERFORM public.admin_mp_seller_about(_s, 'Mine');
    RAISE EXCEPTION 'PROBE FAIL: a member changed the shop about text';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'PROBE FAIL%' THEN RAISE; END IF;
  END;

  -- an admin: own words, then none, then the profile's again
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  IF public.admin_mp_seller_about(_s, '  Rivers of Bengal.  ') <> 'Rivers of Bengal.' THEN RAISE EXCEPTION 'PROBE FAIL: the about text was not kept'; END IF;
  IF (SELECT x.bio FROM public.mp_shop_seller(_s::text) x) IS DISTINCT FROM 'Rivers of Bengal.'
     OR NOT EXISTS (SELECT 1 FROM public.mp_shop_people(24) x WHERE x.seller_id = _s AND x.bio = 'Rivers of Bengal.') THEN
    RAISE EXCEPTION 'PROBE FAIL: the shop does not show the admin''s about text';
  END IF;
  PERFORM public.admin_mp_seller_about(_s, '');
  IF (SELECT x.bio FROM public.mp_shop_seller(_s::text) x) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a hidden about text still shows'; END IF;
  UPDATE public.profiles SET privacy_settings = privacy_settings || '{"bio": "public"}' WHERE id = _s;
  PERFORM public.admin_mp_seller_about(_s, NULL);
  IF (SELECT x.bio FROM public.mp_shop_seller(_s::text) x) IS DISTINCT FROM 'Zqprobe profile words' THEN RAISE EXCEPTION 'PROBE FAIL: the profile text does not come back'; END IF;
  IF (SELECT count(*) FROM public.mp_audit x WHERE x.actor = _a AND x.action = 'seller_about' AND x.target_user = _s) <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: a change of the about text is not in the history'; END IF;
  BEGIN
    PERFORM public.admin_mp_seller_about(_s, repeat('x', 301));
    RAISE EXCEPTION 'PROBE FAIL: an about text of 301 letters was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  RAISE NOTICE 'PROBE PASS: 8320';
END
$p$;

ROLLBACK;
