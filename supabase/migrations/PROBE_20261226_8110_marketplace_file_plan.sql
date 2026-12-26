-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261226_8110 marketplace file plan + full theft scan. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · grants: mp_preview_plan converter-only (member and anon refused); no API role reads mp_photos;
--   · a photo cannot reach review without a plan (MP-JOB-005); a plan for another size (MP-JOB-006), with a wrong claim
--     (MP-JOB-002) or of a wrong shape (CHECK) is refused; with a plan it reaches review and keeps it;
--   · 'metadata_unreadable' ends the photo as failed;
--   · the buyer's download claim carries the plan;
--   · the scan offers a member photo from 2020 and an entry's photo WITHOUT the hash made in the browser.
-- People, photos and the order are made inside this transaction and rolled back. Prints counts only.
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

CREATE FUNCTION pg_temp.mp_processing(_seller uuid, _token uuid) RETURNS uuid LANGUAGE plpgsql AS $f$
DECLARE _id uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.mp_photos (id, seller_id, status, title, price_std, price_ext, rights_confirmed_at, original_key,
                                original_mime, original_bytes, original_etag, uploaded_at, claim_token, claimed_at, attempts)
  VALUES (_id, _seller, 'processing', 'Probe 8110 photo', 199, 999, now(), 'market/orig/' || _seller || '/' || _id || '.jpg',
          'image/jpeg', 5000000, md5(_id::text), now(), _token, now(), 1);
  RETURN _id;
END
$f$;

DO $p$
DECLARE
  _k uuid; _m uuid; _b uuid; _ph uuid; _p2 uuid; _t uuid := gen_random_uuid(); _st text; _n bigint; _o uuid; _r record; _u uuid;
  _plan constant jsonb := '{"v":1,"size":5000000,"gps":true,"edits":[{"at":20,"cut":4,"fill":0,"w":"gps"}]}';
  _done constant text := 'SELECT public.mp_preview_done(%L, %L, 4000, 3000, repeat(''a'', 64), ''0123456789abcdef'', 1200, 900)';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.mp_preview_plan(uuid, uuid, jsonb)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8110 is not applied'; END IF;

  -- ── grants ──
  IF has_function_privilege('anon', 'public.mp_preview_plan(uuid, uuid, jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_preview_plan(uuid, uuid, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE')
     OR has_column_privilege('anon', 'public.mp_photos', 'file_plan', 'SELECT')
     OR has_column_privilege('authenticated', 'public.mp_photos', 'file_plan', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: grants are not as planned';
  END IF;

  -- ── people (stand-ins rolled back) ──
  SELECT v.user_id INTO _k FROM public.video_converter_accounts v LIMIT 1;
  IF _k IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: this lane has no worker account'; END IF;
  SELECT p.id INTO _m FROM public.profiles p
   WHERE p.id <> _k AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p
   WHERE p.id NOT IN (_k, _m) AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  IF _m IS NULL OR _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough members to test with'; END IF;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  VALUES (_m, 'approved', 'Probe Person', '123A', (SELECT agreement_version FROM public.mp_settings WHERE id), now(), true, now());

  _ph := pg_temp.mp_processing(_m, _t);
  _p2 := pg_temp.mp_processing(_m, _t);

  -- ── who may store a plan ──
  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_plan(%L, %L, %L)', _ph, _t, _plan), 'MP-JOB-001');
    PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_scan_claim(5)', 'MP-JOB-001');
  END LOOP;
  PERFORM pg_temp.mp_as(_k);

  -- ── no plan, no review ──
  PERFORM pg_temp.mp_expect(format(_done, _ph, _t), 'MP-JOB-005');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_plan(%L, %L, %L)', _ph, gen_random_uuid(), _plan), 'MP-JOB-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_plan(%L, %L, %L)', _ph, _t, jsonb_set(_plan, '{size}', '1')), 'MP-JOB-006');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_plan(%L, %L, %L)', _ph, _t, _plan - 'edits' || '{"edits":5}'::jsonb), 'mp_photos_file_plan_shape');
  PERFORM public.mp_preview_plan(_ph, _t, _plan);
  EXECUTE format(_done, _ph, _t) INTO _st;
  IF _st <> 'review' OR (SELECT file_plan FROM public.mp_photos WHERE id = _ph) IS DISTINCT FROM _plan THEN
    RAISE EXCEPTION 'PROBE FAIL: with a plan the photo is "%", or the plan is not kept', _st;
  END IF;
  _st := public.mp_preview_fail(_p2, _t, 'metadata_unreadable');   -- alone: a statement does not see its own changes
  IF _st <> 'failed'
     OR (SELECT fail_code FROM public.mp_photos WHERE id = _p2) IS DISTINCT FROM 'metadata_unreadable' THEN
    RAISE EXCEPTION 'PROBE FAIL: metadata_unreadable is not kept as the reason';
  END IF;

  -- ── the buyer's download carries it ──
  UPDATE public.mp_photos SET status = 'live', reviewed_at = now() WHERE id = _ph;
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, status,
                                gateway_order_id, gateway_payment_id, paid_minor, fee_minor, commission_minor, photographer_minor,
                                licence_no, paid_at, hold_until)
  VALUES (_b, _m, _ph, 'Probe 8110 photo', 'standard', 'inr', 19900, 10, 'paid', 'order_P8110A', 'pay_P8110A', 19900, 0, 1990, 17910,
          '50MM-2026-999999-ABCD', now(), now() + interval '7 days')
  RETURNING id INTO _o;
  PERFORM pg_temp.mp_as(_b);
  SELECT * INTO _r FROM public.mp_download_claim(_o, NULL, NULL);
  IF _r.file_plan IS DISTINCT FROM _plan OR _r.licence_no <> '50MM-2026-999999-ABCD' OR _r.original_etag IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: the download claim does not carry the plan'; END IF;
  PERFORM pg_temp.mp_as(_m);
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_download_claim(%L, NULL, NULL)', _o), 'MP-DL-005');

  -- ── the scan: old photos too, and no hash from a browser ──
  PERFORM pg_temp.mp_as(_k);
  IF pg_get_functiondef('public.mp_scan_claim(integer)'::regprocedure) ~ 'image_hash|30 days' THEN
    RAISE EXCEPTION 'PROBE FAIL: the scan still has its time limit or takes the browser''s hash'; END IF;
  SELECT count(*) INTO _n FROM public.mp_scan_claim(200) c WHERE c.phash IS NOT NULL;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: % offered photos carry a ready-made hash', _n; END IF;
  SELECT x.id INTO _u FROM public.portfolio_images x WHERE coalesce(x.thumbnail_url, x.image_url) ~ '^https://' LIMIT 1;
  IF _u IS NOT NULL THEN
    UPDATE public.portfolio_images SET created_at = '2020-01-01' WHERE id = _u;
    DELETE FROM public.mp_scans WHERE kind = 'gallery' AND item_id = _u;
    _st := 'not offered';
    FOR _n IN 1..150 LOOP                              -- newest first: mark what comes before it as seen (rolled back)
      SELECT CASE WHEN bool_or(c.item_id = _u) THEN 'offered' WHEN count(*) = 0 THEN 'queue empty' ELSE 'not offered' END INTO _st
        FROM public.mp_scan_claim(200) c;
      EXIT WHEN _st <> 'not offered';
      INSERT INTO public.mp_scans (kind, item_id, idx, fail_code)
      SELECT c.kind, c.item_id, c.idx, 'probe' FROM public.mp_scan_claim(200) c;
    END LOOP;
    IF _st <> 'offered' THEN RAISE EXCEPTION 'PROBE FAIL: a member photo from 2020 is never offered to the scan (%)', _st; END IF;
  END IF;

  RAISE NOTICE 'PROBE PASS 20261226_8110 (%): grants, no review without a plan, wrong plans refused, unreadable file refused, download carries the plan, scan has no time limit and no browser hash', current_setting('p32.lane');
END
$p$;

ROLLBACK;
