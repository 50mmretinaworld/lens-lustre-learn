-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8260 marketplace: Admin, Photographers — Wallet bank name and money for each photographer.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _w uuid; _ph uuid := 'ab12cd34-0000-4000-8000-000000008260'; _r record; _n bigint;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.admin_mp_sellers(text)') AND 'held_usd' = ANY (p.proargnames)) THEN
    RAISE EXCEPTION 'PROBE FAIL: 8260 is not applied';
  END IF;
  IF has_function_privilege('anon', 'public.admin_mp_sellers(text)', 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.admin_mp_sellers(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: who may call admin_mp_sellers';
  END IF;
  IF NOT (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = 'public.admin_mp_sellers(text)'::regprocedure) THEN
    RAISE EXCEPTION 'PROBE FAIL: admin_mp_sellers lost SECURITY DEFINER or its search_path';
  END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.id LIMIT 1;
  SELECT p.id INTO _w FROM public.profiles p WHERE p.id NOT IN (_a, _s) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.id DESC LIMIT 1;
  IF _a IS NULL OR _s IS NULL OR _w IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;

  -- one approved photographer with a Wallet bank account and sales, one waiting with neither
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at)
  SELECT _w, 'pending', 'Probe Person', '456B', t.agreement_version, now() FROM public.mp_settings t WHERE t.id;
  DELETE FROM public.bank_details WHERE user_id = _w;
  INSERT INTO public.bank_details (user_id, bank_account_name, bank_account_number, bank_name, bank_ifsc)
  VALUES (_s, ' PROBE PERSON ', '000000008260', 'Probe Bank', 'PROB0008260')
  ON CONFLICT (user_id) DO UPDATE SET bank_account_name = excluded.bank_account_name;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT _ph, _s, 'live', 'Zqprobe 8260', '{probe8260}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || _ph || '.jpg', 'image/jpeg', 5000000,
         md5(_ph::text), encode(sha256(convert_to(_ph::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || _ph || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t WHERE t.id;

  -- paid ₹ (held), released ₹ (in the Wallet), paid $ (held), refunded ₹ and an unpaid one (both not counted)
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, status,
                                gateway_order_id, gateway_payment_id, paid_minor, fee_minor, commission_minor, photographer_minor,
                                licence_no, paid_at, hold_until, released_at, wallet_usd, refunded_at, refund_note)
  VALUES (_a, _s, _ph, 'Probe 8260 a', 'standard', 'inr', 19900, 10, 'paid', 'order_P8260A', 'pay_P8260A', 19900, 0, 1990, 17910,
          '50MM-2026-826001', now(), now() + interval '7 days', NULL, NULL, NULL, NULL),
         (_a, _s, _ph, 'Probe 8260 b', 'standard', 'inr', 10000, 10, 'released', 'order_P8260B', 'pay_P8260B', 10000, 0, 1000, 9000,
          '50MM-2026-826002', now() - interval '9 days', now() - interval '2 days', now() - interval '1 day', 1.05, NULL, NULL),
         (_a, _s, _ph, 'Probe 8260 c', 'standard', 'usd', 1000, 30, 'paid', 'order_P8260C', 'pay_P8260C', 1000, 0, 300, 700,
          '50MM-2026-826003', now(), now() + interval '7 days', NULL, NULL, NULL, NULL),
         (_a, _s, _ph, 'Probe 8260 d', 'standard', 'inr', 50000, 10, 'refunded', 'order_P8260D', 'pay_P8260D', 50000, 0, 5000, 45000,
          '50MM-2026-826004', now(), now() + interval '7 days', NULL, NULL, now(), 'Probe 8260 refund');
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct)
  VALUES (_a, _s, _ph, 'Probe 8260 e', 'standard', 'inr', 70000, 10);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  SELECT * INTO _r FROM public.admin_mp_sellers('approved') x WHERE x.user_id = _s;
  IF _r.user_id IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: the approved photographer is not listed'; END IF;
  IF _r.bank_name IS DISTINCT FROM 'PROBE PERSON' THEN RAISE EXCEPTION 'PROBE FAIL: Wallet bank name reads %', _r.bank_name; END IF;
  IF (_r.earned_inr, _r.earned_usd, _r.held_inr, _r.held_usd) IS DISTINCT FROM (26910::bigint, 700::bigint, 17910::bigint, 700::bigint) THEN
    RAISE EXCEPTION 'PROBE FAIL: money reads earned ₹% $%, held ₹% $%', _r.earned_inr, _r.earned_usd, _r.held_inr, _r.held_usd;
  END IF;
  IF _r.photos_live <> 1 OR _r.legal_name <> 'Probe Person' OR _r.pan_last4 <> '123A' THEN RAISE EXCEPTION 'PROBE FAIL: the 8170 columns changed'; END IF;

  SELECT * INTO _r FROM public.admin_mp_sellers(NULL) x WHERE x.user_id = _w;
  IF _r.user_id IS NULL OR _r.status <> 'pending' OR _r.bank_name IS NOT NULL OR _r.earned_inr <> 0 OR _r.held_usd <> 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: a waiting photographer with no bank account and no sales';
  END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_sellers(NULL) x WHERE x.user_id IN (_s, _w);
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: every status is not listed at once'; END IF;
  BEGIN
    PERFORM public.admin_mp_sellers('nobody');
    RAISE EXCEPTION 'PROBE FAIL: an unknown status was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- a member who is no admin
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  BEGIN
    PERFORM public.admin_mp_sellers(NULL);
    RAISE EXCEPTION 'PROBE FAIL: a member could list the photographers';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PROBE PASS: 8260';
END
$p$;

ROLLBACK;
