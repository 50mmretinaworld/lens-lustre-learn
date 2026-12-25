-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8030 marketplace two currencies. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: $ columns + pair/order/some-price CHECKs; only the new overloads; grants as planned;
--   · admin: $ commission 30% and a $ price list are accepted; a $ commission over 50% and a falling $ list refused;
--   · seller: ₹ only, $ only and both are accepted; no price, half a pair, a $ price off the list and
--     Extended ≤ Standard are refused; a ₹-only photo can be changed to $ only; own list shows the $ pair;
--   · table: a row with no price at all is refused even past the functions;
--   · visitor (anon role): a $-only photo is listed and opens with its $ prices; price sort puts it by its ₹ worth.
-- Test sellers and photos are made inside this transaction and rolled back. Prints counts only — no member data.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

CREATE FUNCTION pg_temp.mp_as(_u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', CASE WHEN _u IS NULL THEN '{"role":"anon"}'
                                               ELSE json_build_object('sub', _u, 'role', 'authenticated')::text END, true),
         set_config('request.jwt.claim.sub', coalesce(_u::text, ''), true);
$f$;

CREATE FUNCTION pg_temp.mp_expect(_sql text, _code text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE _e text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF _e LIKE _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 90), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 90), _code;
END
$f$;

-- start an upload as the current member; prices may be NULL
CREATE FUNCTION pg_temp.mp_start(_title text, _s int, _e int, _su int, _eu int) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid;
BEGIN
  SELECT photo_id INTO _id FROM public.mp_photo_start(_title, NULL, ARRAY['probe'], _s, _e, false, false, true,
                                                      'image/jpeg', 5000000, _su, _eu);
  RETURN _id;
END
$f$;

CREATE FUNCTION pg_temp.mp_go_live(_id uuid) RETURNS void LANGUAGE sql AS $f$
  UPDATE public.mp_photos
     SET status = 'live', original_sha256 = encode(sha256(_id::text::bytea), 'hex'), width = 4000, height = 3000,
         preview_key = 'market/preview/' || _id || '.webp', preview_w = 1200, preview_h = 900,
         phash = substr(md5(_id::text), 1, 16), reviewed_at = now(), ready_at = now(), uploaded_at = now()
   WHERE id = _id;
$f$;

DO $p$
DECLARE
  _m uuid; _a uuid; _ver text; _rate numeric;
  _p1 uuid; _p2 uuid; _p3 uuid; _p4 uuid;
  _n bigint; _first uuid; _r record; _set jsonb;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_photos' AND column_name = 'price_std_usd') THEN
    RAISE EXCEPTION 'PROBE FAIL: $ prices missing (8030 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.mp_photos'::regclass
         AND conname IN ('mp_photos_inr_pair', 'mp_photos_usd_pair', 'mp_photos_usd_order', 'mp_photos_some_price')) <> 4 THEN
    RAISE EXCEPTION 'PROBE FAIL: a price CHECK is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mp_settings'
                    AND column_name = 'commission_pct_usd')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mp_settings'
                    AND column_name = 'price_steps_usd') THEN
    RAISE EXCEPTION 'PROBE FAIL: $ settings missing';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
         AND proname IN ('mp_photo_start', 'mp_photo_update', 'mp_check_details', 'mp_my_photos', 'admin_mp_photos',
                         'mp_shop_photos', 'mp_shop_photo')) <> 7 THEN
    RAISE EXCEPTION 'PROBE FAIL: an old overload is still present';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_check_details(text, text, text[], integer, integer, integer, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint, integer, integer)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_photos(text, text, uuid, text, integer, integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.mp_photos', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: grants not as planned';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_shop\_%'
                AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proargnames, '{}')) a
                             WHERE a IN ('original_key', 'original_sha256', 'phash', 'legal_name', 'pan_last4', 'original_etag'))) THEN
    RAISE EXCEPTION 'PROBE FAIL: a shop function returns a private column';
  END IF;

  -- ── people (rolled back) ────────────────────────────────
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  IF _m IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need an ordinary member'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id <> _m AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id <> _m AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;
  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  IF NOT FOUND THEN RAISE EXCEPTION 'PROBE FAIL: no marketplace switch row'; END IF;

  -- ── admin: $ settings ───────────────────────────────────
  PERFORM pg_temp.mp_as(_a);
  _set := public.admin_mp_settings_update('{"commission_pct_usd": 30, "price_steps_usd": [100, 200, 500, 60000]}'::jsonb);
  IF (_set ->> 'commission_pct_usd')::numeric <> 30 OR _set -> 'price_steps_usd' <> '[100, 200, 500, 60000]'::jsonb THEN
    RAISE EXCEPTION 'PROBE FAIL: $ settings not saved';
  END IF;
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"commission_pct_usd": 60}')$q$, 'MP-SET-013');
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"price_steps_usd": [500, 200]}')$q$, 'MP-SET-012');
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"price_steps_usd": [10]}')$q$, 'MP-SET-012');
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"price_usd": 1}')$q$, 'MP-SET-002');
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect($q$SELECT public.admin_mp_settings_update('{"commission_pct_usd": 5}')$q$, 'MP-ADMIN-001');

  -- ── seller: which prices are accepted ───────────────────
  _p1 := pg_temp.mp_start('Probe rupees only', 199, 999, NULL, NULL);
  _p2 := pg_temp.mp_start('Probe dollars only', NULL, NULL, 100, 60000);
  _p3 := pg_temp.mp_start('Probe both', 499, 999, 200, 500);
  _p4 := pg_temp.mp_start('Probe to dollars', 299, 999, NULL, NULL);
  IF _p1 IS NULL OR _p2 IS NULL OR _p3 IS NULL OR _p4 IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: a valid start returned no id'; END IF;
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe none', NULL, NULL, NULL, NULL)$q$, 'MP-PHOTO-017');
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe half inr', 199, NULL, NULL, NULL)$q$, 'MP-PHOTO-015');
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe half usd', NULL, NULL, 100, NULL)$q$, 'MP-PHOTO-016');
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe off list', NULL, NULL, 150, 500)$q$, 'MP-PHOTO-018');
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe order', NULL, NULL, 500, 200)$q$, 'MP-PHOTO-014');
  PERFORM pg_temp.mp_expect($q$SELECT pg_temp.mp_start('Probe inr off', 123, 999, NULL, NULL)$q$, 'MP-PHOTO-013');

  SELECT * INTO _r FROM public.mp_my_photos() x WHERE x.id = _p2;
  IF _r.price_std IS NOT NULL OR _r.price_std_usd <> 100 OR _r.price_ext_usd <> 60000 THEN
    RAISE EXCEPTION 'PROBE FAIL: own list does not show the $ prices';
  END IF;

  -- edit: ₹ only → $ only (edit is allowed in review)
  UPDATE public.mp_photos SET status = 'review' WHERE id = _p4;
  PERFORM public.mp_photo_update(_p4, 'Probe to dollars', NULL, ARRAY['probe'], NULL, NULL, false, false, 200, 500);
  IF NOT EXISTS (SELECT 1 FROM public.mp_photos WHERE id = _p4 AND price_std IS NULL AND price_ext IS NULL
                    AND price_std_usd = 200 AND price_ext_usd = 500) THEN
    RAISE EXCEPTION 'PROBE FAIL: edit to $ only not saved';
  END IF;
  PERFORM pg_temp.mp_expect(format($q$SELECT public.mp_photo_update(%L, 'x title', NULL, NULL, NULL, NULL, false, false, NULL, NULL)$q$, _p4),
                            'MP-PHOTO-017');

  -- ── table CHECKs hold past the functions ────────────────
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_photos SET price_std = NULL, price_ext = NULL WHERE id = %L', _p1),
                            'new row for relation "mp_photos" violates check constraint');
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_photos SET price_ext_usd = NULL WHERE id = %L', _p2),
                            'new row for relation "mp_photos" violates check constraint');

  -- ── visitor: $-only photo in the shop ───────────────────
  PERFORM pg_temp.mp_go_live(_p1);
  PERFORM pg_temp.mp_go_live(_p2);
  PERFORM pg_temp.mp_go_live(_p3);
  BEGIN
    SELECT nullif((ss.value ->> 'rate')::numeric, 0) INTO _rate FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _rate := NULL;
  END;
  _rate := coalesce(_rate, 85);
  IF _rate >= 199 THEN RAISE EXCEPTION 'PROBE FAIL: unexpected Wallet rate % (sort check assumes $1 < ₹199)', _rate; END IF;

  PERFORM pg_temp.mp_as(NULL);
  EXECUTE 'SET LOCAL ROLE anon';
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_seller => _m);
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: shop lists % of the 3 live photos', _n; END IF;
  SELECT x.id INTO _first FROM public.mp_shop_photos(_seller => _m, _sort => 'price_low') x LIMIT 1;
  IF _first <> _p2 THEN RAISE EXCEPTION 'PROBE FAIL: price_low — the $1 photo should come first'; END IF;
  SELECT x.id INTO _first FROM public.mp_shop_photos(_seller => _m, _sort => 'price_high') x LIMIT 1;
  IF _first <> _p3 THEN RAISE EXCEPTION 'PROBE FAIL: price_high — the ₹499 photo should come first'; END IF;
  SELECT * INTO _r FROM public.mp_shop_photo(_p2);
  IF _r.id IS DISTINCT FROM _p2 OR _r.price_std IS NOT NULL OR _r.price_std_usd <> 100 OR _r.price_ext_usd <> 60000 THEN
    RAISE EXCEPTION 'PROBE FAIL: one-photo read of a $-only photo';
  END IF;
  SELECT * INTO _r FROM public.mp_shop_photos(_seller => _m) x WHERE x.id = _p3;
  IF _r.price_std <> 499 OR _r.price_std_usd <> 200 THEN RAISE EXCEPTION 'PROBE FAIL: list does not carry both prices'; END IF;
  EXECUTE 'RESET ROLE';

  RAISE NOTICE 'PROBE PASS: structure, $ settings + refusals, seller ₹/$/both + 6 refusals, edit to $, table CHECKs, shop $ list/sort/photo';
END
$p$;

ROLLBACK;
