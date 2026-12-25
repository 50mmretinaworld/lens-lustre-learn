-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261225_8080 marketplace hardening. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: the four payment-server functions service-role only; licence helper internal; preview sweep not
--     anon; admin_mp_photo_decide has only the 4-argument form; mp_download_claim ends with original_etag;
--     mp_coupon_pick / mp_coupon_quote not read-only;
--   · 1  upload done refuses a missing / bad ETag, takes a quoted multipart one clean; failure path unchanged;
--        download returns the ETag, refuses a photo with none (MP-DL-008);
--   · 2  precheck ok → seller suspended / photo not live / coupon ended / coupon declined / coupon used up /
--        already owned each refused (no raise) and mp_order_paid / mp_store_paid refuse (MP-PAY-040); the same
--        payment twice still answers first; void closes an order for good (twice = same), never a paid one; an
--        expired order that was NOT voided is still paid late;
--   · 3  by_gateway finds the order (payment id, order id, both; disagreeing → NULL); reverse: released → Wallet back,
--        twice = no second debit; held → refunded; never paid → 'not_paid'; Wallet short → refunded anyway +
--        'reverse_wallet_short' with the amount owed; refunded licence no longer downloads;
--   · 4  release: suspended seller → nothing released; then open report / open theft flag / admin takedown stay held,
--        clean shares (also of a photo the seller withdrew) released;
--   · 5  admin takedown → download refused (MP-DL-010); seller's own withdrawal → download still works;
--   · 6  another buyer's unpaid checkout holds the last coupon use (place + quote refused); own checkout reused;
--   · 7  price-only edit of a live photo stays live; changed title → review, review fields cleared, audited;
--   · 8  new licence numbers '50MM-YYYY-NNNNNN-XXXX'; licence check works for new and old form; check constraint
--        refuses a bad suffix; reports accept the new form, refuse a short suffix;
--   · 9  approve refused for a copy (dup_of) and for an open theft flag; override approves + audits; named args work;
--   · 10 a report from an account that is not live is refused;
--   · 11 preview sweep converter-only; lists admin takedowns + old rejections only; done clears exactly those;
--        a swept rejected photo resubmitted → 'queued', an unswept one → 'review';
--   · 12 MP-APP-001 / MP-APP-002 never mention the website.
-- Test people, photos, coupons, orders, reports and flags are made inside this transaction and rolled back.
-- Prints counts only.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '120s';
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

-- the refusal text of a statement (NULL when it was accepted)
CREATE FUNCTION pg_temp.mp_msg(_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE _e text;
BEGIN
  EXECUTE _sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
  RETURN _e;
END
$f$;

CREATE FUNCTION pg_temp.mp_photo(_seller uuid, _status text, _s int, _e int, _su int, _eu int, _with_etag boolean)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, price_std_usd, price_ext_usd,
                                rights_confirmed_at, original_key, original_mime, original_bytes, original_etag,
                                original_sha256, width, height, preview_key, preview_w, preview_h, phash,
                                uploaded_at, ready_at, reviewed_at)
  VALUES (_id, _seller, _status, 'Probe 8080 photo', '{}', _s, _e, _su, _eu, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000,
          CASE WHEN _with_etag THEN md5(_id::text) END, encode(sha256(_id::text::bytea), 'hex'),
          4000, 3000, 'market/preview/' || _id || '.webp', 1200, 900, substr(md5(_id::text), 1, 16),
          now(), now(), CASE WHEN _status IN ('live', 'rejected') THEN now() END);
  RETURN _id;
END
$f$;

CREATE FUNCTION pg_temp.mp_uploading(_seller uuid) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, title, price_std, price_ext, rights_confirmed_at, original_key,
                                original_mime, original_bytes)
  VALUES (_id, _seller, 'Probe 8080 upload', 199, 999, now(), 'market/orig/' || _seller || '/' || _id || '.jpg',
          'image/jpeg', 5000000);
  RETURN _id;
END
$f$;

CREATE FUNCTION pg_temp.place(_photo uuid, _lic text, _cur text, _coupon text DEFAULT NULL, _channel text DEFAULT 'web')
RETURNS uuid LANGUAGE sql AS $f$
  SELECT order_id FROM public.mp_order_place(_photo, _lic, _cur, _coupon, _channel);
$f$;

-- server side of a Razorpay sale: attach 'order_P8080<tag>', pay 'pay_P8080<tag>' for exactly the amount due
CREATE FUNCTION pg_temp.pay(_order uuid, _tag text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE _due bigint; _lic text;
BEGIN
  SELECT due_minor INTO _due FROM public.mp_orders WHERE id = _order;
  PERFORM public.mp_order_attach(_order, 'order_P8080' || _tag);
  SELECT x.licence_no INTO _lic FROM public.mp_order_paid(_order, 'order_P8080' || _tag, 'pay_P8080' || _tag, _due, 15, 0) x;
  RETURN _lic;
END
$f$;

DO $p$
DECLARE
  _m uuid; _b uuid; _c uuid; _a uuid; _k uuid; _ver text;
  _s1 int; _s2 int; _u1 int; _u2 int; _np int;
  _ph uuid; _pk uuid; _pnp uuid; _pe uuid; _pd uuid; _pf uuid; _pold uuid;
  _pc uuid; _prp uuid; _pfl uuid; _prm uuid; _pself uuid; _pne uuid; _prj_old uuid; _prj_new uuid; _pu1 uuid; _pu2 uuid;
  _o1 uuid; _o1u uuid; _ol uuid; _oa uuid; _ocp uuid; _ocp2 uuid; _ouq1 uuid; _ouq2 uuid; _res text;
  _oc1 uuid; _oc2 uuid; _orp uuid; _ofl uuid; _orm uuid; _osf uuid; _one uuid;
  _k1 uuid; _k2 uuid; _k3 uuid;
  _r record; _s record; _lic1 text; _lic text; _e text; _et text; _tok text; _prod text;
  _bal0 numeric; _bal1 numeric; _ids uuid[]; _sig text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.mp_order_precheck(uuid)') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_order_precheck missing (8080 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  FOREACH _sig IN ARRAY ARRAY['public.mp_order_precheck(uuid)', 'public.mp_order_void(uuid, text, text)',
                              'public.mp_order_reverse(uuid, text, text)', 'public.mp_order_by_gateway(text, text)'] LOOP
    IF has_function_privilege('anon', _sig, 'EXECUTE') OR has_function_privilege('authenticated', _sig, 'EXECUTE')
       OR NOT has_function_privilege('service_role', _sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: % is not service-role only', _sig;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.mp_licence_next()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_preview_sweep_list(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_preview_sweep_done(uuid[])', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_preview_sweep_list(integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE')
     OR to_regprocedure('public.admin_mp_photo_decide(uuid, text, text)') IS NOT NULL
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_photo_decide(uuid, text, text, boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: function grants / signatures not as planned';
  END IF;
  IF (SELECT p.proargnames[array_upper(p.proargnames, 1)] FROM pg_proc p
       WHERE p.oid = 'public.mp_download_claim(uuid, text, text)'::regprocedure) IS DISTINCT FROM 'original_etag'
     OR (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_coupon_pick(text, uuid, numeric)'::regprocedure) <> 'v'
     OR (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_coupon_quote(uuid, text, text, text)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'PROBE FAIL: download columns / coupon volatility not as planned';
  END IF;

  -- ── people (stand-ins rolled back): seller, two buyers, admin, converter; no negative Wallet ──
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id = p.id AND w.balance < 0)
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id <> _m AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id AND s.status = 'approved')
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  SELECT p.id INTO _c FROM public.profiles p
   WHERE p.id NOT IN (_m, _b) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id AND s.status = 'approved')
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL OR _b IS NULL OR _c IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need three ordinary members'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id NOT IN (_m, _b, _c) AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id NOT IN (_m, _b, _c) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;
  SELECT v.user_id INTO _k FROM public.video_converter_accounts v WHERE v.user_id NOT IN (_m, _b, _c, _a) LIMIT 1;
  IF _k IS NULL THEN
    SELECT p.id INTO _k FROM public.profiles p
     WHERE p.id NOT IN (_m, _b, _c, _a) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.video_converter_accounts (user_id, note) VALUES (_k, 'probe stand-in');
    RAISE NOTICE 'PROBE: stand-in converter (rolled back)';
  END IF;

  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_settings SET commission_pct = 10, commission_pct_usd = 10, store_fee_pct = 15, coupon_max_pct = 50,
                                hold_days = 7 WHERE id;
  SELECT s.price_steps[1], s.price_steps[2], s.price_steps_usd[1], s.price_steps_usd[2] INTO _s1, _s2, _u1, _u2
    FROM public.mp_settings s WHERE s.id;
  IF _s2 IS NULL OR _u2 IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need two ₹ and two $ price steps'; END IF;

  -- ── 1a · upload done needs a real ETag ──────────────────
  _pu1 := pg_temp.mp_uploading(_m);
  _pu2 := pg_temp.mp_uploading(_m);
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, NULL, true)', _pu1), 'MP-PHOTO-032');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, '' '', true)', _pu1), 'MP-PHOTO-032');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, ''not-an-etag'', true)', _pu1), 'MP-PHOTO-032');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, %L, true)', _pu1, md5('x') || '-123456'), 'MP-PHOTO-032');
  _et := md5('probe8080') || '-3';
  -- two statements: a sub-select in the same statement would read the row as it was BEFORE the call
  IF public.mp_photo_uploaded(_pu1, '"' || _et || '"', true) <> 'queued' THEN
    RAISE EXCEPTION 'PROBE FAIL: a quoted multipart ETag was not accepted';
  END IF;
  IF (SELECT original_etag FROM public.mp_photos WHERE id = _pu1) IS DISTINCT FROM _et THEN
    RAISE EXCEPTION 'PROBE FAIL: a quoted multipart ETag was not accepted / not stored clean';
  END IF;
  IF public.mp_photo_uploaded(_pu2, NULL, false, 'missing') <> 'failed' THEN
    RAISE EXCEPTION 'PROBE FAIL: the failure path of upload-done changed';
  END IF;

  -- ── 2 + 8 · fresh checks at payment, void, licence form ─
  _ph := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  PERFORM pg_temp.mp_as(_b);
  _o1  := pg_temp.place(_ph, 'standard', 'inr');
  _o1u := pg_temp.place(_ph, 'standard', 'usd');
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_order_precheck(_o1) <> 'ok' OR public.mp_order_precheck(gen_random_uuid()) <> 'not_found' THEN
    RAISE EXCEPTION 'PROBE FAIL: precheck of a good / unknown order';
  END IF;
  UPDATE public.mp_sellers SET status = 'suspended' WHERE user_id = _m;
  IF public.mp_order_precheck(_o1) <> 'seller_not_approved' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed a suspended seller'; END IF;
  PERFORM public.mp_order_attach(_o1, 'order_P8080B1');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_P8080B1'', ''pay_P8080B1'', %s, 15, 0)', _o1, _s1 * 100), 'MP-PAY-040');
  UPDATE public.mp_sellers SET status = 'approved' WHERE user_id = _m;
  UPDATE public.mp_photos SET status = 'review' WHERE id = _ph;
  IF public.mp_order_precheck(_o1) <> 'photo_not_live' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed a photo off sale'; END IF;
  UPDATE public.mp_photos SET status = 'live' WHERE id = _ph;
  _lic1 := pg_temp.pay(_o1, 'B1');
  IF _lic1 !~ '^50MM-[0-9]{4}-[0-9]{6,}-[A-HJ-NP-Z2-9]{4}$' THEN RAISE EXCEPTION 'PROBE FAIL: licence % is not in the new form', _lic1; END IF;
  IF public.mp_order_precheck(_o1) <> 'not_payable' THEN RAISE EXCEPTION 'PROBE FAIL: precheck of a paid order'; END IF;
  UPDATE public.mp_sellers SET status = 'suspended' WHERE user_id = _m;
  SELECT * INTO _r FROM public.mp_order_paid(_o1, 'order_P8080B1', 'pay_P8080B1', _s1 * 100, 15, 0);
  IF _r.status <> 'paid' OR _r.licence_no <> _lic1 THEN RAISE EXCEPTION 'PROBE FAIL: the same payment again did not answer first'; END IF;
  UPDATE public.mp_sellers SET status = 'approved' WHERE user_id = _m;
  IF public.mp_order_precheck(_o1u) <> 'already_owned' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed an owned licence'; END IF;
  PERFORM public.mp_order_attach(_o1u, 'order_P8080B2');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_P8080B2'', ''pay_P8080B2'', 500, 15, 0)', _o1u), 'MP-PAY-040');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_order_void(%L, ''pay_P8080B2'', '' '')', _o1u), 'MP-PAY-042');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_order_void(%L, ''pay_P8080B1'', ''probe'')', _o1), 'MP-PAY-041');
  _res := public.mp_order_void(_o1u, 'pay_P8080B2', 'already_owned');   -- own statement: later reads see its change
  IF _res <> 'voided'
     OR (SELECT status FROM public.mp_orders WHERE id = _o1u) <> 'expired'
     OR (SELECT gateway_detail -> 'mp_void' ->> 'reason' FROM public.mp_orders WHERE id = _o1u) IS DISTINCT FROM 'already_owned'
     OR (SELECT gateway_detail -> 'mp_void' ->> 'payment_ref' FROM public.mp_orders WHERE id = _o1u) IS DISTINCT FROM 'pay_P8080B2' THEN
    RAISE EXCEPTION 'PROBE FAIL: void did not close the order';
  END IF;
  IF public.mp_order_void(_o1u, 'pay_P8080B2', 'already_owned') <> 'already_voided'
     OR public.mp_order_precheck(_o1u) <> 'voided' THEN
    RAISE EXCEPTION 'PROBE FAIL: void twice / precheck of a voided order';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_P8080B2'', ''pay_P8080B2'', 500, 15, 0)', _o1u), 'MP-PAY-040');
  -- an expired order that was not voided is still paid late
  PERFORM pg_temp.mp_as(_b);
  _ol := pg_temp.place(_ph, 'extended', 'inr');
  PERFORM pg_temp.mp_as(NULL);
  PERFORM public.mp_order_attach(_ol, 'order_P8080B3');
  UPDATE public.mp_orders SET status = 'expired' WHERE id = _ol;
  IF (SELECT x.status FROM public.mp_order_paid(_ol, 'order_P8080B3', 'pay_P8080B3', _s2 * 100, 15, 0) x) <> 'paid' THEN
    RAISE EXCEPTION 'PROBE FAIL: a late payment of an expired (not voided) order was refused';
  END IF;
  -- licence check: new form and old form
  SELECT * INTO _r FROM public.mp_licence_check(lower(_lic1), _ph);
  IF _r.licence_no IS DISTINCT FROM _lic1 OR NOT _r.valid THEN RAISE EXCEPTION 'PROBE FAIL: licence check of a new-form licence'; END IF;
  _pold := pg_temp.mp_photo(_m, 'live', _s1, _s2, NULL, NULL, true);
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, status,
                                gateway_order_id, gateway_payment_id, paid_minor, fee_minor, tax_minor, commission_minor,
                                photographer_minor, licence_no, paid_at, hold_until)
  VALUES (_c, _m, _pold, 'Probe old licence', 'standard', 'inr', 19900, 10, 'paid', 'order_P8080OLD', 'pay_P8080OLD',
          19900, 470, 0, 1990, 17440, '50MM-2000-808001', now(), now() + interval '7 days');
  IF NOT coalesce((SELECT x.valid FROM public.mp_licence_check('50MM-2000-808001', _pold) x), false) THEN
    RAISE EXCEPTION 'PROBE FAIL: licence check of an old-form licence';
  END IF;
  PERFORM pg_temp.mp_expect(format(
    'INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, licence_no) '
    'VALUES (%L, %L, %L, ''x'', ''standard'', ''inr'', 100, 10, ''50MM-2026-000001-ABCI'')', _c, _m, _pold),
    'new row for relation "mp_orders" violates check constraint "mp_orders_licence_no_check"');
  PERFORM pg_temp.mp_as(_c);
  IF public.mp_report_submit('licence_misuse', NULL, lower(_lic1), NULL, 'Probe 8080: a new-form licence number is accepted.', NULL) IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: report with a new-form licence';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''licence_misuse'', NULL, %L, NULL, %L, NULL)',
                                   left(_lic1, length(_lic1) - 1), repeat('x', 30)), 'MP-REPORT-005');
  -- store purchase: fresh checks after "same answer twice"
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr', NULL, 'android');
  _oa := _r.order_id;
  _prod := _r.product_id;
  IF _prod IS DISTINCT FROM 'mp_inr_' || _s1 THEN RAISE EXCEPTION 'PROBE FAIL: app product %', _prod; END IF;
  _tok := 'probe8080token' || repeat('x', 20);
  PERFORM pg_temp.mp_as(NULL);
  UPDATE public.mp_sellers SET status = 'suspended' WHERE user_id = _m;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', %L, ''GPA.8080-0000-0000-00001'', %L)',
                                   _oa, _prod, _tok), 'MP-PAY-040');
  UPDATE public.mp_sellers SET status = 'approved' WHERE user_id = _m;
  SELECT * INTO _r FROM public.mp_store_paid(_oa, 'google_play', _prod, 'GPA.8080-0000-0000-00001', _tok);
  IF _r.status <> 'paid' OR _r.licence_no !~ '^50MM-[0-9]{4}-[0-9]{6,}-[A-HJ-NP-Z2-9]{4}$' THEN
    RAISE EXCEPTION 'PROBE FAIL: store purchase not paid / licence not in the new form';
  END IF;
  _lic := _r.licence_no;
  UPDATE public.mp_sellers SET status = 'suspended' WHERE user_id = _m;
  SELECT * INTO _r FROM public.mp_store_paid(_oa, 'google_play', _prod, 'GPA.8080-0000-0000-00001', _tok);
  IF _r.licence_no IS DISTINCT FROM _lic THEN RAISE EXCEPTION 'PROBE FAIL: the same store purchase again did not answer first'; END IF;
  UPDATE public.mp_sellers SET status = 'approved' WHERE user_id = _m;

  -- ── 12 + 6 + 2 · app wording, coupon race, coupon at payment ──
  _pk := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _np := 12345;
  WHILE EXISTS (SELECT 1 FROM public.mp_settings s WHERE s.id AND _np = ANY (s.price_steps)) LOOP _np := _np + 1; END LOOP;
  _pnp := pg_temp.mp_photo(_m, 'live', _np, 99999, NULL, NULL, true);
  PERFORM pg_temp.mp_as(_b);
  _e := pg_temp.mp_msg(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', NULL, ''ios'')', _pnp));
  IF _e IS NULL OR _e NOT LIKE 'MP-APP-001%' OR _e ILIKE '%website%' OR _e ILIKE '%web site%' THEN
    RAISE EXCEPTION 'PROBE FAIL: app refusal "%"', _e;
  END IF;
  PERFORM pg_temp.mp_as(_a);
  _k1 := public.admin_mp_coupon_save('P8080ONE', 10, now() - interval '1 minute', now() + interval '7 days', 1, 'probe 8080');
  _k2 := public.admin_mp_coupon_save('P8080TWO', 10, now() - interval '1 minute', now() + interval '7 days', NULL, 'probe 8080');
  _k3 := public.admin_mp_coupon_save('P8080THR', 10, now() - interval '1 minute', now() + interval '7 days', 1, 'probe 8080');
  PERFORM pg_temp.mp_as(_m);
  PERFORM public.mp_coupon_decide(_k1, true);
  PERFORM public.mp_coupon_decide(_k2, true);
  PERFORM public.mp_coupon_decide(_k3, true);
  PERFORM pg_temp.mp_as(_c);
  _ocp := pg_temp.place(_pk, 'standard', 'inr', 'P8080ONE');
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''standard'', ''inr'', ''P8080ONE'')', _pk), 'MP-COUPON-005');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_coupon_quote(%L, ''standard'', ''inr'', ''P8080ONE'')', _pk), 'MP-COUPON-005');
  PERFORM pg_temp.mp_as(_c);
  IF pg_temp.place(_pk, 'standard', 'inr', 'P8080ONE') <> _ocp THEN RAISE EXCEPTION 'PROBE FAIL: own open coupon checkout not reused'; END IF;
  _e := pg_temp.mp_msg(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'', ''P8080ONE'', ''android'')', _pk));
  IF _e IS NULL OR _e NOT LIKE 'MP-APP-002%' OR _e ILIKE '%website%' OR _e ILIKE '%web site%' THEN
    RAISE EXCEPTION 'PROBE FAIL: app coupon refusal "%"', _e;
  END IF;
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_order_precheck(_ocp) <> 'ok' THEN RAISE EXCEPTION 'PROBE FAIL: precheck of a good coupon order'; END IF;
  PERFORM pg_temp.mp_as(_a);
  PERFORM public.admin_mp_coupon_end(_k1);
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_order_precheck(_ocp) <> 'coupon_ended' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed an ended coupon'; END IF;
  PERFORM public.mp_order_attach(_ocp, 'order_P8080C1');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_P8080C1'', ''pay_P8080C1'', %s, 15, 0)',
                                   _ocp, (SELECT due_minor FROM public.mp_orders WHERE id = _ocp)), 'MP-PAY-040');
  IF public.mp_order_void(_ocp, 'pay_P8080C1', 'coupon_ended') <> 'voided' THEN RAISE EXCEPTION 'PROBE FAIL: void of a coupon order'; END IF;
  PERFORM pg_temp.mp_as(_b);
  _ocp2 := pg_temp.place(_pk, 'extended', 'inr', 'P8080TWO');
  PERFORM pg_temp.mp_as(_m);
  PERFORM public.mp_coupon_decide(_k2, false);
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_order_precheck(_ocp2) <> 'coupon_not_accepted' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed a declined coupon'; END IF;
  PERFORM pg_temp.mp_as(_b);
  _ouq1 := pg_temp.place(_pk, 'standard', 'usd', 'P8080THR');            -- both B's own: both may be opened
  _ouq2 := pg_temp.place(_pk, 'extended', 'usd', 'P8080THR');
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.pay(_ouq1, 'C3');
  IF public.mp_order_precheck(_ouq2) <> 'coupon_used_up' THEN RAISE EXCEPTION 'PROBE FAIL: precheck missed a used-up coupon'; END IF;

  -- ── 7 · live edits ──────────────────────────────────────
  _pe := pg_temp.mp_photo(_m, 'live', _s1, _s2, NULL, NULL, true);
  UPDATE public.mp_photos SET reviewed_by = _a, review_note = 'probe ok' WHERE id = _pe;
  PERFORM pg_temp.mp_as(_m);
  _res := public.mp_photo_update(_pe, 'Probe 8080 photo', NULL, '{}', _s1, _s2, false, false, _u1, _u2);
  IF _res <> 'live'
     OR (SELECT reviewed_at FROM public.mp_photos WHERE id = _pe) IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: a price-only edit did not stay live';
  END IF;
  IF public.mp_photo_update(_pe, 'Probe 8080 photo renamed', NULL, '{}', _s1, _s2, false, false, _u1, _u2) <> 'review' THEN
    RAISE EXCEPTION 'PROBE FAIL: a changed title kept the photo live';
  END IF;
  SELECT * INTO _s FROM public.mp_photos WHERE id = _pe;
  IF _s.status <> 'review' OR _s.reviewed_at IS NOT NULL OR _s.reviewed_by IS NOT NULL OR _s.review_note IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM public.mp_audit WHERE action = 'photo_back_to_review' AND detail ->> 'photo' = _pe::text) THEN
    RAISE EXCEPTION 'PROBE FAIL: back to review not clean / not audited';
  END IF;

  -- ── 9 · approving a copy / a flagged photo ──────────────
  _pd := pg_temp.mp_photo(_m, 'review', _s1, _s2, NULL, NULL, true);
  UPDATE public.mp_photos SET dup_of = _ph WHERE id = _pd;
  _pf := pg_temp.mp_photo(_m, 'review', _s1, _s2, NULL, NULL, true);
  INSERT INTO public.mp_theft_flags (photo_id, kind, item_id, idx, uploader, distance) VALUES (_pf, 'post', gen_random_uuid(), 0, _b, 3);
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_decide(%L, ''approve'')', _pd), 'MP-ADMIN-013');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_decide(_id => %L, _decision => ''approve'', _note => NULL)', _pf), 'MP-ADMIN-013');
  _res := public.admin_mp_photo_decide(_id => _pd, _decision => 'approve', _note => 'probe: same file, checked', _override => true);
  IF _res <> 'live'
     OR NOT EXISTS (SELECT 1 FROM public.mp_audit WHERE action = 'photo_approve_override' AND detail ->> 'photo' = _pd::text) THEN
    RAISE EXCEPTION 'PROBE FAIL: override approval / its audit';
  END IF;
  IF public.admin_mp_photo_decide(_id => _pf, _decision => 'reject', _note => 'probe 8080 reject') <> 'rejected' THEN
    RAISE EXCEPTION 'PROBE FAIL: named-argument reject';
  END IF;

  -- ── 4 + 5 + 1b + 3 · release, takedown, downloads, gateway reversal ──
  PERFORM pg_temp.mp_as(NULL);
  UPDATE public.mp_settings SET hold_days = 0 WHERE id;
  _pc    := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _prp   := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _pfl   := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _prm   := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _pself := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, true);
  _pne   := pg_temp.mp_photo(_m, 'live', _s1, _s2, 500, 1000, false);   -- no ETag recorded
  PERFORM pg_temp.mp_as(_c);
  _oc1 := pg_temp.place(_pc, 'standard', 'usd');
  _oc2 := pg_temp.place(_pc, 'extended', 'usd');
  _orp := pg_temp.place(_prp, 'standard', 'usd');
  _ofl := pg_temp.place(_pfl, 'standard', 'usd');
  _orm := pg_temp.place(_prm, 'standard', 'usd');
  _osf := pg_temp.place(_pself, 'standard', 'usd');
  _one := pg_temp.place(_pne, 'standard', 'usd');
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.pay(_oc1, 'F1');
  PERFORM pg_temp.pay(_oc2, 'F2');
  PERFORM pg_temp.pay(_orp, 'F3');
  PERFORM pg_temp.pay(_ofl, 'F4');
  PERFORM pg_temp.pay(_orm, 'F5');
  PERFORM pg_temp.pay(_osf, 'F6');
  PERFORM pg_temp.pay(_one, 'F7');
  INSERT INTO public.mp_reports (reporter, kind, photo_id, details) VALUES (_b, 'other', _prp, 'Probe 8080: an open report holds the share.');
  INSERT INTO public.mp_theft_flags (photo_id, kind, item_id, idx, uploader, distance) VALUES (_pfl, 'post', gen_random_uuid(), 0, _b, 2);
  PERFORM pg_temp.mp_as(_a);
  _res := public.admin_mp_photo_decide(_prm, 'remove', 'probe 8080 takedown');
  IF _res <> 'removed'
     OR NOT (SELECT removed_by_admin FROM public.mp_photos WHERE id = _prm) THEN
    RAISE EXCEPTION 'PROBE FAIL: admin takedown not marked';
  END IF;
  PERFORM pg_temp.mp_as(_m);
  _res := public.mp_photo_remove(_pself);
  IF _res <> 'removed' OR (SELECT removed_by_admin FROM public.mp_photos WHERE id = _pself) THEN
    RAISE EXCEPTION 'PROBE FAIL: a seller withdrawal was marked as an admin takedown';
  END IF;
  PERFORM pg_temp.mp_as(NULL);                                            -- the background task has no member
  UPDATE public.mp_sellers SET status = 'suspended' WHERE user_id = _m;
  PERFORM public.mp_release_run('{}'::jsonb);
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE id IN (_oc1, _oc2, _orp, _ofl, _orm, _osf, _one) AND status <> 'paid') THEN
    RAISE EXCEPTION 'PROBE FAIL: a suspended seller was paid';
  END IF;
  UPDATE public.mp_sellers SET status = 'approved' WHERE user_id = _m;
  PERFORM public.mp_release_run('{}'::jsonb);
  IF (SELECT count(*) FROM public.mp_orders WHERE id IN (_oc1, _oc2, _osf, _one) AND status = 'released' AND wallet_usd > 0) <> 4 THEN
    RAISE EXCEPTION 'PROBE FAIL: clean shares (one of a self-withdrawn photo) were not released';
  END IF;
  IF (SELECT count(*) FROM public.mp_orders WHERE id IN (_orp, _ofl, _orm) AND status = 'paid') <> 3 THEN
    RAISE EXCEPTION 'PROBE FAIL: a share under report / theft flag / takedown was released';
  END IF;
  PERFORM pg_temp.mp_as(_c);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _orm), 'MP-DL-010');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _one), 'MP-DL-008');
  SELECT * INTO _r FROM public.mp_download_claim(_osf, 'abcdef0123456789', 'probe 8080');
  IF _r.downloads <> 1 OR _r.original_etag IS NULL
     OR _r.original_etag IS DISTINCT FROM (SELECT original_etag FROM public.mp_photos WHERE id = _pself) THEN
    RAISE EXCEPTION 'PROBE FAIL: download of a self-withdrawn photo / its ETag';
  END IF;
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_order_by_gateway('pay_P8080F1', NULL) IS DISTINCT FROM _oc1
     OR public.mp_order_by_gateway(NULL, 'order_P8080F1') IS DISTINCT FROM _oc1
     OR public.mp_order_by_gateway('pay_P8080F1', 'order_P8080F1') IS DISTINCT FROM _oc1
     OR public.mp_order_by_gateway('pay_P8080F1', 'order_P8080F2') IS NOT NULL
     OR public.mp_order_by_gateway('pay_P8080NONE', NULL) IS NOT NULL
     OR public.mp_order_by_gateway(NULL, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: order lookup by gateway ids';
  END IF;
  SELECT coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) INTO _bal0;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_order_reverse(%L, ''pay_P8080F1'', '' '')', _oc1), 'MP-REFUND-010');
  IF public.mp_order_reverse(_oc1, 'pay_P8080F1', 'refund rfnd_P8080F1') <> 'refunded' THEN RAISE EXCEPTION 'PROBE FAIL: reverse of a released sale'; END IF;
  SELECT * INTO _s FROM public.mp_orders WHERE id = _oc1;
  IF _s.status <> 'refunded' OR _s.refunded_by IS NOT NULL OR _s.refund_note <> 'gateway: refund rfnd_P8080F1'
     OR coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) <> _bal0 - _s.wallet_usd THEN
    RAISE EXCEPTION 'PROBE FAIL: reverse did not refund / take the share back';
  END IF;
  IF public.mp_order_reverse(_oc1, 'pay_P8080F1', 'refund rfnd_P8080F1') <> 'already_refunded'
     OR coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) <> _bal0 - _s.wallet_usd THEN
    RAISE EXCEPTION 'PROBE FAIL: reverse twice is not harmless';
  END IF;
  _res := public.mp_order_reverse(_orp, 'pay_P8080F3', 'dispute lost disp_P8080F3');
  IF _res <> 'refunded'
     OR (SELECT status FROM public.mp_orders WHERE id = _orp) <> 'refunded' THEN
    RAISE EXCEPTION 'PROBE FAIL: reverse of a held sale';
  END IF;
  IF public.mp_order_reverse(_ocp, 'pay_P8080C1', 'refund rfnd_P8080C1') <> 'not_paid' THEN
    RAISE EXCEPTION 'PROBE FAIL: reverse of a never-paid (voided) order';
  END IF;
  SELECT coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) INTO _bal1;
  IF _bal1 > 0 THEN
    PERFORM public.wallet_transaction(_m, 'marketplace_refund', -_bal1, 'probe 8080: empty the Wallet', NULL, NULL, NULL);
  END IF;
  _res := public.mp_order_reverse(_oc2, 'pay_P8080F2', 'refund rfnd_P8080F2');
  IF _res <> 'refunded'
     OR (SELECT status FROM public.mp_orders WHERE id = _oc2) <> 'refunded'
     OR NOT EXISTS (SELECT 1 FROM public.mp_audit a WHERE a.action = 'reverse_wallet_short' AND a.detail ->> 'order' = _oc2::text
                       AND (a.detail ->> 'owed_usd')::numeric = (SELECT wallet_usd FROM public.mp_orders WHERE id = _oc2))
     OR coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) <> 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: a Wallet too small stopped the reversal / the debt was not recorded';
  END IF;
  PERFORM pg_temp.mp_as(_c);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _oc1), 'MP-DL-002');

  -- ── 10 · reports only from live accounts ────────────────
  PERFORM pg_temp.mp_as(gen_random_uuid());                               -- signed token, no account behind it
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', NULL, NULL, ''https://example.invalid/x'', %L, NULL)',
                                   repeat('x', 30)), 'MP-REPORT-001');

  -- ── 11 · public previews of rejected / taken-down photos ─
  _prj_old := pg_temp.mp_photo(_m, 'rejected', _s1, _s2, NULL, NULL, true);
  UPDATE public.mp_photos SET reviewed_at = now() - interval '8 days', review_note = 'probe old rejection' WHERE id = _prj_old;
  _prj_new := pg_temp.mp_photo(_m, 'rejected', _s1, _s2, NULL, NULL, true);
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_preview_sweep_list(20)', 'MP-JOB-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_sweep_done(ARRAY[%L]::uuid[])', _prm), 'MP-JOB-001');
  PERFORM pg_temp.mp_as(_k);
  SELECT array_agg(x.photo_id) INTO _ids FROM public.mp_preview_sweep_list(200) x;
  _ids := coalesce(_ids, '{}');
  IF NOT (_prj_old = ANY (_ids) AND _prm = ANY (_ids))
     OR _prj_new = ANY (_ids) OR _pself = ANY (_ids) OR _ph = ANY (_ids) THEN
    RAISE EXCEPTION 'PROBE FAIL: preview sweep list';
  END IF;
  IF public.mp_preview_sweep_done(ARRAY[_prj_old, _prm, _prj_new, _pself, _ph]) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: preview sweep done cleared the wrong number';
  END IF;
  IF (SELECT count(*) FROM public.mp_photos WHERE id IN (_prj_old, _prm) AND preview_key IS NULL) <> 2
     OR (SELECT count(*) FROM public.mp_photos WHERE id IN (_prj_new, _pself, _ph) AND preview_key IS NOT NULL) <> 3 THEN
    RAISE EXCEPTION 'PROBE FAIL: preview keys after the sweep';
  END IF;
  PERFORM pg_temp.mp_as(_m);
  _res := public.mp_photo_update(_prj_old, 'Probe 8080 photo', NULL, '{}', _s1, _s2, false, false);
  IF _res <> 'queued'
     OR (SELECT attempts FROM public.mp_photos WHERE id = _prj_old) <> 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: a swept rejected photo was not re-queued for a new preview';
  END IF;
  IF public.mp_photo_update(_prj_new, 'Probe 8080 photo', NULL, '{}', _s1, _s2, false, false) <> 'review' THEN
    RAISE EXCEPTION 'PROBE FAIL: an unswept rejected photo did not go back to review';
  END IF;

  RAISE NOTICE 'PROBE PASS: structure, 1 ETag (upload x4 refusals + multipart, download returns / refuses), 2 precheck x9 + paid/store refusals + same-answer-first + void + late pay, 3 by_gateway + reverse released/twice/held/not_paid/short, 4 release holds suspended/report/flag/takedown, 5 takedown vs withdrawal downloads, 6 coupon race, 7 live edit review, 8 licence form + checks, 9 override, 10 dead-account report, 11 preview sweep + requeue, 12 app wording';
END
$p$;

ROLLBACK;
