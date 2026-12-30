-- PROBE · 20261230_8380 marketplace: a sold photo is never deleted; On sale, Sold out, Hidden.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
BEGIN;
SET LOCAL statement_timeout = '90s';
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.be(_u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _u::text, true);
$f$;
-- one buyer pays for one photo; answers the order and what the payment said
CREATE FUNCTION pg_temp.place(_u uuid, _p uuid, _no text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _i jsonb := jsonb_build_array(jsonb_build_object('photo', _p, 'licence', 'standard')); _k record;
BEGIN
  PERFORM pg_temp.be(_u);
  SELECT * INTO _k FROM public.mp_checkout_place(_i, 'inr', NULL, (public.mp_basket_quote(_i, 'inr', NULL) ->> 'due')::bigint);
  PERFORM public.mp_checkout_attach(_k.checkout_id, 'order_Probe8380' || _no);
  RETURN _k.checkout_id;
END $f$;
CREATE FUNCTION pg_temp.pay(_c uuid, _no text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT public.mp_checkout_paid(_c, 'order_Probe8380' || _no, 'pay_Probe8380' || _no, (SELECT k.due_minor FROM public.mp_checkouts k WHERE k.id = _c), 7, 1, '{}');
$f$;
-- the error class of a statement, or 'ok'
CREATE FUNCTION pg_temp.tries(_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN EXECUTE _sql; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN left(SQLERRM, 11); END $f$;

DO $p$
DECLARE
  _a uuid; _b uuid; _b2 uuid; _s uuid; _w uuid; _j jsonb; _n bigint; _t text; _o uuid; _o2 uuid; _c1 uuid; _c2 uuid; _x record;
  _p1 uuid := 'c0000001-0000-4000-8000-000000008380'; _p2 uuid := 'c0000002-0000-4000-8000-000000008380';
  _p3 uuid := 'c0000003-0000-4000-8000-000000008380'; _p4 uuid := 'c0000004-0000-4000-8000-000000008380';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_patch_8380') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8380 is not applied'; END IF;
  SELECT count(*) INTO _n FROM public.mp_photos p WHERE (p.status = 'hidden' AND p.hidden_by IS NULL) OR (p.status = 'removed' AND public.mp_licences_sold(p.id) > 0);
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: % real photos do not follow the rule', _n; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT x.ids[1], x.ids[2], x.ids[3], x.ids[4] INTO _b, _b2, _s, _w FROM (SELECT array_agg(q.id) AS ids FROM (
    SELECT p.id FROM public.profiles p WHERE NOT p.is_suspended AND NOT p.is_banned
       AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
       AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) ORDER BY p.created_at LIMIT 4) q) x;
  IF _a IS NULL OR _w IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  INSERT INTO public.video_converter_accounts (user_id, note) VALUES (_w, 'probe stand-in');
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_settings SET hold_days = 0 WHERE id;
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,buy}', '"all"') WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at, applied_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now(), now() - interval '1 day' FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, _s, 'live', v.ti, '{probe8380}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now()
    FROM public.mp_settings t, (VALUES (_p1, 'Zq one'), (_p2, 'Zq two'), (_p3, 'Zq three'), (_p4, 'Zq four')) v(p, ti) WHERE t.id;

  -- 1 · a limit of one licence, and two buyers who both opened the payment
  PERFORM pg_temp.be(_s);
  _j := public.mp_photo_sale(_p1, NULL, 1, true);
  IF _j ->> 'state' <> 'on_sale' OR (_j ->> 'limit')::int <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the number was not kept: %', _j; END IF;
  _c1 := pg_temp.place(_b, _p1, 'aaaa'); _c2 := pg_temp.place(_b2, _p1, 'bbbb');
  PERFORM public.mp_cart_put(_p1, 'standard');
  _j := pg_temp.pay(_c1, 'aaaa');
  IF (_j ->> 'sold')::int <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the first payment: %', _j; END IF;
  _j := pg_temp.pay(_c2, 'bbbb');
  IF (_j ->> 'sold')::int <> 0 OR (_j ->> 'back_minor')::bigint <= 0 THEN RAISE EXCEPTION 'PROBE FAIL: a second licence was sold, or the money does not go back: %', _j; END IF;
  SELECT o.id INTO _o FROM public.mp_orders o WHERE o.checkout_id = _c1;

  -- 2 · the shop says Sold out, and nobody can buy it
  SELECT s.card ->> 'sold_out' INTO _t FROM public.mp_shop_photo(_p1) s;
  IF _t IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PROBE FAIL: the shop does not say sold out'; END IF;
  SELECT s.card ->> 'sold_out' INTO _t FROM public.mp_shop_photo(_p2) s;
  IF _t IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a photo on sale says sold out'; END IF;
  SELECT c.state INTO _t FROM public.mp_cart_list() c WHERE c.photo_id = _p1;
  IF _t IS DISTINCT FROM 'sold_out' THEN RAISE EXCEPTION 'PROBE FAIL: the cart says %', _t; END IF;
  IF pg_temp.tries(format('SELECT public.mp_cart_put(%L, ''extended'')', _p1)) <> 'MP-ORDER-00'
     OR pg_temp.tries(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'')', _p1)) <> 'MP-ORDER-00' THEN RAISE EXCEPTION 'PROBE FAIL: a sold out photo can be bought'; END IF;
  IF public.mp_shop_find('Zq one', 6) #>> '{photos,0,sold_out}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'PROBE FAIL: the search box'; END IF;

  -- 3 · the photographer: cannot delete, cannot go past the number, may hide, stop and start
  PERFORM pg_temp.be(_s);
  _t := pg_temp.tries(format('SELECT public.mp_photo_remove(%L)', _p1));
  IF _t <> 'MP-LOCK-001' THEN RAISE EXCEPTION 'PROBE FAIL: the photographer deletes a sold photo (%)', _t; END IF;
  _t := pg_temp.tries(format('SELECT public.mp_photo_sale(%L, ''on_sale'')', _p1));
  IF _t <> 'MP-SALE-005' THEN RAISE EXCEPTION 'PROBE FAIL: on sale past the number (%)', _t; END IF;
  _j := public.mp_photo_sale(_p1, 'on_sale', NULL, true);
  IF _j ->> 'state' <> 'on_sale' OR _j ->> 'limit' IS NOT NULL OR (_j ->> 'sold')::int <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: on sale again: %', _j; END IF;
  _j := public.mp_photo_sale(_p1, 'hidden');
  SELECT count(*) INTO _n FROM public.mp_shop_photo(_p1);
  IF _j ->> 'by' <> 'seller' OR _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: hidden: %, % in the shop', _j, _n; END IF;
  SELECT m.sale ->> 'state' INTO _t FROM public.mp_my_photos() m WHERE m.id = _p1;
  IF _t <> 'hidden' THEN RAISE EXCEPTION 'PROBE FAIL: My photos says %', _t; END IF;
  -- new words while hidden: checked before it is on sale again; a price is not
  SELECT * INTO _x FROM public.mp_photos WHERE id = _p2;
  PERFORM public.mp_photo_sale(_p2, 'hidden');
  PERFORM public.mp_photo_update(_p2, 'Zq two, new', NULL, '{probe8380}', _x.price_std, _x.price_ext, false, false);
  _j := public.mp_photo_sale(_p2, 'on_sale');
  IF _j ->> 'status' <> 'review' THEN RAISE EXCEPTION 'PROBE FAIL: new words are not checked: %', _j; END IF;
  IF public.mp_photo_remove(_p2) <> 'removed' THEN RAISE EXCEPTION 'PROBE FAIL: a photo never sold cannot be deleted'; END IF;

  -- 4 · the buyer keeps it while it is hidden; another person does not get it
  PERFORM pg_temp.be(_b);
  SELECT m.shop, m.can_download INTO _x FROM public.mp_my_purchases() m WHERE m.id = _o;
  IF _x.shop <> 'gone' OR NOT _x.can_download THEN RAISE EXCEPTION 'PROBE FAIL: the purchase says %', _x; END IF;
  SELECT d.seller_id INTO _w FROM public.mp_download_claim(_o) d;
  IF _w IS DISTINCT FROM _s THEN RAISE EXCEPTION 'PROBE FAIL: the download names another folder'; END IF;
  PERFORM pg_temp.be(_b2);
  IF pg_temp.tries(format('SELECT * FROM public.mp_download_claim(%L)', _o)) <> 'MP-DL-005: ' THEN RAISE EXCEPTION 'PROBE FAIL: another person downloads'; END IF;

  -- 5 · the admin: the same lock; hidden with a reason holds the money, and only the team puts it back
  PERFORM pg_temp.be(_a);
  PERFORM public.admin_mp_photo_edit(_p1, '{"state": "sold_out"}');
  _t := pg_temp.tries(format('SELECT public.admin_mp_photo_decide(%L, ''remove'', ''probe'')', _p1));
  IF _t <> 'MP-LOCK-001' THEN RAISE EXCEPTION 'PROBE FAIL: an admin removes a sold photo (%)', _t; END IF;
  IF pg_temp.tries(format('DELETE FROM public.mp_photos WHERE id = %L', _p1)) <> 'MP-LOCK-001'
     OR pg_temp.tries(format('UPDATE public.mp_photos SET original_deleted_at = now() WHERE id = %L', _p1)) <> 'MP-LOCK-001' THEN RAISE EXCEPTION 'PROBE FAIL: the lock is open'; END IF;
  PERFORM public.admin_mp_photo_edit(_p1, '{"state": "hidden", "reason": "Probe reason"}');
  SELECT m.sale INTO _j FROM public.admin_mp_photos(NULL, NULL, 'new', NULL, NULL, false, 1, 0, ARRAY[_p1]) m;
  IF _j ->> 'by' <> 'team' OR _j ->> 'note' <> 'Probe reason' THEN RAISE EXCEPTION 'PROBE FAIL: hidden by the team: %', _j; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.id = _o AND o.status = 'paid' AND o.hold_until <= now()) THEN RAISE EXCEPTION 'PROBE FAIL: the money is not due, the next check says nothing'; END IF;
  PERFORM public.mp_release_run();
  SELECT o.status INTO _t FROM public.mp_orders o WHERE o.id = _o;
  IF _t <> 'paid' THEN RAISE EXCEPTION 'PROBE FAIL: the money of a hidden photo was paid out'; END IF;
  PERFORM pg_temp.be(_s);
  _t := pg_temp.tries(format('SELECT public.mp_photo_sale(%L, ''on_sale'')', _p1));
  IF _t <> 'MP-SALE-004' THEN RAISE EXCEPTION 'PROBE FAIL: the photographer puts it back (%)', _t; END IF;
  SELECT count(*) INTO _n FROM public.mp_my_team_news() w WHERE w.photo_id = _p1 AND w.kind = 'hidden' AND w.note = 'Probe reason';
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the photographer does not see the reason'; END IF;

  -- 6 · every sale refunded = never sold
  _c2 := pg_temp.place(_b2, _p4, 'cccc'); _j := pg_temp.pay(_c2, 'cccc');
  SELECT o.id INTO _o2 FROM public.mp_orders o WHERE o.checkout_id = _c2;
  PERFORM public.mp_order_reverse(_o2, 'pay_Probe8380cccc', 'probe');
  PERFORM pg_temp.be(_b2);
  IF pg_temp.tries(format('SELECT * FROM public.mp_download_claim(%L)', _o2)) <> 'MP-DL-002: ' THEN RAISE EXCEPTION 'PROBE FAIL: a refunded licence downloads'; END IF;
  PERFORM pg_temp.be(_s);
  IF public.mp_photo_remove(_p4) <> 'removed' THEN RAISE EXCEPTION 'PROBE FAIL: refunded, but not deletable'; END IF;

  -- 7 · the photographer leaves
  _j := public.mp_my_leave_counts();
  IF _j <> '{"sold": 1, "unsold": 1}'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: the numbers before leaving: %', _j; END IF;
  DELETE FROM public.mp_sellers WHERE user_id = _s;
  SELECT * INTO _x FROM public.mp_photos WHERE id = _p1;
  IF _x.id IS NULL OR _x.seller_id IS NOT NULL OR _x.hidden_by <> 'left' THEN RAISE EXCEPTION 'PROBE FAIL: the sold photo after leaving'; END IF;
  SELECT * INTO _x FROM public.mp_photos WHERE id = _p3;
  IF _x.seller_id IS NOT NULL OR _x.status <> 'failed' OR _x.fail_code <> 'account_closed' THEN RAISE EXCEPTION 'PROBE FAIL: the photo never sold after leaving'; END IF;
  UPDATE public.mp_photos SET updated_at = now() - interval '2 hours', created_at = now() - interval '9 years' WHERE id IN (_p1, _p3);
  SELECT v.user_id INTO _w FROM public.video_converter_accounts v WHERE v.note = 'probe stand-in' LIMIT 1;
  PERFORM pg_temp.be(_w);
  SELECT count(*) INTO _n FROM public.mp_sweep_list(50) l WHERE l.photo_id = _p3;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the files of a photo never sold stay'; END IF;
  SELECT count(*) INTO _n FROM public.mp_sweep_list(200) l WHERE l.photo_id = _p1;
  IF _n <> 0 OR public.mp_sweep_done(ARRAY[_p1, _p3]) <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the sweep takes a sold photo'; END IF;
  SELECT count(*) INTO _n FROM public.mp_photos p WHERE p.id IN (_p1, _p3);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: % rows after the sweep, one expected', _n; END IF;
  UPDATE public.mp_downloads SET at = at - interval '2 minutes' WHERE order_id = _o;
  PERFORM pg_temp.be(_b);
  SELECT d.seller_id INTO _w FROM public.mp_download_claim(_o) d;
  IF _w IS DISTINCT FROM _s THEN RAISE EXCEPTION 'PROBE FAIL: no download after the photographer left'; END IF;
  SELECT m.shop INTO _t FROM public.mp_my_purchases() m WHERE m.id = _o;
  IF _t <> 'left' THEN RAISE EXCEPTION 'PROBE FAIL: the purchase says % after leaving', _t; END IF;
  PERFORM pg_temp.be(_a);
  IF pg_temp.tries(format('SELECT public.admin_mp_photo_edit(%L, ''{"state": "on_sale"}'')', _p1)) <> 'MP-EDIT-012' THEN RAISE EXCEPTION 'PROBE FAIL: sold again without a photographer'; END IF;

  -- 8 · the e-mail carries the link of the photo; the agreement has the line
  SELECT count(*) INTO _n FROM pgmq.q_transactional_emails q WHERE q.message ->> 'html' LIKE '%/marketplace/purchases?order=' || _o || '"%';
  IF _n < 1 THEN RAISE EXCEPTION 'PROBE FAIL: no e-mail with the link of the photo'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_agreements a JOIN public.mp_settings s ON s.agreement_version = a.version
                  WHERE s.id AND a.points::text LIKE '%A photo that was sold cannot be deleted.%') THEN RAISE EXCEPTION 'PROBE FAIL: the agreement'; END IF;

  RAISE NOTICE 'PROBE PASS: 8380';
END
$p$;

ROLLBACK;
