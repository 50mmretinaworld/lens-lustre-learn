-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8070 marketplace theft / reports / licence check. WRITES NOTHING (one transaction, ROLLBACK).
-- FAILS before apply.
-- PASS =
--   · structure: tables closed to members; internal match function closed; trigger on mp_photos; distance rule;
--   · scan: only the converter claims; a member's post photos are handed out (with url); done stores each once;
--     a copy (1 bit off) of a photo on sale is FLAGGED, a different photo is not; the seller's own post is not;
--     bad items refused;
--   · trigger: a photo getting its hash is compared with photos already scanned (flag);
--   · admin: list admins only, decide needs a note, decision recorded + audited;
--   · reports: sign-in, checks (kind, text, address, licence form, a target), 5 a day, own list, admin decide;
--   · licence check: right number + photo → valid; wrong photo → nothing; refunded → not valid.
-- Test people, photos, posts and orders are made inside this transaction and rolled back. Prints counts only.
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

CREATE FUNCTION pg_temp.mp_photo(_seller uuid, _status text, _phash text) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext,
                                rights_confirmed_at, original_key, original_mime, original_bytes, original_sha256,
                                width, height, preview_key, preview_w, preview_h, phash, reviewed_at, ready_at)
  VALUES (_id, _seller, _status, 'Probe theft photo', '{}', 199, 999, now(),
          'market/orig/' || _seller || '/' || _id || '.jpg', 'image/jpeg', 5000000, encode(sha256(_id::text::bytea), 'hex'),
          4000, 3000, 'market/preview/' || _id || '.webp', 1200, 900, _phash, now(), now());
  RETURN _id;
END
$f$;

CREATE FUNCTION pg_temp.post(_user uuid, _urls text[]) RETURNS uuid LANGUAGE sql AS $f$
  INSERT INTO public.posts (user_id, content, privacy, categories, image_urls)
  VALUES (_user, 'probe 8070', 'public', '{}'::text[], _urls) RETURNING id;
$f$;

DO $p$
DECLARE
  _m uuid; _u uuid; _b uuid; _c uuid; _a uuid; _ver text;
  _ph uuid; _ph2 uuid; _pp uuid; _pown uuid; _o uuid; _f uuid; _rep uuid;
  _r record; _n int; _i int; _lic text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.mp_theft_flags') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_theft_flags missing (8070 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF has_table_privilege('authenticated', 'public.mp_scans', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_theft_flags', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_reports', 'INSERT') OR has_table_privilege('anon', 'public.mp_reports', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: theft / report tables reachable by members';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_theft_match(text, uuid, smallint, uuid, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_report_submit(text, uuid, text, text, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('anon', 'public.mp_licence_check(text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: function grants not as planned';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'mp_photos_theft' AND tgrelid = 'public.mp_photos'::regclass) THEN
    RAISE EXCEPTION 'PROBE FAIL: theft trigger missing';
  END IF;
  IF public.mp_phash_distance('f0f0f0f0f0f0f0f0', 'f0f0f0f0f0f0f0f1') <> 1
     OR public.mp_phash_distance('f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f') <> 64 THEN
    RAISE EXCEPTION 'PROBE FAIL: hash distance';
  END IF;

  -- ── people (stand-ins rolled back): seller, uploader, buyer, converter, admin ──
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  SELECT p.id INTO _u FROM public.profiles p
   WHERE p.id <> _m AND NOT p.is_suspended
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id NOT IN (_m, _u) AND NOT p.is_suspended
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
  IF _m IS NULL OR _u IS NULL OR _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need three ordinary members'; END IF;
  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id NOT IN (_m, _u, _b) AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id NOT IN (_m, _u, _b) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;
  SELECT v.user_id INTO _c FROM public.video_converter_accounts v WHERE v.user_id NOT IN (_m, _u, _b, _a) LIMIT 1;
  IF _c IS NULL THEN
    SELECT p.id INTO _c FROM public.profiles p
     WHERE p.id NOT IN (_m, _u, _b, _a) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.video_converter_accounts (user_id, note) VALUES (_c, 'probe stand-in');
    RAISE NOTICE 'PROBE: stand-in converter (rolled back)';
  END IF;

  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Seller', '123A', _ver, now(), true, now());
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  _ph := pg_temp.mp_photo(_m, 'live', 'f0f0f0f0f0f0f0f0');

  -- ── scan ────────────────────────────────────────────────
  _pp := pg_temp.post(_u, ARRAY['https://example.invalid/probe-a.webp', 'https://example.invalid/probe-b.webp']);
  _pown := pg_temp.post(_m, ARRAY['https://example.invalid/probe-own.webp']);
  PERFORM pg_temp.mp_as(_u);
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_scan_claim(10)', 'MP-JOB-001');
  PERFORM pg_temp.mp_as(_c);
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_scan_claim(0)', 'MP-SCAN-001');
  SELECT count(*) INTO _n FROM public.mp_scan_claim(200) x
   WHERE (x.item_id = _pp AND x.kind = 'post' AND x.url LIKE 'https://example.invalid/probe-%') OR x.item_id = _pown;
  IF _n <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: claim did not hand out the new post photos (%)', _n; END IF;

  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_scan_done(''[{"kind":"post","item_id":"x","idx":0,"phash":"f0f0f0f0f0f0f0f1"}]'')', 'MP-SCAN-003');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_scan_done(%L)',
    jsonb_build_array(jsonb_build_object('kind', 'post', 'item_id', _pp, 'idx', 0, 'phash', 'f0f0f0f0f0f0f0f1', 'fail', 'x_y'))), 'MP-SCAN-003');
  SELECT * INTO _r FROM public.mp_scan_done(jsonb_build_array(
    jsonb_build_object('kind', 'post', 'item_id', _pp, 'idx', 0, 'phash', 'f0f0f0f0f0f0f0f1'),     -- a copy: 1 bit off
    jsonb_build_object('kind', 'post', 'item_id', _pp, 'idx', 1, 'phash', '0f0f0f0f0f0f0f0f'),     -- another photo
    jsonb_build_object('kind', 'post', 'item_id', _pown, 'idx', 0, 'phash', 'f0f0f0f0f0f0f0f0')));  -- the seller's own
  IF _r.stored <> 3 OR _r.flagged <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: done stored % flagged % (want 3 / 1)', _r.stored, _r.flagged; END IF;
  SELECT * INTO _r FROM public.mp_scan_done(jsonb_build_array(jsonb_build_object('kind', 'post', 'item_id', _pp, 'idx', 0, 'phash', 'f0f0f0f0f0f0f0f1')));
  IF _r.stored <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: the same photo was stored twice'; END IF;
  SELECT count(*) INTO _n FROM public.mp_scan_claim(200) x WHERE x.item_id IN (_pp, _pown);
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: scanned photos handed out again'; END IF;
  IF (SELECT uploader FROM public.mp_theft_flags WHERE photo_id = _ph AND item_id = _pp) IS DISTINCT FROM _u
     OR EXISTS (SELECT 1 FROM public.mp_theft_flags WHERE item_id = _pown) THEN
    RAISE EXCEPTION 'PROBE FAIL: flag has the wrong uploader, or the seller''s own post was flagged';
  END IF;

  -- ── trigger: a new photo is compared with what was already scanned ──
  _ph2 := pg_temp.mp_photo(_m, 'review', NULL);
  UPDATE public.mp_photos SET phash = '0f0f0f0f0f0f0f0e' WHERE id = _ph2;
  IF NOT EXISTS (SELECT 1 FROM public.mp_theft_flags WHERE photo_id = _ph2 AND item_id = _pp AND idx = 1 AND distance = 1) THEN
    RAISE EXCEPTION 'PROBE FAIL: the trigger did not flag the earlier copy';
  END IF;

  -- ── admin ───────────────────────────────────────────────
  PERFORM pg_temp.mp_as(_u);
  PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_theft_flags()', 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  SELECT count(*) INTO _n FROM public.admin_mp_theft_flags('open') x
   WHERE x.photo_id IN (_ph, _ph2) AND x.uploader = _u AND x.found_url LIKE 'https://example.invalid/probe-%';
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: admin list shows % of 2 flags', _n; END IF;
  SELECT id INTO _f FROM public.mp_theft_flags WHERE photo_id = _ph AND item_id = _pp;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_theft_decide(%L, ''confirmed'', '' '')', _f), 'MP-THEFT-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_theft_decide(%L, ''open'', ''x y z'')', _f), 'MP-THEFT-002');
  PERFORM public.admin_mp_theft_decide(_f, 'confirmed', 'probe: same photo, post hidden');
  IF (SELECT status FROM public.mp_theft_flags WHERE id = _f) <> 'confirmed'
     OR NOT EXISTS (SELECT 1 FROM public.mp_audit WHERE action = 'theft_confirmed' AND detail ->> 'flag' = _f::text) THEN
    RAISE EXCEPTION 'PROBE FAIL: decision not recorded';
  END IF;

  -- ── reports ─────────────────────────────────────────────
  PERFORM pg_temp.mp_as(NULL);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', %L, NULL, NULL, %L, NULL)', _ph, repeat('x', 30)), 'MP-REPORT-001');
  PERFORM pg_temp.mp_as(_u);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''nope'', %L, NULL, NULL, %L, NULL)', _ph, repeat('x', 30)), 'MP-REPORT-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', %L, NULL, NULL, ''too short'', NULL)', _ph), 'MP-REPORT-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', NULL, NULL, ''ftp://x'', %L, NULL)', repeat('x', 30)), 'MP-REPORT-004');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', NULL, ''LIC-1'', NULL, %L, NULL)', repeat('x', 30)), 'MP-REPORT-005');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', NULL, NULL, NULL, %L, NULL)', repeat('x', 30)), 'MP-REPORT-008');
  _rep := public.mp_report_submit('stolen_elsewhere', _ph, NULL, 'https://example.invalid/stolen', 'Probe: this photo is used on another site without a licence.', 'probe@example.invalid');
  FOR _i IN 1..4 LOOP
    PERFORM public.mp_report_submit('other', _ph, NULL, NULL, 'Probe report number ' || _i || ' for the daily limit.', NULL);
  END LOOP;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_report_submit(''other'', %L, NULL, NULL, %L, NULL)', _ph, repeat('x', 30)), 'MP-REPORT-009');
  SELECT count(*) INTO _n FROM public.mp_my_reports() x WHERE x.photo_id = _ph;
  IF _n <> 5 THEN RAISE EXCEPTION 'PROBE FAIL: own report list shows %', _n; END IF;
  PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_reports()', 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  IF NOT EXISTS (SELECT 1 FROM public.admin_mp_reports('new') x WHERE x.id = _rep AND x.reporter = _u AND x.photo_title = 'Probe theft photo') THEN
    RAISE EXCEPTION 'PROBE FAIL: admin report list';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_report_decide(%L, ''actioned'', '''')', _rep), 'MP-REPORT-012');
  PERFORM public.admin_mp_report_decide(_rep, 'actioned', 'probe: photo removed from sale');
  IF (SELECT status FROM public.mp_reports WHERE id = _rep) <> 'actioned' THEN RAISE EXCEPTION 'PROBE FAIL: report decision'; END IF;

  -- ── licence check ───────────────────────────────────────
  PERFORM pg_temp.mp_as(_b);
  SELECT x.order_id INTO _o FROM public.mp_order_place(_ph, 'standard', 'inr') x;
  PERFORM public.mp_order_attach(_o, 'order_PROBE8070');
  SELECT x.licence_no INTO _lic FROM public.mp_order_paid(_o, 'order_PROBE8070', 'pay_PROBE8070', 19900, 470, 72) x;
  PERFORM pg_temp.mp_as(NULL);
  SELECT * INTO _r FROM public.mp_licence_check(lower(_lic), _ph);
  IF _r.licence_no IS DISTINCT FROM _lic OR NOT _r.valid OR _r.licence <> 'standard' THEN RAISE EXCEPTION 'PROBE FAIL: licence check of a real licence'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_licence_check(_lic, _ph2)) THEN RAISE EXCEPTION 'PROBE FAIL: licence matched another photo'; END IF;
  PERFORM pg_temp.mp_as(_a);
  PERFORM public.admin_mp_order_refund(_o, 'probe refund');
  IF (SELECT valid FROM public.mp_licence_check(_lic, _ph)) THEN RAISE EXCEPTION 'PROBE FAIL: a refunded licence still shows valid'; END IF;

  RAISE NOTICE 'PROBE PASS: structure, scan claim/done (copy flagged, other + own not, once only), trigger, admin flags + decide, reports x6 refusals + 5/day + decide, licence check valid/other photo/refunded';
END
$p$;

ROLLBACK;
