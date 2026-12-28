-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261228_8170 marketplace shop + admin tools. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · grants: the four new tables are closed; admin functions refuse visitors and members;
--   · categories: guessed from topics, chosen by the photographer before review only, filter and counts right;
--   · hearts: one per member, on / off, counted from rows, switch respected;
--   · sold: paid adds 1, refund takes 1 away; a past sale needs all its facts, a bill counts once, removing takes 1 away;
--   · search: every word must match, same words, blocked words; the word log holds no addresses or numbers;
--   · picture search: the same photo first; Editor's choice; most loved; hidden photos leave the shop and come back;
--   · admin edit: words, topics, bulk; prices cannot be changed by an admin; a price question needs the yes;
--   · own commission is used for a new order and kept; buying off is refused; licence words stay with the order.
-- People, photos and orders are made inside this transaction and rolled back. Prints no member data.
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
    IF _e LIKE '%' || _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

CREATE FUNCTION pg_temp.mp_live(_seller uuid, _title text, _tags text[], _phash text, _mins integer) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid(); _st integer[];
BEGIN
  SELECT price_steps INTO _st FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key,
                                original_mime, original_bytes, original_etag, original_sha256, phash, uploaded_at, width, height, preview_key,
                                preview_w, preview_h, ready_at, reviewed_at, colours)
  VALUES (_id, _seller, 'live', _title, _tags, _st[1], _st[2], now(), 'market/orig/' || _seller || '/' || _id || '.jpg',
          'image/jpeg', 5000000, md5(_id::text), encode(sha256(convert_to(_id::text, 'UTF8')), 'hex'), _phash, now(), 6000, 4000, 'market/preview/' || _id || '.webp', 1200, 800, now(),
          now() - make_interval(mins => _mins), '{blue}');
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _a uuid; _m uuid; _s uuid; _p1 uuid; _p2 uuid; _p3 uuid; _ids uuid[]; _t text; _u uuid; _j jsonb; _r record; _o uuid; _x uuid; _st integer[]; _n bigint; _pct numeric;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_photo_loves') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8170 is not applied'; END IF;

  -- ── grants ──
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) g, unnest(ARRAY['public.mp_photo_loves', 'public.mp_past_sales', 'public.mp_searches', 'public.mp_price_asks']) t,
                           unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) x WHERE has_table_privilege(g, t, x)) THEN
    RAISE EXCEPTION 'PROBE FAIL: a new table is open to an API role'; END IF;
  FOREACH _t IN ARRAY ARRAY['mp_shop_cards', 'mp_sold_count', 'mp_search_patterns', 'mp_buyer_mail', 'mp_guess_category', 'mp_category_ok', 'tg_mp_orders_mail', 'tg_mp_orders_words', 'tg_mp_photos_category'] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname = _t
                 AND (has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE'))) THEN RAISE EXCEPTION 'PROBE FAIL: % is open', _t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM (SELECT f.proname FROM pg_proc f WHERE f.pronamespace = 'public'::regnamespace AND f.proname ~ '^(admin_)?mp_' GROUP BY 1 HAVING count(*) > 1) d) THEN
    RAISE EXCEPTION 'PROBE FAIL: a function exists twice'; END IF;

  -- ── people (stand-ins, rolled back) ──
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _m) AND NOT p.is_suspended AND NOT p.is_banned AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  IF _a IS NULL OR _m IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_build_object('cats', live -> 'cats', 'search', '{"same": [["probebagh, probe cat", "probetiger"]], "blocked": ["probeblock"]}'::jsonb,
         'lic', '{"std": {"name": "Probe words"}}'::jsonb) WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', agreement_version, now(), true, now() FROM public.mp_settings WHERE id;
  SELECT price_steps INTO _st FROM public.mp_settings WHERE id;
  _p1 := pg_temp.mp_live(_s, 'Probe tiger family', ARRAY['probetiger', 'wildlife'], '00000000000000ff', 1);
  _p2 := pg_temp.mp_live(_s, 'Probe macro frog', ARRAY['probefrog', 'probe8170'], 'ffffffffffffff00', 2);
  _p3 := pg_temp.mp_live(_s, 'Probe nothing known', ARRAY['probe8170'], 'ffff0000ffff0000', 3);

  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    PERFORM pg_temp.mp_expect(q, 'MP-ADMIN-001') FROM unnest(ARRAY['SELECT * FROM public.admin_mp_photos()', 'SELECT * FROM public.admin_mp_sellers()', 'SELECT public.admin_mp_dashboard()',
      'SELECT * FROM public.admin_mp_searches()', 'SELECT * FROM public.admin_mp_past_sales()', 'SELECT * FROM public.admin_mp_collections()', 'SELECT public.admin_mp_collections_order(''{}'')',
      format('SELECT public.admin_mp_photo_edit(%L, ''{"choice": true}'')', _p1), format('SELECT public.admin_mp_photos_bulk(ARRAY[%L]::uuid[], ''{"choice": true}'')', _p1),
      format('SELECT public.admin_mp_seller_set(%L, ''{"own_commission": 0}'')', _s), format('SELECT public.admin_mp_price_ask(%L, 1, 2, NULL, NULL)', _p1),
      format('SELECT public.admin_mp_past_sale_add(%L, ''Probe'', current_date, ''inr'', 100, ''P-1'')', _p1), 'SELECT public.admin_mp_past_sale_remove(gen_random_uuid())',
      'SELECT public.admin_mp_order_mail(gen_random_uuid())']) q;
  END LOOP;

  -- ── categories ──
  SELECT string_agg(coalesce(p.category, '-'), ',' ORDER BY p.reviewed_at DESC) INTO _t FROM public.mp_photos p WHERE p.id IN (_p1, _p2, _p3);
  IF _t <> 'wildlife,macro,-' THEN RAISE EXCEPTION 'PROBE FAIL: guessed categories are %', _t; END IF;
  PERFORM pg_temp.mp_as(_s);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_category(%L, ''bird'')', _p3), 'MP-PHOTO-051');
  UPDATE public.mp_photos SET status = 'review' WHERE id = _p3;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_category(%L, ''nosuch'')', _p3), 'MP-PHOTO-050');
  PERFORM public.mp_photo_category(_p3, 'bird');
  UPDATE public.mp_photos SET status = 'live' WHERE id = _p3;
  SELECT array_agg(x.id) INTO _ids FROM public.mp_shop_photos(_category => 'bird', _seller => _s) x;
  IF _ids IS DISTINCT FROM ARRAY[_p3] THEN RAISE EXCEPTION 'PROBE FAIL: category filter'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_shop_cats() c WHERE c.category = 'bird' AND c.photos >= 1 AND c.preview_key IS NOT NULL) THEN RAISE EXCEPTION 'PROBE FAIL: category counts'; END IF;

  -- ── hearts ──
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_love(%L, true)', _p1), 'MP-LOVE-001');
  PERFORM pg_temp.mp_as(_m);
  PERFORM public.mp_photo_love(_p1, true);
  _j := public.mp_photo_love(_p1, true);
  IF _j <> '{"loves": 1, "loved": true}' THEN RAISE EXCEPTION 'PROBE FAIL: a member counts twice'; END IF;
  SELECT x.loves, x.loved INTO _r FROM public.mp_shop_photo(_p1) x;
  IF _r.loves <> 1 OR NOT _r.loved THEN RAISE EXCEPTION 'PROBE FAIL: hearts on the photo'; END IF;
  SELECT array_agg(x.id) INTO _ids FROM public.mp_shop_photos(_sort => 'loved_month', _seller => _s) x;
  IF _ids IS DISTINCT FROM ARRAY[_p1] THEN RAISE EXCEPTION 'PROBE FAIL: loved this month'; END IF;
  IF public.mp_photo_love(_p1, false) ->> 'loves' <> '0' THEN RAISE EXCEPTION 'PROBE FAIL: a heart cannot be taken back'; END IF;
  UPDATE public.mp_page SET live = live || '{"who": {"hearts": "off"}}' WHERE id;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_love(%L, true)', _p1), 'MP-LOVE-002');
  UPDATE public.mp_page SET live = live - 'who' WHERE id;

  -- ── search ──
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'family TIGER', _seller => _s); IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: words in any order'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'tiger frog', _seller => _s); IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: every word must match'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => ' Probe  Cat ', _seller => _s); IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: words that mean the same'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'tiger probeblock', _seller => _s); IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: blocked words'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => '100%', _seller => _s); IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: %% is a wildcard'; END IF;
  PERFORM public.mp_search_note(w, false) FROM unnest(ARRAY['Probe Zebra', 'probe zebra', 'me@probe.test', '9876543210', 'probeblock x']) w;
  PERFORM pg_temp.mp_as(_a);
  SELECT string_agg(x.word || ':' || x.times || ':' || x.hits, ',') INTO _t FROM public.admin_mp_searches() x WHERE x.word LIKE '%probe%' OR x.word ~ '[0-9]{6}';
  IF _t IS DISTINCT FROM 'probe zebra:2:0' THEN RAISE EXCEPTION 'PROBE FAIL: the word log holds %', _t; END IF;
  SELECT array_agg(x.id ORDER BY x.o) INTO _ids FROM (SELECT z.id, z.total, row_number() OVER () AS o FROM public.mp_shop_by_picture('00000000000000fe', '{blue}', 'landscape', 60) z) x WHERE x.id IN (_p1, _p2, _p3);
  IF _ids[1] <> _p1 OR cardinality(_ids) <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: search with a picture'; END IF;
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_by_picture(''x'', ''{}'', NULL)', 'MP-SHOP-007');

  -- ── admin edit, bulk, hide ──
  PERFORM public.admin_mp_photo_edit(_p1, '{"title": "Probe new name", "tags": ["ProbeTiger", "probe8170"], "category": "bird", "pin": true}');
  SELECT p.title, p.tags, p.category, p.pin INTO _r FROM public.mp_photos p WHERE p.id = _p1;
  IF _r.title <> 'Probe new name' OR _r.category <> 'bird' OR NOT _r.pin OR NOT 'probetiger' = ANY (_r.tags) THEN RAISE EXCEPTION 'PROBE FAIL: admin edit'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_edit(%L, ''{"price_std": 1}'')', _p1), 'MP-EDIT-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_edit(%L, ''{"title": "x"}'')', _p1), 'MP-EDIT-007');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_edit(%L, ''{"category": "nosuch"}'')', _p1), 'MP-EDIT-005');
  _j := public.admin_mp_photos_bulk(ARRAY[_p2, _p3, gen_random_uuid()], '{"choice": true}');
  IF _j ->> 'done' <> '2' OR jsonb_array_length(_j -> 'failed') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: bulk %', _j ->> 'done'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_choice => true, _seller => _s); IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: editor''s choice'; END IF;
  PERFORM public.admin_mp_photo_edit(_p2, '{"hidden": true}');
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_seller => _s); IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: a hidden photo is in the shop'; END IF;
  PERFORM public.admin_mp_photo_edit(_p2, '{"hidden": false}');
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_seller => _s); IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: a hidden photo does not come back'; END IF;

  -- ── a price question ──
  _x := public.admin_mp_price_ask(_p2, _st[2], _st[3], NULL, NULL, 'Probe');
  IF (SELECT p.price_std FROM public.mp_photos p WHERE p.id = _p2) <> _st[1] THEN RAISE EXCEPTION 'PROBE FAIL: an admin changed a price'; END IF;
  PERFORM pg_temp.mp_as(_s);
  IF NOT EXISTS (SELECT 1 FROM public.mp_my_photos() x WHERE x.id = _p2 AND x.price_ask ->> 'id' = _x::text) THEN RAISE EXCEPTION 'PROBE FAIL: the photographer does not see the question'; END IF;
  PERFORM public.mp_price_answer(_x, true);
  IF (SELECT p.price_std FROM public.mp_photos p WHERE p.id = _p2) <> _st[2] THEN RAISE EXCEPTION 'PROBE FAIL: a yes does not change the price'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_price_answer(%L, true)', _x), 'MP-PRICE-001');

  -- ── own commission, buying off, licence words, sold ──
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_seller_set(%L, ''{"own_commission": 60}'')', _s), 'MP-SELLER-010');
  PERFORM public.admin_mp_seller_set(_s, '{"own_commission": 7, "star": true, "own_limit": 3}');
  PERFORM pg_temp.mp_as(_s);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_photo_start(''Probe'', NULL, ''{}'', %s, %s, false, false, true, ''image/jpeg'', 500000)', _st[1], _st[2]), 'limit of 3 photos');
  PERFORM pg_temp.mp_as(_m);
  UPDATE public.mp_page SET live = live || '{"who": {"buy": "off"}}' WHERE id;
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_order_place(%L, ''standard'', ''inr'')', _p1), 'MP-ORDER-009');
  UPDATE public.mp_page SET live = live - 'who' WHERE id;
  SELECT x.order_id INTO _o FROM public.mp_order_place(_p1, 'standard', 'inr') x;
  SELECT o.commission_pct, o.licence_words ->> 'name' INTO _pct, _t FROM public.mp_orders o WHERE o.id = _o;
  IF _pct <> 7 OR _t IS DISTINCT FROM 'Probe words' THEN RAISE EXCEPTION 'PROBE FAIL: commission % / licence words', _pct; END IF;
  IF (SELECT x.sold FROM public.mp_shop_photo(_p1) x) <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: an unpaid order counts as sold'; END IF;
  UPDATE public.mp_orders SET status = 'paid', paid_minor = shown_minor, fee_minor = 0, commission_minor = round(shown_minor * 0.07), photographer_minor = shown_minor - round(shown_minor * 0.07),
         gateway_order_id = 'order_probe8170', gateway_payment_id = 'pay_probe8170', licence_no = public.mp_licence_next(), paid_at = now(), hold_until = now() + interval '60 days' WHERE id = _o;
  IF (SELECT x.sold FROM public.mp_shop_photo(_p1) x) <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: a paid order is not counted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_my_purchases() x WHERE x.id = _o AND x.licence_words ->> 'name' = 'Probe words') THEN RAISE EXCEPTION 'PROBE FAIL: licence words in My purchases'; END IF;
  UPDATE public.mp_orders SET status = 'refunded', refunded_at = now(), refund_note = 'probe' WHERE id = _o;
  IF (SELECT x.sold FROM public.mp_shop_photo(_p1) x) <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a refund is still counted'; END IF;

  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_past_sale_add(%L, ''Probe Buyer'', current_date - 9, ''inr'', 50000, '''')', _p1), 'MP-PAST-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_past_sale_add(%L, ''Probe Buyer'', current_date + 9, ''inr'', 50000, ''PB-1'')', _p1), 'MP-PAST-003');
  _x := public.admin_mp_past_sale_add(_p1, 'Probe Buyer', current_date - 9, 'inr', 50000, 'PROBE-8170');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_past_sale_add(%L, ''Probe Buyer'', current_date - 9, ''inr'', 50000, ''probe-8170'')', _p2), 'MP-PAST-004');
  SELECT x.sold, x.orders_paid, x.orders_refunded, x.past_sales INTO _r FROM public.admin_mp_photos('live') x WHERE x.id = _p1;
  IF _r.sold <> 1 OR _r.orders_paid <> 1 OR _r.orders_refunded <> 1 OR _r.past_sales <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: how sold is counted'; END IF;
  PERFORM public.admin_mp_past_sale_remove(_x);
  IF (SELECT x.sold FROM public.mp_shop_photo(_p1) x) <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a removed past sale is still counted'; END IF;
  IF (SELECT count(*) FROM public.mp_audit x WHERE x.actor = _a AND x.at = now() AND x.action IN ('past_sale_add', 'past_sale_remove', 'photo_admin_edit', 'seller_set', 'price_ask')) < 8 THEN
    RAISE EXCEPTION 'PROBE FAIL: an admin change is not in the log'; END IF;
  IF jsonb_array_length(public.admin_mp_dashboard() -> 'days') <> 14 THEN RAISE EXCEPTION 'PROBE FAIL: dashboard'; END IF;
  IF (SELECT x.seller_id FROM public.mp_shop_people(1) x) IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: photographers'; END IF;

  RAISE NOTICE 'PROBE PASS: 8170 marketplace shop and admin tools';
END
$p$;

ROLLBACK;
