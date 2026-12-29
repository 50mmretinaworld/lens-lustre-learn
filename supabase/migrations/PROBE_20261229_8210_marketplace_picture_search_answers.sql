-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8210 marketplace picture search. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · a picture that shares no colour with any photo still gets the photos on sale, and none is called the same photo;
--   · the same photo comes first and is counted; a shared colour comes before none; an unreadable picture is refused;
--   · visitors and members may call it, as before.
-- The photos and the photographer are made inside this transaction and rolled back. Prints no member data.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _p1 uuid := gen_random_uuid(); _p2 uuid := gen_random_uuid(); _ids uuid[]; _total bigint; _live bigint; _n bigint; _e text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF NOT has_function_privilege('anon', 'public.mp_shop_by_picture(text,text[],text,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_shop_by_picture(text,text[],text,integer)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call it'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,picture}', '"all"') WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at, colours)
  SELECT v.p, _s, 'live', 'Probe picture', '{probe8210}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), v.h, now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now(), v.c
    FROM public.mp_settings t, (VALUES (_p1, '00000000000000ff', ARRAY['blue']), (_p2, 'ffffffff00000000', ARRAY['red'])) v(p, h, c) WHERE t.id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  SELECT count(*) INTO _live FROM public.mp_photos p JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
    JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned WHERE p.status = 'live';

  -- no photo has a colour called 'none-such': before 8210 this answered nothing
  SELECT count(*), coalesce(max(x.total), 0) INTO _n, _total FROM public.mp_shop_by_picture('0f0f0f0f5a5a5a5a', '{none-such}', NULL, 60) x;
  IF _n <> least(_live, 60) THEN RAISE EXCEPTION 'PROBE FAIL: % of % photos for a picture with other colours', _n, least(_live, 60); END IF;

  SELECT array_agg(x.id ORDER BY x.o), max(x.total) INTO _ids, _total
    FROM (SELECT z.id, z.total, row_number() OVER () AS o FROM public.mp_shop_by_picture('00000000000000fe', '{red}', 'landscape', 60) z) x;
  IF _ids[1] <> _p1 OR _total < 1 THEN RAISE EXCEPTION 'PROBE FAIL: the same photo is not first'; END IF;
  SELECT array_agg(x.id ORDER BY x.o) INTO _ids FROM (SELECT z.id, row_number() OVER () AS o FROM public.mp_shop_by_picture('0f0f0f0f5a5a5a5a', '{red}', 'landscape', 60) z) x WHERE x.id IN (_p1, _p2);
  IF _live <= 60 AND _ids IS DISTINCT FROM ARRAY[_p2, _p1] THEN RAISE EXCEPTION 'PROBE FAIL: a shared colour does not come first'; END IF;

  BEGIN
    PERFORM public.mp_shop_by_picture('x', '{}', NULL);
    RAISE EXCEPTION 'PROBE FAIL: an unreadable picture was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF _e NOT LIKE 'MP-SHOP-007%' THEN RAISE EXCEPTION 'PROBE FAIL: %', _e; END IF;
  END;
  RAISE NOTICE 'PROBE PASS: 8210 picture search (% photos on sale besides the two of this test)', _live - 2;
END
$p$;

ROLLBACK;
