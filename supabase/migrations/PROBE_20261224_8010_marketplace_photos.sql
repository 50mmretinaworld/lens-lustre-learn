-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8010 marketplace photos. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · mp_photos has RLS and no direct access for anon/authenticated; helper functions not callable by members;
--   · seller path: switch Off refused; not-approved refused; bad price / Extended ≤ Standard / no rights / wrong
--     type / too big refused; a good start gives a private market/orig/<seller>/<photo>.jpg key; upload → queued;
--   · a member cannot claim preview jobs, cannot read mp_photos, cannot use admin functions;
--   · preview worker (converter account): claim → wrong token refused → bad sizes refused → done → 'review';
--     a 1500 px photo → 'failed' too_small; the same file twice → dup_of set;
--   · admin: reject needs a reason; approve → live; reject → seller edits → back to review;
--   · seller removes a photo → gone from their list; audit rows written.
-- Uses one ordinary member, an admin and the converter account (stand-ins inside this transaction if a lane has
-- none — ROLLBACK undoes them). Prints counts only — no member data.
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

CREATE FUNCTION pg_temp.mp_as(_u uuid) RETURNS void LANGUAGE sql AS $f$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _u, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _u::text, true);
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

DO $p$
DECLARE
  _m uuid; _a uuid; _c uuid; _id uuid; _id2 uuid; _id3 uuid; _key text; _tok uuid; _st text; _n int; _r record;
  _ver text;
  _good constant text := $q$SELECT * FROM public.mp_photo_start('Probe photo', 'desc', ARRAY['Street',' street ','dusk'], 499, 1999, false, false, true, 'image/jpeg', 5000000)$q$;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.mp_photos') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_photos missing (8010 not applied)';
  END IF;

  -- ── structure ───────────────────────────────────────────
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mp_photos'::regclass) THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_photos has RLS off';
  END IF;
  IF has_table_privilege('authenticated', 'public.mp_photos', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_photos', 'INSERT')
     OR has_table_privilege('authenticated', 'public.mp_photos', 'UPDATE') OR has_table_privilege('authenticated', 'public.mp_photos', 'DELETE')
     OR has_table_privilege('anon', 'public.mp_photos', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_photos reachable directly';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_require_seller()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_require_converter()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_check_details(text, text, text[], integer, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_photo_start(text, text, text[], integer, integer, boolean, boolean, boolean, text, bigint)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_preview_claim()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_photo_decide(uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: a marketplace photo function is callable beyond the plan';
  END IF;

  -- ── people (stand-ins are rolled back) ──────────────────
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT p.is_suspended
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.video_converter_accounts v WHERE v.user_id = p.id)
     AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id)
   ORDER BY p.last_active_at DESC NULLS LAST LIMIT 1;
  IF _m IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: no ordinary member to test with'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r
   WHERE r.role::text = 'admin' AND r.user_id <> _m AND public.has_role(r.user_id, 'admin'::public.app_role) LIMIT 1;
  IF _a IS NULL THEN
    SELECT p.id INTO _a FROM public.profiles p
     WHERE p.id <> _m AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.user_roles (user_id, role) VALUES (_a, 'admin');
    RAISE NOTICE 'PROBE: stand-in admin (rolled back)';
  END IF;

  SELECT v.user_id INTO _c FROM public.video_converter_accounts v WHERE v.user_id NOT IN (_m, _a) LIMIT 1;
  IF _c IS NULL THEN
    SELECT p.id INTO _c FROM public.profiles p
     WHERE p.id NOT IN (_m, _a) AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p.id) LIMIT 1;
    INSERT INTO public.video_converter_accounts (user_id, note) VALUES (_c, 'probe stand-in');
    RAISE NOTICE 'PROBE: stand-in converter (rolled back)';
  END IF;
  -- other queued photos would make the claim pick something else: park them for this transaction
  UPDATE public.mp_photos SET status = 'failed', fail_code = 'timeout' WHERE status IN ('queued', 'processing');

  -- ── seller path ─────────────────────────────────────────
  PERFORM pg_temp.mp_as(_m);
  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'marketplace';
  PERFORM pg_temp.mp_expect(_good, 'MP-PHOTO-003');
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  PERFORM pg_temp.mp_expect(_good, 'MP-PHOTO-004');                       -- not a seller yet

  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked)
  VALUES (_m, 'approved', 'Probe Person', '123A', _ver, now(), true);

  PERFORM pg_temp.mp_expect(replace(_good, '499, 1999', '500, 1999'), 'MP-PHOTO-013');
  PERFORM pg_temp.mp_expect(replace(_good, '499, 1999', '1999, 499'), 'MP-PHOTO-014');
  PERFORM pg_temp.mp_expect(replace(_good, 'false, false, true', 'false, false, false'), 'MP-PHOTO-020');
  PERFORM pg_temp.mp_expect(replace(_good, 'image/jpeg', 'image/gif'), 'MP-PHOTO-021');
  PERFORM pg_temp.mp_expect(replace(_good, '5000000', '999999999'), 'MP-PHOTO-022');
  PERFORM pg_temp.mp_expect(replace(_good, 'Probe photo', 'x'), 'MP-PHOTO-010');

  EXECUTE _good INTO _id, _key;
  IF _key <> 'market/orig/' || _m::text || '/' || _id::text || '.jpg' THEN
    RAISE EXCEPTION 'PROBE FAIL: original key has the wrong shape';
  END IF;
  IF (SELECT tags FROM public.mp_photos WHERE id = _id) <> ARRAY['dusk', 'street'] THEN
    RAISE EXCEPTION 'PROBE FAIL: tags not cleaned (lower case, no repeats)';
  END IF;
  IF (SELECT original_bytes FROM public.mp_photo_upload_info(_id)) <> 5000000 THEN
    RAISE EXCEPTION 'PROBE FAIL: upload info wrong';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, %L, false, %L)', _id, 'e', 'made_up'), 'MP-PHOTO-031');
  IF public.mp_photo_uploaded(_id, 'etag-1', true) <> 'queued' THEN RAISE EXCEPTION 'PROBE FAIL: upload not queued'; END IF;
  IF NOT public.mp_preview_pending() THEN RAISE EXCEPTION 'PROBE FAIL: the job gate does not see the queued photo'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_photo_uploaded(%L, %L, true)', _id, 'e'), 'MP-PHOTO-030');   -- only once

  -- a member is not the worker and not an admin
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_preview_claim()', 'MP-JOB-001');
  PERFORM pg_temp.mp_expect('SELECT * FROM public.mp_sweep_list(5)', 'MP-JOB-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_check(%L, %L)', _id, gen_random_uuid()), 'MP-JOB-001');
  PERFORM pg_temp.mp_expect('SELECT * FROM public.admin_mp_photos(NULL)', 'MP-ADMIN-001');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_decide(%L, %L)', _id, 'approve'), 'MP-ADMIN-001');

  -- ── preview worker ──────────────────────────────────────
  PERFORM pg_temp.mp_as(_c);
  SELECT * INTO _r FROM public.mp_preview_claim();
  IF _r.photo_id IS DISTINCT FROM _id OR _r.original_key <> _key THEN RAISE EXCEPTION 'PROBE FAIL: claim did not return the queued photo'; END IF;
  _tok := _r.claim_token;
  IF EXISTS (SELECT 1 FROM public.mp_preview_claim()) THEN RAISE EXCEPTION 'PROBE FAIL: one photo claimed twice'; END IF;
  IF NOT public.mp_preview_check(_id, _tok) OR public.mp_preview_check(_id, gen_random_uuid()) THEN
    RAISE EXCEPTION 'PROBE FAIL: claim check wrong';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_done(%L, %L, 4000, 3000, %L, %L, 1200, 900)',
                                   _id, gen_random_uuid(), repeat('a', 64), repeat('b', 16)), 'MP-JOB-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_done(%L, %L, 4000, 3000, %L, %L, 1600, 1200)',
                                   _id, _tok, repeat('a', 64), repeat('b', 16)), 'MP-JOB-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.mp_preview_fail(%L, %L, %L)', _id, _tok, 'whatever'), 'MP-JOB-004');
  IF public.mp_preview_done(_id, _tok, 4000, 3000, repeat('a', 64), repeat('b', 16), 1200, 900) <> 'review' THEN
    RAISE EXCEPTION 'PROBE FAIL: preview done did not go to review';
  END IF;
  IF (SELECT preview_key FROM public.mp_photos WHERE id = _id) <> 'market/preview/' || _id::text || '.webp' THEN
    RAISE EXCEPTION 'PROBE FAIL: preview key wrong';
  END IF;

  -- small photo → failed; same file again → dup_of
  PERFORM pg_temp.mp_as(_m);
  EXECUTE _good INTO _id2, _key;
  PERFORM public.mp_photo_uploaded(_id2, 'etag-2', true);
  EXECUTE _good INTO _id3, _key;
  PERFORM public.mp_photo_uploaded(_id3, 'etag-3', true);
  PERFORM pg_temp.mp_as(_c);
  -- both were queued in this transaction (same timestamp), so either may come first: follow what the claim returns
  SELECT * INTO _r FROM public.mp_preview_claim();
  IF _r.photo_id NOT IN (_id2, _id3) THEN RAISE EXCEPTION 'PROBE FAIL: claim returned another photo'; END IF;
  _id2 := _r.photo_id;
  IF public.mp_preview_done(_r.photo_id, _r.claim_token, 1500, 1000, repeat('c', 64), repeat('d', 16), 1200, 800) <> 'failed' THEN
    RAISE EXCEPTION 'PROBE FAIL: a 1500 px photo was accepted';
  END IF;
  SELECT * INTO _r FROM public.mp_preview_claim();
  _id3 := _r.photo_id;   -- the one still to finish; the review/remove steps below use it
  PERFORM public.mp_preview_done(_r.photo_id, _r.claim_token, 4000, 3000, repeat('a', 64), repeat('e', 16), 1200, 900);
  IF (SELECT dup_of FROM public.mp_photos WHERE id = _r.photo_id) IS DISTINCT FROM _id THEN
    RAISE EXCEPTION 'PROBE FAIL: the same file twice was not marked';
  END IF;
  IF (SELECT count(*) FROM public.mp_sweep_list(50) s WHERE s.photo_id IN (_id, _id2, _id3)) <> 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: sweep would delete a fresh photo';
  END IF;

  -- ── admin ───────────────────────────────────────────────
  PERFORM pg_temp.mp_as(_a);
  IF (SELECT count(*) FROM public.admin_mp_photos('review') x WHERE x.id IN (_id, _id3)) <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL: review queue does not list the photos';
  END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_decide(%L, %L)', _id, 'reject'), 'MP-ADMIN-007');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_photo_decide(%L, %L)', _id2, 'approve'), 'MP-ADMIN-011');
  IF public.admin_mp_photo_decide(_id, 'approve') <> 'live' THEN RAISE EXCEPTION 'PROBE FAIL: approve did not go live'; END IF;
  IF public.admin_mp_photo_decide(_id, 'reject', 'probe reason') <> 'rejected' THEN RAISE EXCEPTION 'PROBE FAIL: reject failed'; END IF;

  PERFORM pg_temp.mp_as(_m);
  IF (SELECT review_note FROM public.mp_my_photos() x WHERE x.id = _id) <> 'probe reason' THEN
    RAISE EXCEPTION 'PROBE FAIL: seller does not see the reason';
  END IF;
  IF public.mp_photo_update(_id, 'Probe photo 2', NULL, ARRAY['dusk'], 299, 999, true, false) <> 'review' THEN
    RAISE EXCEPTION 'PROBE FAIL: edited rejected photo did not go back to review';
  END IF;
  -- Two statements: a STABLE function in the same statement as the remove would read the pre-remove snapshot.
  IF public.mp_photo_remove(_id3) <> 'removed' THEN
    RAISE EXCEPTION 'PROBE FAIL: remove did not return removed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_my_photos() x WHERE x.id = _id3) THEN
    RAISE EXCEPTION 'PROBE FAIL: removed photo still listed';
  END IF;

  -- direct table access as the member's database role
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM 1 FROM public.mp_photos LIMIT 1;
    RAISE EXCEPTION 'PROBE FAIL: member read mp_photos directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.mp_photos SET status = 'live' WHERE id = _id;
    RAISE EXCEPTION 'PROBE FAIL: member updated mp_photos directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';

  SELECT count(*) INTO _n FROM public.mp_audit
   WHERE target_user = _m AND action IN ('photo_start', 'photo_ready', 'photo_approve', 'photo_reject', 'photo_resubmit', 'photo_withdraw');
  IF _n < 8 THEN RAISE EXCEPTION 'PROBE FAIL: audit has % photo rows (want 8 or more)', _n; END IF;

  RAISE NOTICE 'PROBE PASS: structure, seller refusals + upload, worker claim/done/fail, too-small, duplicate, admin review, edit, remove, audit';
END
$p$;

ROLLBACK;
