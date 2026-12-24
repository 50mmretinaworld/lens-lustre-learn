-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8020 marketplace shop. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · shop functions callable by anon + members, the internal gate by no one; no shop function returns a private
--     column; mp_photos still not readable directly by anon;
--   · switch Off: a visitor and an ordinary member get MP-SHOP-001 from every shop read; an admin still sees it;
--   · switch Everyone: a visitor (database role anon) sees exactly the live photos of approved sellers in good
--     standing — not a photo under review, not a suspended account's photo, not a suspended seller's photo;
--   · sort by price both ways, tag filter, search (with % taken literally), one photo, seller header, tags.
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

-- a live (or other status) photo row for a test seller; keys and hashes are made up and never served
CREATE FUNCTION pg_temp.mp_photo(_seller uuid, _status text, _title text, _tags text[], _std int, _ext int, _age int)
RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, description, tags, price_std, price_ext, rights_confirmed_at,
                                original_key, original_mime, original_bytes, original_sha256, width, height,
                                preview_key, preview_w, preview_h, phash, reviewed_at, ready_at)
  VALUES (_id, _seller, _status, _title, 'probe description', _tags, _std, _ext, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000,
          encode(sha256(_id::text::bytea), 'hex'), 4000, 3000,
          'market/preview/' || _id || '.webp', 1200, 900, substr(md5(_id::text), 1, 16),
          now() - make_interval(mins => _age), now() - make_interval(mins => _age));
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _m uuid; _x uuid; _y uuid; _a uuid; _ver text;
  _pa uuid; _pb uuid; _pc uuid; _pd uuid; _pe uuid;
  _n bigint; _first uuid; _r record; _tag text := 'probetag' || substr(md5(random()::text), 1, 6);
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.mp_shop_photos(text, text, uuid, text, integer, integer)') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_shop_photos missing (8020 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF NOT has_function_privilege('anon', 'public.mp_shop_photos(text, text, uuid, text, integer, integer)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_photo(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_seller(text)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_tags(integer)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_shop_open()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_shop_photos(text, text, uuid, text, integer, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: a shop read is not callable by visitors/members';
  END IF;
  IF has_function_privilege('anon', 'public.mp_shop_require_open()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_shop_require_open()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.mp_photos', 'SELECT')
     OR has_table_privilege('anon', 'public.mp_sellers', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: reachable beyond the plan';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_shop\_%'
                AND EXISTS (SELECT 1 FROM unnest(coalesce(p.proargnames, '{}')) a
                             WHERE a IN ('original_key', 'original_sha256', 'phash', 'legal_name', 'pan_last4', 'original_etag'))) THEN
    RAISE EXCEPTION 'PROBE FAIL: a shop function returns a private column';
  END IF;
  IF to_regclass('public.mp_photos_live_idx') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: live index missing';
  END IF;

  -- ── people + test shop (rolled back) ────────────────────
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _x FROM public.profiles p
   WHERE p.id <> _m AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  SELECT p.id INTO _y FROM public.profiles p
   WHERE p.id NOT IN (_m, _x) AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL OR _x IS NULL OR _y IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need three ordinary members'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id NOT IN (_m, _x, _y) AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id NOT IN (_m, _x, _y) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;

  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved',  'Probe One',   '123A', _ver, now(), true, now()),
         (_x, 'approved',  'Probe Two',   '123B', _ver, now(), true, now()),   -- account will be suspended
         (_y, 'suspended', 'Probe Three', '123C', _ver, now(), true, now());   -- seller suspended
  _pa := pg_temp.mp_photo(_m, 'live',   'Probe shop alpha', ARRAY['street'],      499, 1999, 5);
  _pb := pg_temp.mp_photo(_m, 'live',   'Probe shop beta',  ARRAY[_tag, 'dusk'],  199,  999, 10);
  _pc := pg_temp.mp_photo(_m, 'review', 'Probe shop gamma', ARRAY[_tag],          299,  999, 1);
  _pd := pg_temp.mp_photo(_x, 'live',   'Probe shop delta', ARRAY[_tag],          299,  999, 1);
  _pe := pg_temp.mp_photo(_y, 'live',   'Probe shop eps',   ARRAY[_tag],          299,  999, 1);
  PERFORM pg_temp.mp_as(_a);   -- a profile guard may allow suspension only by an admin
  UPDATE public.profiles SET is_suspended = true WHERE id = _x;

  -- ── switch Off ──────────────────────────────────────────
  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'marketplace';
  IF NOT FOUND THEN RAISE EXCEPTION 'PROBE FAIL: no marketplace switch row'; END IF;
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_shop_open() THEN RAISE EXCEPTION 'PROBE FAIL: closed shop open for a visitor'; END IF;
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_photos()', 'MP-SHOP-001');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_shop_photo(%L)', _pa), 'MP-SHOP-001');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_shop_seller(%L)', _m), 'MP-SHOP-001');
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_tags()', 'MP-SHOP-001');
  PERFORM pg_temp.mp_as(_y);
  IF public.mp_shop_open() THEN RAISE EXCEPTION 'PROBE FAIL: closed shop open for a member'; END IF;
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_photos()', 'MP-SHOP-001');
  PERFORM pg_temp.mp_as(_a);
  IF NOT public.mp_shop_open() THEN RAISE EXCEPTION 'PROBE FAIL: admin cannot check the closed shop'; END IF;

  -- ── switch Everyone, as a visitor with the anon database role ──
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  PERFORM pg_temp.mp_as(NULL);
  EXECUTE 'SET LOCAL ROLE anon';
  IF NOT public.mp_shop_open() THEN RAISE EXCEPTION 'PROBE FAIL: open shop closed for a visitor'; END IF;

  SELECT count(*) INTO _n FROM public.mp_shop_photos(_seller => _m);
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: seller list has % photos (want 2 live, not the one in review)', _n; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_tag => _tag, _limit => 60);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: tag list has % (want 1 — review, suspended account and suspended seller hidden)', _n; END IF;
  SELECT x.id INTO _first FROM public.mp_shop_photos(_seller => _m, _sort => 'price_low') x LIMIT 1;
  IF _first <> _pb THEN RAISE EXCEPTION 'PROBE FAIL: price_low order'; END IF;
  SELECT x.id INTO _first FROM public.mp_shop_photos(_seller => _m, _sort => 'price_high') x LIMIT 1;
  IF _first <> _pa THEN RAISE EXCEPTION 'PROBE FAIL: price_high order'; END IF;
  SELECT x.id INTO _first FROM public.mp_shop_photos(_seller => _m) x LIMIT 1;
  IF _first <> _pa THEN RAISE EXCEPTION 'PROBE FAIL: newest-first order'; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'shop ALPHA', _seller => _m);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: search found % (want 1)', _n; END IF;
  SELECT count(*) INTO _n FROM public.mp_shop_photos(_q => 'Probe%alpha', _seller => _m);
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: %% in a search was treated as a wildcard'; END IF;
  SELECT x.total INTO _n FROM public.mp_shop_photos(_seller => _m, _limit => 1) x;
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: total is % (want 2)', _n; END IF;

  SELECT * INTO _r FROM public.mp_shop_photo(_pa);
  IF _r.id IS DISTINCT FROM _pa OR _r.file_type <> 'JPEG' OR _r.width <> 4000 OR _r.preview_key IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: one-photo read';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_shop_photo(_pc)) OR EXISTS (SELECT 1 FROM public.mp_shop_photo(_pd))
     OR EXISTS (SELECT 1 FROM public.mp_shop_photo(_pe)) THEN
    RAISE EXCEPTION 'PROBE FAIL: a hidden photo opens by its id';
  END IF;

  SELECT * INTO _r FROM public.mp_shop_seller(_m::text);
  IF _r.seller_id IS DISTINCT FROM _m OR _r.photo_count <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: seller header'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_shop_seller(_x::text)) OR EXISTS (SELECT 1 FROM public.mp_shop_seller(_y::text))
     OR EXISTS (SELECT 1 FROM public.mp_shop_seller('')) THEN
    RAISE EXCEPTION 'PROBE FAIL: a hidden seller has a shop page';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_shop_tags(50) t WHERE t.tag = 'dusk') THEN
    RAISE EXCEPTION 'PROBE FAIL: tags list';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_shop_tags(50) t WHERE t.tag = _tag AND t.photos <> 1) THEN
    RAISE EXCEPTION 'PROBE FAIL: tag count includes hidden photos';
  END IF;

  BEGIN
    PERFORM 1 FROM public.mp_photos LIMIT 1;
    RAISE EXCEPTION 'PROBE FAIL: visitor read mp_photos directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_photos(_sort => ''random'')', 'MP-SHOP-002');

  RAISE NOTICE 'PROBE PASS: structure, switch off/admin, visitor list (live + approved + good standing only), sort, tag, search, one photo, seller, tags';
END
$p$;

ROLLBACK;
