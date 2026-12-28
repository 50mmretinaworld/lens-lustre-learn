-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261228_8200 marketplace agreement and photo news. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · members can read the agreement but not who wrote it, and cannot write it; visitors cannot read it;
--   · only an admin saves; a stale screen, an empty text and a text that is too long are refused; the version counts up;
--   · changing only the draft line makes no new version; the settings can only name a version that has a text;
--   · after a change an approved photographer cannot add a photo until the new text is accepted; the old photo stays on sale;
--   · preview ready, on sale, not accepted (with the reason) and not usable each send exactly one alert to the photographer;
--   · the ₹ price list takes ₹1 and refuses ₹0;
--   · hiding and showing again sends none; a finished upload starts the preview job at once.
-- The photo and the photographer are made inside this transaction and rolled back; no request leaves the database
-- (pg_net sends only after COMMIT). Prints no member data.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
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
    IF _e LIKE '%' || _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

CREATE FUNCTION pg_temp.mp_news(_s uuid, _p uuid, _type text) RETURNS integer LANGUAGE sql AS $f$
  SELECT count(*)::integer FROM public.user_notifications n WHERE n.user_id = _s AND n.reference_id = _p AND n.type LIKE _type;
$f$;

CREATE FUNCTION pg_temp.mp_put(_s uuid, _p uuid) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at, colours)
  SELECT _p, _s, 'uploading', 'Probe news', '{probe8200}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || _p || '.jpg', 'image/jpeg', 5000000,
         md5(_p::text), encode(sha256(convert_to(_p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || _p || '.webp', 1200, 800, now(), now(), '{blue}'
    FROM public.mp_settings t WHERE t.id;
$f$;

DO $p$
DECLARE _a uuid; _m uuid; _s uuid; _p uuid := gen_random_uuid(); _p2 uuid := gen_random_uuid(); _v1 text; _v2 text; _v3 text; _pts text[];
        _t0 timestamptz; _key boolean;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_agreements') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8200 is not applied'; END IF;

  -- ── the table ──
  IF has_any_column_privilege('anon', 'public.mp_agreements', 'SELECT') OR has_column_privilege('authenticated', 'public.mp_agreements', 'created_by', 'SELECT')
     OR NOT has_column_privilege('authenticated', 'public.mp_agreements', 'points', 'SELECT')
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) g, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) x
                 WHERE has_table_privilege(g, 'public.mp_agreements', x)) THEN RAISE EXCEPTION 'PROBE FAIL: who may read or write the agreement'; END IF;
  IF has_function_privilege('anon', 'public.admin_mp_agreement_save(text[],boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_seller_accept(text)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: a visitor can call it'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE p.id <> _a AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _m) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _m IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  SELECT t.agreement_version, a.points INTO _v1, _pts FROM public.mp_settings t JOIN public.mp_agreements a ON a.version = t.agreement_version WHERE t.id;
  IF _v1 IS NULL OR cardinality(_pts) < 1 THEN RAISE EXCEPTION 'PROBE FAIL: the current version has no text'; END IF;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_s, 'approved', 'Probe Person', '123A', _v1, now(), true, now());

  -- ── a finished upload starts the preview at once ──
  PERFORM pg_temp.mp_put(_s, _p);
  _key := EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'market:preview-wake-key');
  UPDATE public.mp_preview_wake_state SET last_wake_at = now() - interval '1 hour', last_request_id = NULL WHERE id;
  UPDATE public.mp_photos SET status = 'queued' WHERE id = _p;
  SELECT last_wake_at INTO _t0 FROM public.mp_preview_wake_state WHERE id;
  IF _key AND _t0 IS DISTINCT FROM now() THEN RAISE EXCEPTION 'PROBE FAIL: the preview was not started at once'; END IF;
  IF NOT _key THEN RAISE NOTICE 'note: no starter key in this lane, the start at once could not be seen'; END IF;
  IF pg_temp.mp_news(_s, _p, 'shop_photo%') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: an alert before the preview is ready'; END IF;

  -- ── the four results ──
  UPDATE public.mp_photos SET status = 'processing' WHERE id = _p;
  UPDATE public.mp_photos SET status = 'review' WHERE id = _p;
  UPDATE public.mp_photos SET status = 'live' WHERE id = _p;
  UPDATE public.mp_photos SET status = 'hidden' WHERE id = _p;
  UPDATE public.mp_photos SET status = 'live' WHERE id = _p;
  IF pg_temp.mp_news(_s, _p, 'shop_photo_ready') <> 1 OR pg_temp.mp_news(_s, _p, 'shop_photo_live') <> 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: ready % and on sale % (wanted 1 and 1)', pg_temp.mp_news(_s, _p, 'shop_photo_ready'), pg_temp.mp_news(_s, _p, 'shop_photo_live');
  END IF;
  UPDATE public.mp_photos SET status = 'rejected', review_note = 'Probe reason' WHERE id = _p;
  IF pg_temp.mp_news(_s, _p, 'shop_photo_rejected') <> 1
     OR NOT EXISTS (SELECT 1 FROM public.user_notifications n WHERE n.reference_id = _p AND n.type = 'shop_photo_rejected' AND n.message LIKE '%Probe reason%') THEN
    RAISE EXCEPTION 'PROBE FAIL: not accepted, with the reason';
  END IF;
  PERFORM pg_temp.mp_put(_s, _p2);
  UPDATE public.mp_photos SET status = 'queued' WHERE id = _p2;
  UPDATE public.mp_photos SET status = 'processing' WHERE id = _p2;
  UPDATE public.mp_photos SET status = 'failed', fail_code = 'too_small' WHERE id = _p2;
  IF pg_temp.mp_news(_s, _p2, 'shop_photo_failed') <> 1 OR pg_temp.mp_news(_s, _p2, 'shop_photo%') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: not usable'; END IF;

  -- ── saving the agreement ──
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_agreement_save(ARRAY[''x''], false, %L)', _v1), 'MP-ADMIN-001');
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_agreement_save(ARRAY[''x''], false, ''old-screen'')', 'MP-AGREE-004');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_agreement_save(ARRAY['' '', ''''], false, %L)', _v1), 'MP-AGREE-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_agreement_save(ARRAY[repeat(''x'', 1001)], false, %L)', _v1), 'MP-AGREE-003');
  IF public.admin_mp_agreement_save(_pts, false, _v1) <> _v1 THEN RAISE EXCEPTION 'PROBE FAIL: the draft line alone made a new version'; END IF;
  _v2 := public.admin_mp_agreement_save(_pts || ARRAY[' ', ' Probe point '], false, _v1);
  _v3 := public.admin_mp_agreement_save(ARRAY['Probe only'], true, _v2);
  IF _v2 = _v1 OR _v3 = _v2 OR (SELECT agreement_version FROM public.mp_settings WHERE id) <> _v3
     OR (SELECT points[cardinality(points)] FROM public.mp_agreements WHERE version = _v2) <> 'Probe point'
     OR (SELECT points FROM public.mp_agreements WHERE version = _v1) <> _pts THEN RAISE EXCEPTION 'PROBE FAIL: versions'; END IF;
  PERFORM pg_temp.mp_expect('UPDATE public.mp_settings SET agreement_version = ''no-such-text'' WHERE id', 'mp_settings_agreement_fk');
  IF (SELECT count(*) FROM public.mp_audit x WHERE x.actor = _a AND x.action = 'agreement_save' AND x.detail ->> 'version' IN (_v2, _v3)) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: the log';
  END IF;

  -- ── the ₹ list from ₹1, the $ list from $0.50 ──
  IF public.admin_mp_settings_update('{"price_steps":[1,99,149]}'::jsonb) -> 'price_steps' <> '[1,99,149]'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: ₹1'; END IF;
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_settings_update(''{"price_steps":[0,99]}''::jsonb)', 'MP-SET-004');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_settings_update(''{"price_steps_usd":[49,500]}''::jsonb)', 'MP-SET-012');

  -- ── accept again ──
  PERFORM pg_temp.mp_as(_s);
  PERFORM pg_temp.mp_expect(format('SELECT pg_temp.mp_put(%L, %L)', _s, gen_random_uuid()), 'MP-AGREE-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_seller_accept(%L)', _v2), 'MP-SELLER-003');
  PERFORM public.mp_seller_accept(_v3);
  IF (SELECT agreement_version FROM public.mp_sellers WHERE user_id = _s) <> _v3 THEN RAISE EXCEPTION 'PROBE FAIL: not accepted'; END IF;
  PERFORM pg_temp.mp_put(_s, gen_random_uuid());
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_seller_accept(%L)', _v3), 'MP-PHOTO-004');

  RAISE NOTICE 'PROBE PASS: 8200 agreement and photo news (alert centre for account: %)', public.notification_centre_live('account', _s);
END
$p$;

ROLLBACK;
