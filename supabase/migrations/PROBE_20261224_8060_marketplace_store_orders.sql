-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8060 marketplace in-app store orders. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: server-only store functions not callable by members; product list for admins only;
--   · web checkout unchanged (no product, Razorpay);
--   · app checkout: amount must be a price step → product id; not a step → refused; a coupon that does not land on
--     a step → "website only"; a coupon that does → allowed; unknown channel refused; app and web orders separate;
--   · server: wrong store / wrong product / bad token refused; paid → store fee = Admin %, the Owner's split
--     (= mp_money_split), licence; same purchase again = same answer; a token is used once;
--   · the store of an order never changes; the store id shapes are enforced by the table.
-- Test people, photos and orders are made inside this transaction and rolled back. Prints counts only.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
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
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

CREATE FUNCTION pg_temp.mp_live(_seller uuid, _s int, _e int, _su int, _eu int) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, price_std_usd, price_ext_usd,
                                rights_confirmed_at, original_key, original_mime, original_bytes, original_sha256,
                                width, height, preview_key, preview_w, preview_h, phash, reviewed_at, ready_at)
  VALUES (_id, _seller, 'live', 'Probe app photo', '{}', _s, _e, _su, _eu, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000, encode(sha256(_id::text::bytea), 'hex'),
          4000, 3000, 'market/preview/' || _id || '.webp', 1200, 900, substr(md5(_id::text), 1, 16), now(), now());
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _m uuid; _b uuid; _a uuid; _ver text;
  _ph uuid; _ph2 uuid; _ph3 uuid; _k uuid;
  _ow uuid; _oa uuid; _oc uuid;
  _r record; _s record;
  _tok text := 'probe-token.' || repeat('Ab9_', 10);
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_store_paid missing (8060 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF has_function_privilege('authenticated', 'public.mp_store_paid(uuid, text, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_store_order(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_store_product(text, bigint)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.mp_store_paid(uuid, text, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_order_place(uuid, text, text, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_order_place(uuid, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: function grants not as planned';
  END IF;

  -- ── people + settings (rolled back) ─────────────────────
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id <> _m AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL OR _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need two ordinary members'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id NOT IN (_m, _b) AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id NOT IN (_m, _b) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;
  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_settings
     SET price_steps = '{99,199,200,250,299,999}', price_steps_usd = '{100,200,500}',
         commission_pct = 10, commission_pct_usd = 30, store_fee_pct = 15, coupon_max_pct = 50 WHERE id;
  _ph  := pg_temp.mp_live(_m, 199, 999, 200, 500);
  _ph2 := pg_temp.mp_live(_m, 123, 999, NULL, NULL);    -- ₹123 is not a step
  _ph3 := pg_temp.mp_live(_m, 250, 999, NULL, NULL);    -- ₹250 − 20% = ₹200, a step

  -- ── admin product list ──────────────────────────────────
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_store_products()', 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  IF NOT EXISTS (SELECT 1 FROM public.admin_mp_store_products() x WHERE x.product_id = 'mp_inr_199' AND x.price_minor = 19900)
     OR NOT EXISTS (SELECT 1 FROM public.admin_mp_store_products() x WHERE x.product_id = 'mp_usd_500' AND x.price_text = '$5.00')
     OR (SELECT count(*) FROM public.admin_mp_store_products()) <> 9 THEN
    RAISE EXCEPTION 'PROBE FAIL: store product list';
  END IF;
  _k := public.admin_mp_coupon_save('PROBEAPP20', 20, now() - interval '1 minute', now() + interval '7 days');

  -- ── buyer: web and app checkouts ────────────────────────
  PERFORM pg_temp.mp_as(_m);
  PERFORM public.mp_coupon_decide(_k, true);
  PERFORM pg_temp.mp_as(_b);
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr');
  _ow := _r.order_id;
  IF _r.product_id IS NOT NULL OR (SELECT o.gateway FROM public.mp_orders o WHERE o.id = _ow) <> 'razorpay' THEN
    RAISE EXCEPTION 'PROBE FAIL: web checkout changed';
  END IF;
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr', NULL, 'android');
  _oa := _r.order_id;
  IF _oa = _ow OR _r.product_id <> 'mp_inr_199' OR _r.amount_minor <> 19900
     OR (SELECT o.gateway FROM public.mp_orders o WHERE o.id = _oa) <> 'google_play' THEN
    RAISE EXCEPTION 'PROBE FAIL: android checkout (product %)', _r.product_id;
  END IF;
  IF (SELECT x.order_id FROM public.mp_order_place(_ph, 'standard', 'inr', NULL, 'android') x) <> _oa THEN
    RAISE EXCEPTION 'PROBE FAIL: the same app checkout was not reused';
  END IF;
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'extended', 'usd', NULL, 'ios');
  IF _r.product_id <> 'mp_usd_500' THEN RAISE EXCEPTION 'PROBE FAIL: ios $ product %', _r.product_id; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', NULL, ''android'')', _ph2), 'MP-APP-001');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', ''PROBEAPP20'', ''android'')', _ph), 'MP-APP-002');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', NULL, ''tv'')', _ph), 'MP-ORDER-007');
  SELECT * INTO _r FROM public.mp_order_place(_ph3, 'standard', 'inr', 'PROBEAPP20', 'android');
  _oc := _r.order_id;
  IF _r.product_id <> 'mp_inr_200' OR _r.amount_minor <> 20000 THEN
    RAISE EXCEPTION 'PROBE FAIL: coupon landing on a step (product %, amount %)', _r.product_id, _r.amount_minor;
  END IF;

  -- ── server: record a Google Play purchase ───────────────
  PERFORM pg_temp.mp_as(NULL);
  IF (SELECT x.product_id FROM public.mp_store_order(_oa, _b) x) <> 'mp_inr_199'
     OR EXISTS (SELECT 1 FROM public.mp_store_order(_oa, _m)) OR EXISTS (SELECT 1 FROM public.mp_store_order(_ow, _b)) THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_store_order';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''app_store'', ''mp_inr_199'', NULL, ''1234567890'')', _oa), 'MP-PAY-007');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_999'', ''GPA.1234-5678-9012-34567'', %L)', _oa, _tok), 'MP-PAY-022');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, ''bad token!'')', _oa), 'MP-PAY-021');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', ''ORDER-1'', %L)', _oa, _tok), 'new row for relation');
  SELECT * INTO _r FROM public.mp_store_paid(_oa, 'google_play', 'mp_inr_199', 'GPA.1234-5678-9012-34567', _tok, '{"probe":true}');
  IF _r.status <> 'paid' OR _r.licence_no IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: app order not paid'; END IF;
  SELECT * INTO _s FROM public.mp_orders WHERE id = _oa;
  IF _s.fee_minor <> 2985 OR _s.tax_minor <> 0 OR _s.paid_minor <> 19900
     OR _s.photographer_minor <> (SELECT x.photographer_paise FROM public.mp_money_split(19900, 19900, 2985, _s.commission_pct) x)
     OR _s.photographer_minor <> 19900 - 2985 - 1990 THEN
    RAISE EXCEPTION 'PROBE FAIL: app split (fee %, photographer %)', _s.fee_minor, _s.photographer_minor;
  END IF;
  IF (SELECT x.licence_no FROM public.mp_store_paid(_oa, 'google_play', 'mp_inr_199', 'GPA.1234-5678-9012-34567', _tok) x) <> _s.licence_no THEN
    RAISE EXCEPTION 'PROBE FAIL: the same purchase again did not give the same answer';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_200'', NULL, %L)', _oc, _tok), 'MP-PAY-004');
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET channel = ''web'', gateway = ''razorpay'' WHERE id = %L', _oc), 'MP-ORDER-092');
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET gateway_order_id = ''order_PROBEAPP1'' WHERE id = %L', _oc), 'new row for relation');

  RAISE NOTICE 'PROBE PASS: structure, product list (admin only, 9), web unchanged, android ₹ + ios $ products, reuse, not-a-step + coupon website-only + bad channel refused, coupon on a step, store order, wrong store / product / token / id shape refused, paid with store fee 15%% + split, replay, token once, store fixed';
END
$p$;

ROLLBACK;
