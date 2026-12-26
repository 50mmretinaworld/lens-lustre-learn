-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261226_8120 marketplace filters, similar photos, collections. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · grants: colours converter-only, collections written by admins only, no API role reads or writes the two new tables;
--   · shape follows the photo's size (4 shapes); colours: only known names, at most 3, stored once;
--   · mp_shop_photos: shape / colour / collection filters give exactly the right photos, a call with the 6 old
--     arguments still works, an unknown shape or colour is refused;
--   · similar photos: other photographers only, best match first, never the photo itself;
--   · collections: order and cover kept, a photo off sale leaves by itself and comes back, hidden = not found,
--     the address never changes when the name does, every admin change is in mp_audit.
-- People and photos are made inside this transaction and rolled back. Prints no member data.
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

CREATE FUNCTION pg_temp.mp_live(_seller uuid, _w integer, _h integer, _tags text[], _mins integer) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key,
                                original_mime, original_bytes, original_etag, original_sha256, phash, uploaded_at, width, height, preview_key,
                                preview_w, preview_h, ready_at, reviewed_at)
  VALUES (_id, _seller, 'live', 'Probe 8120 photo', _tags, 199, 999, now(), 'market/orig/' || _seller || '/' || _id || '.jpg',
          'image/jpeg', 5000000, md5(_id::text), encode(sha256(convert_to(_id::text, 'UTF8')), 'hex'), left(md5(_id::text), 16), now(), _w, _h, 'market/preview/' || _id || '.webp', 1200, 800, now(),
          now() - make_interval(mins => _mins));
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _k uuid; _a uuid; _m uuid; _s uuid; _p1 uuid; _p2 uuid; _p3 uuid; _p4 uuid; _c uuid; _c2 uuid; _ids uuid[]; _r record; _u uuid;
  _n bigint; _t text; _slug text; _open text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_collections') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8120 is not applied'; END IF;

  -- ── grants ──
  FOREACH _t IN ARRAY ARRAY['public.mp_colours_claim(integer)', 'public.mp_colours_save(uuid, text, text[])', 'public.admin_mp_collections()',
                            'public.admin_mp_collection_pick(text, integer, integer)',
                            'public.admin_mp_collection_save(uuid, text, text, uuid[], boolean)', 'public.admin_mp_collection_delete(uuid)'] LOOP
    IF has_function_privilege('anon', _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: grants of %', _t; END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text)',
                            'public.mp_shop_similar(uuid, integer)', 'public.mp_shop_collections(text, integer)'] LOOP
    IF NOT has_function_privilege('anon', _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: grants of %', _t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) g, unnest(ARRAY['public.mp_collections', 'public.mp_collection_photos']) t,
                           unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) x WHERE has_table_privilege(g, t, x))
     OR (SELECT count(*) FROM pg_class WHERE oid IN ('public.mp_collections'::regclass, 'public.mp_collection_photos'::regclass) AND relrowsecurity) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: the new tables are open to an API role'; END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'mp_shop_photos') <> 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: more than one mp_shop_photos'; END IF;

  -- ── people (stand-ins, rolled back) ──
  SELECT v.user_id INTO _k FROM public.video_converter_accounts v LIMIT 1;
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' AND r.user_id IS DISTINCT FROM _k LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE p.id NOT IN (_k, _a) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_k, _a, _m) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  IF _k IS NULL OR _a IS NULL OR _m IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT u, 'approved', 'Probe Person', '123A', (SELECT agreement_version FROM public.mp_settings WHERE id), now(), true, now()
    FROM unnest(ARRAY[_m, _s]) u;
  _p1 := pg_temp.mp_live(_m, 6000, 4000, ARRAY['probe8120', 'probesea'], 1);
  _p2 := pg_temp.mp_live(_s, 4000, 6000, ARRAY['probe8120', 'probesea'], 2);
  _p3 := pg_temp.mp_live(_s, 4000, 4100, ARRAY['probe8120'], 3);
  _p4 := pg_temp.mp_live(_m, 8000, 4000, ARRAY['probe8120'], 4);

  -- ── shape ──
  SELECT string_agg(p.shape, ',' ORDER BY p.reviewed_at DESC) INTO _t FROM public.mp_photos p WHERE p.id IN (_p1, _p2, _p3, _p4);
  IF _t <> 'landscape,portrait,square,panorama' THEN RAISE EXCEPTION 'PROBE FAIL: shapes are %', _t; END IF;

  -- ── colours: converter only, known names, once ──
  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_colours_claim(5)', 'MP-JOB-001');
    PERFORM pg_temp.mp_expect(format('SELECT public.mp_colours_save(%L, ''x'', ''{red}'')', _p1), 'MP-JOB-001');
    PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_collections()', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_collection_pick()', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(NULL, ''Probe'', NULL, ARRAY[%L]::uuid[])', _p1), 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_collection_delete(gen_random_uuid())', 'MP-ADMIN-001');
  END LOOP;
  PERFORM pg_temp.mp_as(_k);
  IF (SELECT count(*) FROM public.mp_colours_claim(200) c WHERE c.photo_id IN (_p1, _p2, _p3, _p4)) <> 4 THEN
    RAISE EXCEPTION 'PROBE FAIL: photos without colours are not offered'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_colours_save(%L, %L, ''{gold}'')', _p1, 'market/preview/' || _p1 || '.webp'), 'mp_photos_colours_known');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_colours_save(%L, %L, ''{red,blue,teal,pink}'')', _p1, 'market/preview/' || _p1 || '.webp'), 'mp_photos_colours_known');
  IF public.mp_colours_save(_p1, 'market/preview/other.webp', '{red}')
     OR NOT public.mp_colours_save(_p1, 'market/preview/' || _p1 || '.webp', '{blue,teal}')
     OR public.mp_colours_save(_p1, 'market/preview/' || _p1 || '.webp', '{red}')
     OR NOT public.mp_colours_save(_p2, 'market/preview/' || _p2 || '.webp', '{blue}')
     OR NOT public.mp_colours_save(_p3, 'market/preview/' || _p3 || '.webp', '{}') THEN
    RAISE EXCEPTION 'PROBE FAIL: colours are not stored exactly once for the right preview'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_colours_claim(200) c WHERE c.photo_id IN (_p1, _p2, _p3)) THEN
    RAISE EXCEPTION 'PROBE FAIL: a finished photo is offered again'; END IF;

  -- ── the shop, as the admin (the shop is always open for admins) ──
  PERFORM pg_temp.mp_as(_a);
  IF NOT public.mp_shop_open() THEN RAISE EXCEPTION 'PROBE FAIL: the shop is closed for an admin'; END IF;
  SELECT array_agg(x.id ORDER BY x.listed_at DESC) INTO _ids FROM public.mp_shop_photos(_q => NULL, _tag => 'probe8120', _seller => NULL, _sort => 'new', _limit => 24, _offset => 0) x;
  IF _ids IS DISTINCT FROM ARRAY[_p1, _p2, _p3, _p4] THEN RAISE EXCEPTION 'PROBE FAIL: the old 6-argument call'; END IF;
  SELECT array_agg(x.id) INTO _ids FROM public.mp_shop_photos(_tag => 'probe8120', _shape => 'portrait') x;
  IF _ids IS DISTINCT FROM ARRAY[_p2] THEN RAISE EXCEPTION 'PROBE FAIL: shape filter'; END IF;
  SELECT array_agg(x.id ORDER BY x.listed_at DESC) INTO _ids FROM public.mp_shop_photos(_tag => 'probe8120', _colour => 'blue') x;
  IF _ids IS DISTINCT FROM ARRAY[_p1, _p2] THEN RAISE EXCEPTION 'PROBE FAIL: colour filter'; END IF;
  SELECT array_agg(x.id) INTO _ids FROM public.mp_shop_photos(_tag => 'probe8120', _colour => 'blue', _shape => 'landscape') x;
  IF _ids IS DISTINCT FROM ARRAY[_p1] THEN RAISE EXCEPTION 'PROBE FAIL: shape and colour together'; END IF;
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_photos(_shape => ''round'')', 'MP-SHOP-004');
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_shop_photos(_colour => ''gold'')', 'MP-SHOP-005');

  -- ── similar: p1 (seller m) → p2 (2 tags, blue) before p3 (1 tag); p4 is the same photographer ──
  SELECT array_agg(x.id ORDER BY x.o) INTO _ids FROM (SELECT z.id, row_number() OVER () AS o FROM public.mp_shop_similar(_p1, 24) z) x WHERE x.id IN (_p1, _p2, _p3, _p4);
  IF _ids IS DISTINCT FROM ARRAY[_p2, _p3] THEN RAISE EXCEPTION 'PROBE FAIL: similar photos'; END IF;

  -- ── collections ──
  SELECT count(*) INTO _n FROM public.admin_mp_collection_pick('probe8120', 60) x WHERE x.id IN (_p1, _p2, _p3, _p4) AND x.total = 4;
  IF _n <> 4 THEN RAISE EXCEPTION 'PROBE FAIL: the picker offers % of 4', _n; END IF;
  _c  := public.admin_mp_collection_save(NULL, '  Probe   8120 Hours ', ' Sea and sky ', ARRAY[_p3, _p1, _p2]);
  _c2 := public.admin_mp_collection_save(NULL, 'Probe 8120 Hours', '', ARRAY[_p1]);
  SELECT slug INTO _slug FROM public.mp_collections WHERE id = _c;
  IF _slug <> 'probe-8120-hours' OR (SELECT slug FROM public.mp_collections WHERE id = _c2) <> 'probe-8120-hours-2' THEN
    RAISE EXCEPTION 'PROBE FAIL: addresses of collections'; END IF;
  SELECT * INTO _r FROM public.mp_shop_collections(_slug);
  IF _r.name <> 'Probe 8120 Hours' OR _r.blurb <> 'Sea and sky' OR _r.photos <> 3
     OR _r.covers IS DISTINCT FROM ARRAY['market/preview/' || _p3 || '.webp', 'market/preview/' || _p1 || '.webp', 'market/preview/' || _p2 || '.webp'] THEN
    RAISE EXCEPTION 'PROBE FAIL: the collection card'; END IF;
  SELECT array_agg(x.id ORDER BY x.o) INTO _ids FROM (SELECT z.id, row_number() OVER () AS o FROM public.mp_shop_photos(_collection => _slug) z) x;
  IF _ids IS DISTINCT FROM ARRAY[_p3, _p1, _p2] THEN RAISE EXCEPTION 'PROBE FAIL: the order inside a collection'; END IF;

  UPDATE public.mp_photos SET status = 'removed' WHERE id = _p3;
  SELECT * INTO _r FROM public.mp_shop_collections(_slug);
  IF _r.photos <> 2 OR _r.covers[1] <> 'market/preview/' || _p1 || '.webp' THEN RAISE EXCEPTION 'PROBE FAIL: a photo off sale stays in its collection'; END IF;
  IF public.admin_mp_collection_save(_c, 'Probe 8120 renamed', NULL, ARRAY[_p2, _p3], true) <> _c THEN RAISE EXCEPTION 'PROBE FAIL: edit'; END IF;
  UPDATE public.mp_photos SET status = 'live' WHERE id = _p3;
  SELECT * INTO _r FROM public.mp_shop_collections(_slug);
  IF _r.name <> 'Probe 8120 renamed' OR _r.photos <> 2 OR _r.blurb IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: after renaming, the old address does not open'; END IF;
  PERFORM public.admin_mp_collection_save(_c, 'Probe 8120 renamed', NULL, ARRAY[_p2, _p3], false);
  IF EXISTS (SELECT 1 FROM public.mp_shop_collections(_slug)) OR EXISTS (SELECT 1 FROM public.mp_shop_photos(_collection => _slug)) THEN
    RAISE EXCEPTION 'PROBE FAIL: a hidden collection can be opened'; END IF;

  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(NULL, ''P'', NULL, ARRAY[%L]::uuid[])', _p1), 'MP-COLL-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(NULL, ''Probe'', repeat(''x'', 201), ARRAY[%L]::uuid[])', _p1), 'MP-COLL-002');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_collection_save(NULL, ''Probe'', NULL, ARRAY[]::uuid[])', 'MP-COLL-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(NULL, ''Probe'', NULL, ARRAY[%L, %L]::uuid[])', _p1, _p1), 'MP-COLL-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(gen_random_uuid(), ''Probe'', NULL, ARRAY[%L]::uuid[])', _p1), 'MP-COLL-004');
  UPDATE public.mp_photos SET status = 'removed' WHERE id = _p4;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_save(NULL, ''Probe'', NULL, ARRAY[%L]::uuid[])', _p4), 'MP-COLL-005');
  PERFORM public.admin_mp_collection_delete(_c2);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_collection_delete(%L)', _c2), 'MP-COLL-004');
  IF (SELECT count(*) FROM public.mp_audit a WHERE a.actor = _a AND a.detail ->> 'collection' IN (_c::text, _c2::text)) <> 5 THEN
    RAISE EXCEPTION 'PROBE FAIL: an admin change is missing from the activity list'; END IF;

  RAISE NOTICE 'PROBE PASS 20261226_8120 (%): grants, 4 shapes, colours once and known, filters exact, old call works, similar from others only, collections ordered, self-cleaning, hidden closed, address fixed, audited', current_setting('p32.lane', true);
END
$p$;

ROLLBACK;
