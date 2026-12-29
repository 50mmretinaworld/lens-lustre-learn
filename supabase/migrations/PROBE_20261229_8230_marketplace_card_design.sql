-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8230 marketplace: Card Design (card view per photo, Auto, remembered view, card shape).
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _p1 uuid := 'ab12cd34-0000-4000-8000-000000008230'; _p2 uuid := 'ab12cd34-0000-4000-8000-000000008231';
  _v jsonb := '{"mode": "fill", "x": 0.25, "y": 1, "z": 2.5, "r": -3.5, "bg": "blur", "k": "own"}';
  _w jsonb := '{"mode": "whole", "x": 0.5, "y": 0.5, "z": 1, "r": 0, "bg": "tone", "k": "whole"}';
  _au jsonb := '{"s": {"4/5": [0.9, 0.5, 0.8, 0.4], "16/9": [0.5, 0.1, 0.5, 0.2]}, "t": "#33415e"}';
  _j jsonb; _n bigint; _t text; _st text; _at timestamptz;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.mp_photo_card(uuid,jsonb,jsonb,boolean)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8230 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['mp_photo_card(uuid,jsonb,jsonb,boolean)', 'mp_photo_card_all(jsonb,boolean)', 'mp_card_auto_fill(jsonb)', 'mp_my_card()', 'admin_mp_card_missing(integer)', 'mp_my_photos()'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.mp_shop_cards(uuid[],bigint)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_card_of(jsonb,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: an inside function can be called from outside';
  END IF;
  FOREACH _t IN ARRAY ARRAY['mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)', 'mp_shop_similar(uuid,integer)', 'mp_shop_by_picture(text,text[],text,integer)', 'mp_shop_photo(uuid)'] LOOP
    IF NOT has_function_privilege('anon', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: guests can no longer call %', _t; END IF;
    IF pg_get_function_result(('public.' || _t)::regprocedure) NOT LIKE '%card jsonb)' THEN RAISE EXCEPTION 'PROBE FAIL: % does not answer the card', _t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('public.mp_photo_card(uuid,jsonb,jsonb,boolean)'::regprocedure, 'public.mp_photo_card_all(jsonb,boolean)'::regprocedure,
               'public.mp_card_auto_fill(jsonb)'::regprocedure, 'public.mp_my_card()'::regprocedure, 'public.admin_mp_card_missing(integer)'::regprocedure)
             AND (NOT prosecdef OR NOT coalesce(proconfig, '{}') @> ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'PROBE FAIL: a function of the photographer runs without its own search_path';
  END IF;

  -- the rules of a view
  IF NOT public.mp_card_view_ok(_v) OR NOT public.mp_card_view_ok(_w) OR NOT public.mp_card_view_ok(NULL) THEN RAISE EXCEPTION 'PROBE FAIL: a good view is refused'; END IF;
  IF public.mp_card_view_ok(_v || '{"z": 4.5}') OR public.mp_card_view_ok(_v || '{"r": 16}') OR public.mp_card_view_ok(_v || '{"r": 1.2}')
     OR public.mp_card_view_ok(_v || '{"x": -0.1}') OR public.mp_card_view_ok(_v || '{"bg": "red"}') OR public.mp_card_view_ok(_v || '{"more": 1}')
     OR public.mp_card_view_ok(_v - 'k') OR public.mp_card_view_ok(_v || '{"x": "0.5"}') OR public.mp_card_view_ok('[]') THEN
    RAISE EXCEPTION 'PROBE FAIL: a wrong view is accepted';
  END IF;
  IF NOT public.mp_card_auto_ok(_au) OR public.mp_card_auto_ok('{"s": {"5/4": [0, 0, 0, 0]}}') OR public.mp_card_auto_ok('{"s": {"4/5": [0, 0, 2, 0]}}')
     OR public.mp_card_auto_ok('{"s": {"4/5": [0, 0, 0]}}') OR public.mp_card_auto_ok('{"s": {}, "t": "red"}') OR public.mp_card_auto_ok('{"s": {}, "x": 1}') THEN
    RAISE EXCEPTION 'PROBE FAIL: the Auto rules are wrong';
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
  SELECT v.p, _s, v.st, v.ti, '{probe8230}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now() - interval '3 days'
    FROM public.mp_settings t, (VALUES (_p1, 'live', 'Zqprobe card harbour'), (_p2, 'review', 'Zqprobe card tower')) v(p, st, ti) WHERE t.id;

  -- the photographer: a view for a photo on sale, with Auto, remembered for the next photos
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  _j := public.mp_photo_card(_p1, _v, _au, true);
  IF _j IS DISTINCT FROM jsonb_build_object('view', _v, 'auto', _au) THEN RAISE EXCEPTION 'PROBE FAIL: the saved card is %', _j; END IF;
  SELECT p.status, p.reviewed_at INTO _st, _at FROM public.mp_photos p WHERE p.id = _p1;
  IF _st <> 'live' OR _at > now() - interval '2 days' THEN RAISE EXCEPTION 'PROBE FAIL: changing the view sent the photo back to review'; END IF;
  IF public.mp_my_card() -> 'usual' IS DISTINCT FROM _v THEN RAISE EXCEPTION 'PROBE FAIL: the kind of view is not remembered'; END IF;
  -- Auto is measured once: a second one does not replace it
  PERFORM public.mp_photo_card(_p1, NULL, '{"s": {"1/1": [0, 0, 0, 0]}}', false);
  IF (SELECT p.card_auto FROM public.mp_photos p WHERE p.id = _p1) IS DISTINCT FROM _au OR (SELECT p.card_view FROM public.mp_photos p WHERE p.id = _p1) IS NOT NULL
     OR public.mp_my_card() -> 'usual' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'PROBE FAIL: back to Auto, or forgetting the kind of view, does not work';
  END IF;
  IF public.mp_card_auto_fill(jsonb_build_array(jsonb_build_object('id', _p2, 'auto', _au), jsonb_build_object('id', _p1, 'auto', _au))) <> 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: Auto is filled where it was there already, or not filled where it was missing';
  END IF;
  _n := public.mp_photo_card_all(_w);          -- its own statement: a count in the same one does not see the change yet
  IF _n < 2 OR (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = _s AND p.card_view = _w) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: Use for all my photos';
  END IF;
  SELECT x.card INTO _j FROM public.mp_my_photos() x WHERE x.id = _p2;
  IF _j IS DISTINCT FROM jsonb_build_object('view', _w, 'auto', _au) THEN RAISE EXCEPTION 'PROBE FAIL: My photos answers %', _j; END IF;
  BEGIN
    PERFORM public.mp_photo_card(_p1, _v || '{"z": 9}');
    RAISE EXCEPTION 'PROBE FAIL: a zoom of 9 was kept';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.admin_mp_card_missing();
    RAISE EXCEPTION 'PROBE FAIL: a member could read the photos without Auto';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- the shop answers the card with every photo
  SELECT x.card INTO _j FROM public.mp_shop_photos(_q => 'zqprobe card') x WHERE x.id = _p1;
  IF _j IS DISTINCT FROM jsonb_build_object('view', _w, 'auto', _au) THEN RAISE EXCEPTION 'PROBE FAIL: the shop list answers %', _j; END IF;
  SELECT x.card INTO _j FROM public.mp_shop_photo(_p1) x;
  IF _j -> 'view' IS DISTINCT FROM _w THEN RAISE EXCEPTION 'PROBE FAIL: the photo page answers %', _j; END IF;
  IF public.mp_may('picture') THEN
    SELECT count(*) INTO _n FROM public.mp_shop_by_picture('00000000000000ff', '{}', 'landscape', 60) x WHERE x.id = _p1 AND x.card IS NOT NULL;
    IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: search with a picture does not answer the card'; END IF;
  END IF;
  PERFORM x.card FROM public.mp_shop_similar(_p1) x;

  -- another person (here an admin) cannot change the photographer's view; an admin reads the photos without Auto
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  BEGIN
    PERFORM public.mp_photo_card(_p1, _v);
    RAISE EXCEPTION 'PROBE FAIL: somebody else changed the view';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.mp_photos SET card_auto = NULL WHERE id = _p2;
  IF NOT EXISTS (SELECT 1 FROM public.admin_mp_card_missing(200) x WHERE x.id = _p2) THEN RAISE EXCEPTION 'PROBE FAIL: the admin does not see a photo without Auto'; END IF;
  IF public.mp_card_auto_fill(jsonb_build_array(jsonb_build_object('id', _p2, 'auto', _au))) <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: an admin cannot fill Auto'; END IF;

  -- the card shape of the shop page (with the categories of today: 8300 refuses to lose one that photos carry)
  PERFORM public.mp_page_check(jsonb_build_object('card', jsonb_build_object('shape', '16/9'), 'cats', (SELECT coalesce(g.live -> 'cats', '[]'::jsonb) FROM public.mp_page g WHERE g.id)));
  BEGIN
    PERFORM public.mp_page_check(jsonb_build_object('card', jsonb_build_object('shape', '5/4'), 'cats', (SELECT coalesce(g.live -> 'cats', '[]'::jsonb) FROM public.mp_page g WHERE g.id)));
    RAISE EXCEPTION 'PROBE FAIL: an unknown card shape was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  RAISE NOTICE 'PROBE PASS: 8230';
END
$p$;

ROLLBACK;
