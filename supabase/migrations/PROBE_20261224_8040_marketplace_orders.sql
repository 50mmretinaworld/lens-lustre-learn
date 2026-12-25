-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8040 marketplace orders. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · structure: tables closed to members; server-only money functions not callable by members; guard trigger;
--     release task registered in the one background job;
--   · buyer: price read from the photo (₹ and $), same checkout reused, refusals (visitor, own photo, currency not
--     sold, already owned);
--   · server: wrong Razorpay order / wrong amount refused; paid → the Owner's split exactly (adds up, = mp_money_split);
--     the same payment again gives the same answer; a payment id is used once;
--   · guard: a paid order's money, its status going back, and deleting are refused;
--   · download: owner only, 1 a minute, at most 5, logged;
--   · release: hold 0 → $ share in dollars into the Wallet (balance + ledger row); ₹ share at the Admin rate;
--     abandoned checkout expires;
--   · refund: admin only, reason required, Wallet taken back, download refused after.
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
  VALUES (_id, _seller, 'live', 'Probe order photo', '{}', _s, _e, _su, _eu, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000, encode(sha256(_id::text::bytea), 'hex'),
          4000, 3000, 'market/preview/' || _id || '.webp', 1200, 900, substr(md5(_id::text), 1, 16), now(), now());
  RETURN _id;
END
$f$;

CREATE FUNCTION pg_temp.place(_photo uuid, _lic text, _cur text) RETURNS uuid LANGUAGE sql AS $f$
  SELECT order_id FROM public.mp_order_place(_photo, _lic, _cur);
$f$;

DO $p$
DECLARE
  _m uuid; _b uuid; _c uuid; _a uuid; _ver text;
  _ph uuid; _ph2 uuid;
  _o1 uuid; _o1b uuid; _o2 uuid; _o3 uuid; _ox uuid;
  _r record; _s record; _n bigint; _bal0 numeric; _bal1 numeric; _bal2 numeric; _rate numeric; _i int;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.mp_orders') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_orders missing (8040 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF has_table_privilege('authenticated', 'public.mp_orders', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_orders', 'INSERT')
     OR has_table_privilege('anon', 'public.mp_orders', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_downloads', 'INSERT') THEN
    RAISE EXCEPTION 'PROBE FAIL: order tables reachable by members';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_order_attach(uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_order_gateway(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_release_run(jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_order_place(uuid, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_order_place(uuid, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: function grants not as planned';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'mp_orders_guard' AND tgrelid = 'public.mp_orders'::regclass)
     OR NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'marketplace-release' AND enabled
                       AND command = 'SELECT public.cron_run(''marketplace-release'');')
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.marketplace-release' AND handler = 'sql:public.mp_release_run') THEN
    RAISE EXCEPTION 'PROBE FAIL: guard trigger or release task missing';
  END IF;

  -- ── people (rolled back): seller, two buyers, admin; nobody with a negative Wallet ──
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.wallets w WHERE w.user_id = p.id AND w.balance < 0)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id <> _m AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  SELECT p.id INTO _c FROM public.profiles p
   WHERE p.id NOT IN (_m, _b) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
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
  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  _ph  := pg_temp.mp_live(_m, 199, 999, 200, 500);      -- ₹199 / ₹999 and $2 / $5
  _ph2 := pg_temp.mp_live(_m, 299, 999, NULL, NULL);    -- ₹ only

  -- ── buyer: place ────────────────────────────────────────
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''standard'', ''inr'')', _ph), 'MP-ORDER-001');
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''standard'', ''inr'')', _ph), 'MP-ORDER-003');
  PERFORM pg_temp.mp_as(_b);
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'standard', 'inr');
  _o1 := _r.order_id;
  IF _r.amount_minor <> 19900 OR _r.currency <> 'inr' THEN RAISE EXCEPTION 'PROBE FAIL: ₹ price not read from the photo'; END IF;
  IF pg_temp.place(_ph, 'standard', 'inr') <> _o1 THEN RAISE EXCEPTION 'PROBE FAIL: the same checkout was not reused'; END IF;
  SELECT * INTO _r FROM public.mp_order_place(_ph, 'extended', 'usd');
  _o2 := _r.order_id;
  IF _r.amount_minor <> 500 OR _r.currency <> 'usd' THEN RAISE EXCEPTION 'PROBE FAIL: $ price not read from the photo'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''standard'', ''usd'')', _ph2), 'MP-ORDER-004');
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''premium'', ''inr'')', _ph), 'MP-ORDER-007');
  IF (SELECT commission_pct FROM public.mp_orders WHERE id = _o2) <> (SELECT commission_pct_usd FROM public.mp_settings WHERE id)
     OR (SELECT commission_pct FROM public.mp_orders WHERE id = _o1) <> (SELECT commission_pct FROM public.mp_settings WHERE id) THEN
    RAISE EXCEPTION 'PROBE FAIL: the commission of the currency was not frozen on the order';
  END IF;

  -- ── server: attach + paid ───────────────────────────────
  PERFORM public.mp_order_attach(_o1, 'order_PROBE0001');
  PERFORM public.mp_order_attach(_o2, 'order_PROBE0002');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_order_attach(%L, ''order_PROBE9999'')', _o1), 'MP-ORDER-094');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBE0002'', ''pay_PROBE0001'', 19900, 470, 72)', _o1), 'MP-PAY-003');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBE0001'', ''pay_PROBE0001'', 100, 2, 0)', _o1), 'MP-PAY-005');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBE0001'', ''pay_PROBE0001'', 19900, NULL, 0)', _o1), 'MP-PAY-008');
  SELECT * INTO _r FROM public.mp_order_paid(_o1, 'order_PROBE0001', 'pay_PROBE0001', 19900, 470, 72, '{"probe":true}');
  IF _r.status <> 'paid' OR _r.licence_no !~ '^50MM-[0-9]{4}-[0-9]{6,}$' THEN RAISE EXCEPTION 'PROBE FAIL: paid order has no licence'; END IF;
  SELECT * INTO _s FROM public.mp_orders WHERE id = _o1;
  IF _s.commission_minor <> round(19900 * _s.commission_pct / 100)
     OR _s.photographer_minor <> 19900 - 470 - _s.commission_minor
     OR _s.photographer_minor <> (SELECT x.photographer_paise FROM public.mp_money_split(19900, 19900, 470, _s.commission_pct) x)
     OR _s.hold_until < now() + make_interval(days => (SELECT hold_days FROM public.mp_settings WHERE id)) - interval '1 second' THEN
    RAISE EXCEPTION 'PROBE FAIL: the money split or the hold is wrong';
  END IF;
  SELECT * INTO _r FROM public.mp_order_paid(_o1, 'order_PROBE0001', 'pay_PROBE0001', 19900, 470, 72);
  IF _r.licence_no <> _s.licence_no THEN RAISE EXCEPTION 'PROBE FAIL: the same payment again gave another answer'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBE0002'', ''pay_PROBE0001'', 500, 15, 2)', _o2), 'MP-PAY-004');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_paid(%L, ''order_PROBE0001'', ''pay_PROBE0009'', 19900, 470, 72)', _o1), 'MP-PAY-002');

  -- ── guard ────────────────────────────────────────────────
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET photographer_minor = photographer_minor + 1, fee_minor = fee_minor - 1 WHERE id = %L', _o1), 'MP-ORDER-093');
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET status = ''created'' WHERE id = %L', _o1), 'MP-ORDER-091');
  PERFORM pg_temp.mp_expect(format('UPDATE public.mp_orders SET shown_minor = 100 WHERE id = %L', _o2), 'MP-ORDER-092');
  PERFORM pg_temp.mp_expect(format('DELETE FROM public.mp_orders WHERE id = %L', _o2), 'MP-ORDER-090');

  -- ── buyer: owned, lists, downloads ──────────────────────
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.place(%L, ''standard'', ''inr'')', _ph), 'MP-ORDER-005');
  SELECT count(*) INTO _n FROM public.mp_my_purchases() x WHERE x.id = _o1 AND x.can_download AND x.licence_no = _s.licence_no;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: My purchases does not show the licence'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_my_purchases() x WHERE x.id = _o2) THEN RAISE EXCEPTION 'PROBE FAIL: an unpaid order is listed as bought'; END IF;
  SELECT * INTO _r FROM public.mp_download_claim(_o1, 'abcdef0123456789', 'probe');
  IF _r.downloads <> 1 OR _r.mime <> 'image/jpeg' OR _r.photo_id <> _ph OR _r.seller_id <> _m THEN RAISE EXCEPTION 'PROBE FAIL: download claim'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _o1), 'MP-DL-007');
  FOR _i IN 2..5 LOOP
    UPDATE public.mp_downloads SET at = at - interval '2 minutes' WHERE order_id = _o1;
    PERFORM public.mp_download_claim(_o1);
  END LOOP;
  UPDATE public.mp_downloads SET at = at - interval '2 minutes' WHERE order_id = _o1;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _o1), 'MP-DL-003');
  IF (SELECT count(*) FROM public.mp_downloads WHERE order_id = _o1) <> 5 THEN RAISE EXCEPTION 'PROBE FAIL: downloads not logged'; END IF;
  PERFORM pg_temp.mp_as(_c);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _o1), 'MP-DL-005');
  PERFORM pg_temp.mp_as(_m);
  SELECT count(*) INTO _n FROM public.mp_my_sales() x WHERE x.id = _o1 AND x.photographer_minor = _s.photographer_minor;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: My sales does not show the sale'; END IF;

  -- ── release (hold 0) ────────────────────────────────────
  UPDATE public.mp_settings SET hold_days = 0 WHERE id;
  PERFORM public.mp_order_paid(_o2, 'order_PROBE0002', 'pay_PROBE0002', 500, 15, 2);
  PERFORM pg_temp.mp_as(_c);
  _o3 := pg_temp.place(_ph, 'extended', 'inr');
  PERFORM public.mp_order_attach(_o3, 'order_PROBE0003');
  PERFORM public.mp_order_paid(_o3, 'order_PROBE0003', 'pay_PROBE0003', 99900, 2358, 360);
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, created_at)
  VALUES (_c, _m, _ph2, 'Probe abandoned', 'standard', 'inr', 29900, 10, now() - interval '3 hours') RETURNING id INTO _ox;

  SELECT coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) INTO _bal0;
  PERFORM pg_temp.mp_as(NULL);                                       -- the background task has no member
  _rate := public.mp_usd_rate();
  PERFORM public.mp_release_run('{}'::jsonb);
  SELECT * INTO _s FROM public.mp_orders WHERE id = _o2;
  IF _s.status <> 'released' OR _s.wallet_usd <> round(_s.photographer_minor / 100.0, 2) OR _s.wallet_txn_id IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: the $ share was not released in dollars';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.wallet_transactions t WHERE t.id = _s.wallet_txn_id AND t.user_id = _m
                    AND t.type = 'marketplace_sale' AND t.amount = _s.wallet_usd AND t.reference_id = _o2) THEN
    RAISE EXCEPTION 'PROBE FAIL: no Wallet ledger row for the $ share';
  END IF;
  SELECT * INTO _r FROM public.mp_orders WHERE id = _o3;
  IF _rate IS NULL THEN
    IF _r.status <> 'paid' THEN RAISE EXCEPTION 'PROBE FAIL: a ₹ share was released without a Wallet rate'; END IF;
    RAISE NOTICE 'PROBE: no Wallet rate on this lane — ₹ release waits (checked)';
  ELSIF _r.status <> 'released' OR _r.wallet_usd <> round(_r.photographer_minor / 100.0 / _rate, 2) OR _r.usd_rate <> _rate THEN
    RAISE EXCEPTION 'PROBE FAIL: the ₹ share was not converted at the Admin rate';
  END IF;
  SELECT coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) INTO _bal1;
  IF (_bal1 - _bal0) <> (_s.wallet_usd + (CASE WHEN _r.status = 'released' THEN _r.wallet_usd ELSE 0 END)) THEN
    RAISE EXCEPTION 'PROBE FAIL: the Wallet balance did not grow by the released shares';
  END IF;
  IF (SELECT status FROM public.mp_orders WHERE id = _o1) <> 'paid' THEN RAISE EXCEPTION 'PROBE FAIL: a held share was released early'; END IF;
  IF (SELECT status FROM public.mp_orders WHERE id = _ox) <> 'expired' THEN RAISE EXCEPTION 'PROBE FAIL: abandoned checkout did not expire'; END IF;

  -- ── refund ──────────────────────────────────────────────
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_order_refund(%L, ''x'')', _o2), 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_order_refund(%L, '' '')', _o2), 'MP-REFUND-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_order_refund(%L, ''probe'')', _ox), 'MP-REFUND-002');
  PERFORM public.admin_mp_order_refund(_o2, 'probe refund');
  SELECT coalesce((SELECT balance FROM public.wallets WHERE user_id = _m), 0) INTO _bal2;
  IF _bal1 - _bal2 <> _s.wallet_usd THEN RAISE EXCEPTION 'PROBE FAIL: the refund did not take the share back'; END IF;
  PERFORM public.admin_mp_order_refund(_o1, 'probe refund held');
  SELECT count(*) INTO _n FROM public.admin_mp_orders('refunded') x WHERE x.id IN (_o1, _o2);
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: admin list of refunds'; END IF;
  PERFORM pg_temp.mp_as(_b);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L)', _o2), 'MP-DL-002');

  RAISE NOTICE 'PROBE PASS: structure, place ₹/$ + reuse + 4 refusals, paid split + replay + once-only, guard x4, downloads 5 + log, release $ (and ₹ %), expiry, refund + Wallet back',
    CASE WHEN _rate IS NULL THEN 'waits: no rate' ELSE 'at the Admin rate' END;
END
$p$;

ROLLBACK;
