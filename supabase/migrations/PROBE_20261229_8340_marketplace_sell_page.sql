-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8340 marketplace: "Sell your photos" (views, own numbers, messages from the team, category on sale).
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _p1 uuid := 'ab12cd34-0000-4000-8000-000000008340'; _p2 uuid := 'ab12cd34-0000-4000-8000-000000008341';
  _t text; _cat text; _st text; _at timestamptz; _n bigint; _r record; _steps integer[];
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_photo_view_days') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8340 is not applied'; END IF;
  IF NOT has_function_privilege('anon', 'public.mp_photo_seen(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: guests cannot be counted'; END IF;
  FOREACH _t IN ARRAY ARRAY['mp_my_photo_stats()', 'mp_my_team_news()', 'mp_photo_category(uuid,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.mp_photo_view_days', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_photo_view_days', 'SELECT')
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mp_photo_view_days'::regclass) THEN
    RAISE EXCEPTION 'PROBE FAIL: the view counts can be read from outside';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('public.mp_photo_seen(uuid)'::regprocedure, 'public.mp_my_photo_stats()'::regprocedure,
               'public.mp_my_team_news()'::regprocedure, 'public.mp_photo_category(uuid,text)'::regprocedure)
             AND (NOT prosecdef OR NOT coalesce(proconfig, '{}') @> ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'PROBE FAIL: a function runs without its own search_path';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_photo_seen(uuid)'::regprocedure) <> 'v'
     OR (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_photo_category(uuid,text)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'PROBE FAIL: a function that writes is not VOLATILE';
  END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  SELECT c ->> 'id' INTO _cat FROM public.mp_page g, jsonb_array_elements(coalesce(g.live -> 'cats', '[]')) c WHERE g.id LIMIT 1;
  SELECT t.price_steps INTO _steps FROM public.mp_settings t WHERE t.id;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at, applied_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now(), now() - interval '10 days' FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at)
  SELECT v.p, _s, v.st, v.ti, '{probe8340}', _steps[1], _steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now() - interval '3 days'
    FROM (VALUES (_p1, 'live', 'Zqprobe sell harbour'), (_p2, 'review', 'Zqprobe sell tower')) v(p, st, ti);

  -- 1 · views: a guest counts once per call, a photo not on sale never, the photographer and an admin never
  PERFORM set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
  IF NOT public.mp_photo_seen(_p1) OR public.mp_photo_seen(_p2) THEN RAISE EXCEPTION 'PROBE FAIL: what a guest sees is counted wrong'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  IF public.mp_photo_seen(_p1) THEN RAISE EXCEPTION 'PROBE FAIL: an admin is counted'; END IF;
  INSERT INTO public.mp_photo_loves (photo_id, user_id) VALUES (_p1, _a);
  INSERT INTO public.mp_price_asks (photo_id, price_std, price_ext, note, asked_by) VALUES (_p1, _steps[2], _steps[3], 'Zqprobe ask', _a);
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_a, 'photo_reject', _s, jsonb_build_object('photo', _p2, 'from', 'review', 'note', 'Zqprobe horizon'));
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  IF public.mp_photo_seen(_p1) THEN RAISE EXCEPTION 'PROBE FAIL: the photographer is counted'; END IF;
  IF (SELECT sum(v.views) FROM public.mp_photo_view_days v WHERE v.photo_id IN (_p1, _p2)) IS DISTINCT FROM 1::bigint THEN
    RAISE EXCEPTION 'PROBE FAIL: the view count is not 1';
  END IF;

  -- 2 · own numbers
  SELECT * INTO _r FROM public.mp_my_photo_stats() x WHERE x.photo_id = _p1;
  IF _r.views <> 1 OR _r.hearts <> 1 OR _r.sold <> 0 OR _r.earned_inr <> 0 OR cardinality(_r.weeks) <> 5 OR _r.weeks[5] <> 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: own numbers are %', _r;
  END IF;
  IF (SELECT count(*) FROM public.mp_my_photo_stats() x WHERE x.photo_id NOT IN (_p1, _p2)) > 0 THEN RAISE EXCEPTION 'PROBE FAIL: numbers of other photos'; END IF;

  -- 3 · messages from the team
  SELECT * INTO _r FROM public.mp_my_team_news() x WHERE x.kind = 'price_asked' AND x.photo_id = _p1;
  IF _r.state IS DISTINCT FROM 'open' OR _r.ask -> 'asked' ->> 0 IS DISTINCT FROM _steps[2]::text OR _r.ask -> 'was' ->> 0 IS DISTINCT FROM _steps[1]::text THEN
    RAISE EXCEPTION 'PROBE FAIL: the price question reads %', _r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_my_team_news() x WHERE x.kind = 'turned_down' AND x.photo_id = _p2 AND x.note = 'Zqprobe horizon') THEN
    RAISE EXCEPTION 'PROBE FAIL: the turned down photo is not in the messages';
  END IF;

  -- 4 · category on sale: changed at once, no new review
  IF _cat IS NOT NULL THEN
    PERFORM public.mp_photo_category(_p1, _cat);
    SELECT p.status, p.reviewed_at INTO _st, _at FROM public.mp_photos p WHERE p.id = _p1;
    IF _st <> 'live' OR _at > now() - interval '2 days' OR (SELECT p.category FROM public.mp_photos p WHERE p.id = _p1) IS DISTINCT FROM _cat THEN
      RAISE EXCEPTION 'PROBE FAIL: the category of a photo on sale';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.mp_audit d WHERE d.action = 'photo_category' AND d.detail ->> 'photo' = _p1::text) THEN RAISE EXCEPTION 'PROBE FAIL: no audit row'; END IF;
  ELSE
    RAISE NOTICE 'PROBE: the shop has no category yet, the category step was not tried';
  END IF;

  -- item 81: what the page says is true — a new price stays on sale, a new title goes to the team
  IF public.mp_photo_update(_p1, 'Zqprobe sell harbour', NULL, '{probe8340}', _steps[2], _steps[3], false, false, NULL, NULL) <> 'live' THEN
    RAISE EXCEPTION 'PROBE FAIL: a new price sent the photo to review';
  END IF;
  IF public.mp_photo_update(_p1, 'Zqprobe sell harbour two', NULL, '{probe8340}', _steps[2], _steps[3], false, false, NULL, NULL) <> 'review' THEN
    RAISE EXCEPTION 'PROBE FAIL: a new title did not go to review';
  END IF;

  RAISE NOTICE 'PROBE 8340 PASS';
END
$p$;

ROLLBACK;
