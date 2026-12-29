-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8300 marketplace: Admin Photos (days, all ids, bulk turn down, earlier values), category rules,
-- collection numbers, search report and sales after a search.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _s uuid; _b uuid;
  _p1 uuid := 'ab83cd00-0000-4000-8000-000000008301'; _p2 uuid := 'ab83cd00-0000-4000-8000-000000008302'; _p3 uuid := 'ab83cd00-0000-4000-8000-000000008303';
  _c uuid := 'ab83cd00-0000-4000-8000-0000000083c1'; _o uuid := 'ab83cd00-0000-4000-8000-0000000083a1';
  _j jsonb; _n bigint; _t text; _e text; _doc jsonb; _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.admin_mp_photo_ids(text,text,text,uuid,boolean,date,date)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8300 is not applied'; END IF;

  -- who may call what; writers run read-write through the API
  FOREACH _t IN ARRAY ARRAY['admin_mp_photos(text,text,text,text,uuid,boolean,integer,integer,uuid[],date,date)', 'admin_mp_photo_counts(text,text,uuid,boolean,date,date)',
                            'admin_mp_photo_ids(text,text,text,uuid,boolean,date,date)', 'admin_mp_photos_bulk(uuid[],jsonb)', 'admin_mp_category_counts()',
                            'admin_mp_collection_stats()', 'admin_mp_search_report(integer)', 'mp_search_sold(uuid,text)', 'mp_search_note(text,boolean)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  IF to_regprocedure('public.admin_mp_photos(text,text,text,text,uuid,boolean,integer,integer,uuid[])') IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: the old Admin list is still there'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid IN ('public.admin_mp_photos_bulk(uuid[],jsonb)'::regprocedure, 'public.mp_search_sold(uuid,text)'::regprocedure,
                                                    'public.mp_search_note(text,boolean)'::regprocedure) AND p.provolatile <> 'v') THEN
    RAISE EXCEPTION 'PROBE FAIL: a writer would run read-only through the API';
  END IF;
  IF has_table_privilege('authenticated', 'public.mp_search_sold_refs', 'SELECT') OR has_table_privilege('anon', 'public.mp_searches', 'SELECT')
     OR NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = 'public.mp_search_sold_refs'::regclass) THEN
    RAISE EXCEPTION 'PROBE FAIL: the search tables are open';
  END IF;

  -- people and photos to test with
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p WHERE p.id NOT IN (_a, _s) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  IF _a IS NULL OR _s IS NULL OR _b IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  UPDATE public.mp_page SET live = jsonb_set(jsonb_set(live, '{who}', coalesce(live -> 'who', '{}'::jsonb)), '{who,guest}', 'true') WHERE id;
  UPDATE public.mp_page SET live = jsonb_set(live, '{cats}', coalesce(live -> 'cats', '[]'::jsonb)
           || '[{"id": "zqprobe-cat", "name": "Zqprobe cat", "icon": "camera", "photo": "", "on": true}]'::jsonb) WHERE id;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now() FROM public.mp_settings t WHERE t.id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at, created_at)
  SELECT v.p, _s, v.st, v.ti, '{probe8300}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || v.p || '.jpg', 'image/jpeg', 5000000,
         md5(v.p::text), encode(sha256(convert_to(v.p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || v.p || '.webp', 1200, 800, now(), now(), v.at
    FROM public.mp_settings t, (VALUES (_p1, 'live', 'Zqprobe river', now()), (_p2, 'hidden', 'Zqprobe tower', now()),
                                       (_p3, 'live', 'Zqprobe old hill', now() - interval '40 days')) v(p, st, ti, at) WHERE t.id;
  UPDATE public.mp_photos SET category = 'zqprobe-cat' WHERE id = _p1;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  -- 1 · days, counts, all ids
  SELECT count(*) INTO _n FROM public.admin_mp_photos('live', 'zqprobe', _from => _today - 1, _to => _today);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the range of days does not filter the list (%)', _n; END IF;
  SELECT count(*) INTO _n FROM public.admin_mp_photos('live', 'zqprobe');
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: without days the list lost photos (%)', _n; END IF;
  IF public.admin_mp_photo_counts('zqprobe', _from => _today - 60, _to => _today - 30) IS DISTINCT FROM '{"live": 1}'::jsonb THEN
    RAISE EXCEPTION 'PROBE FAIL: counts with days %', public.admin_mp_photo_counts('zqprobe', _from => _today - 60, _to => _today - 30);
  END IF;
  IF public.admin_mp_photo_counts('zqprobe') IS DISTINCT FROM '{"live": 2, "hidden": 1}'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: counts %', public.admin_mp_photo_counts('zqprobe'); END IF;
  IF public.admin_mp_photo_ids('live', 'zqprobe') IS DISTINCT FROM ARRAY[_p1, _p3] THEN RAISE EXCEPTION 'PROBE FAIL: all ids %', public.admin_mp_photo_ids('live', 'zqprobe'); END IF;
  IF public.admin_mp_photo_ids('live', 'zqprobe', 'zqprobe-cat') IS DISTINCT FROM ARRAY[_p1] THEN RAISE EXCEPTION 'PROBE FAIL: all ids of a category'; END IF;

  -- 1 · bulk: earlier values, No category, turn down only with a reason and only what may be turned down
  _j := public.admin_mp_photos_bulk(ARRAY[_p1, _p3], '{"choice": true}');
  IF (_j ->> 'done')::int <> 2 OR NOT (_j -> 'before') @> jsonb_build_array(jsonb_build_object('id', _p1, 'choice', false, 'category', 'zqprobe-cat', 'status', 'live')) THEN
    RAISE EXCEPTION 'PROBE FAIL: bulk does not answer the earlier values %', _j;
  END IF;
  _j := public.admin_mp_photos_bulk(ARRAY[_p1], '{"category": null}');
  IF (SELECT category FROM public.mp_photos WHERE id = _p1) IS NOT NULL OR NOT (_j -> 'before') @> jsonb_build_array(jsonb_build_object('category', 'zqprobe-cat')) THEN
    RAISE EXCEPTION 'PROBE FAIL: the category cannot be taken off';
  END IF;
  _j := public.admin_mp_photos_bulk(ARRAY[_p1], '{"category": "zqprobe-cat"}');                        -- Undo puts it back
  IF (SELECT category FROM public.mp_photos WHERE id = _p1) IS DISTINCT FROM 'zqprobe-cat' THEN RAISE EXCEPTION 'PROBE FAIL: undo of the category'; END IF;
  BEGIN
    PERFORM public.admin_mp_photos_bulk(ARRAY[_p3], '{"reject": "  "}');
    RAISE EXCEPTION 'PROBE FAIL: turned down without a reason';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  _j := public.admin_mp_photos_bulk(ARRAY[_p3, gen_random_uuid()], '{"reject": "Probe reason"}');   -- the second is no photo at all
  IF (_j ->> 'done')::int <> 1 OR jsonb_array_length(_j -> 'failed') <> 1 OR (SELECT status FROM public.mp_photos WHERE id = _p3) <> 'rejected'
     OR (SELECT review_note FROM public.mp_photos WHERE id = _p3) <> 'Probe reason' OR (SELECT status FROM public.mp_photos WHERE id = _p2) <> 'hidden' THEN
    RAISE EXCEPTION 'PROBE FAIL: bulk turn down %', _j;
  END IF;

  -- 2 · categories
  IF (public.admin_mp_category_counts() ->> 'zqprobe-cat')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'PROBE FAIL: category counts'; END IF;
  _doc := (SELECT g.live FROM public.mp_page g WHERE g.id);
  PERFORM public.mp_page_check(_doc);
  PERFORM public.mp_page_check(jsonb_set(_doc, '{cats}', (_doc -> 'cats') || '[{"id": "zqprobe-b", "name": "Café", "icon": "camera", "photo": "", "on": true},
                                                                              {"id": "zqprobe-c", "name": "চিত্র", "icon": "camera", "photo": "", "on": true}]'::jsonb));
  BEGIN
    PERFORM public.mp_page_check(jsonb_set(_doc, '{cats}', (_doc -> 'cats') || '[{"id": "zqprobe-d", "name": "!!!", "icon": "camera", "photo": "", "on": true}]'::jsonb));
    RAISE EXCEPTION 'PROBE FAIL: a name without a letter passed';
  EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT; IF _e NOT LIKE 'MP-PAGE-007%' THEN RAISE EXCEPTION 'PROBE FAIL: %', _e; END IF; END;
  BEGIN
    PERFORM public.mp_page_check(jsonb_set(_doc, '{cats}', (SELECT coalesce(jsonb_agg(c), '[]') FROM jsonb_array_elements(_doc -> 'cats') c WHERE c ->> 'id' <> 'zqprobe-cat')));
    RAISE EXCEPTION 'PROBE FAIL: a category with photos could be deleted';
  EXCEPTION WHEN invalid_parameter_value THEN GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT; IF _e NOT LIKE 'MP-PAGE-020%' THEN RAISE EXCEPTION 'PROBE FAIL: %', _e; END IF; END;
  UPDATE public.mp_photos SET category = NULL WHERE id = _p1;                                              -- empty now: it may go
  PERFORM public.mp_page_check(jsonb_set(_doc, '{cats}', (SELECT coalesce(jsonb_agg(c), '[]') FROM jsonb_array_elements(_doc -> 'cats') c WHERE c ->> 'id' <> 'zqprobe-cat')));

  -- 3 · collections
  INSERT INTO public.mp_collections (id, slug, name, shown) VALUES (_c, 'zqprobe-coll', 'Zqprobe coll', false);
  INSERT INTO public.mp_collection_photos (collection_id, photo_id, position) VALUES (_c, _p1, 1);
  _j := public.admin_mp_collection_stats() -> _c::text;
  IF _j IS NULL OR (_j ->> 'sold')::int <> 0 OR (to_regclass('public.mp_photo_view_days') IS NOT NULL AND (_j ->> 'views') IS NULL) THEN
    RAISE EXCEPTION 'PROBE FAIL: collection numbers %', _j;
  END IF;

  -- 4 · search report, month rows, sales after a search
  INSERT INTO public.mp_searches (day, word, times, hits) VALUES (_today, 'zqprobeword', 5, 5), (_today - 9, 'zqprobeword', 2, 2), (_today, 'zqprobenone', 3, 0),
         ((date_trunc('month', _today - 130) + interval '3 days')::date, 'zqprobefold', 4, 4)
  ON CONFLICT (day, word) DO NOTHING;
  _j := public.admin_mp_search_report(7);
  IF NOT (_j -> 'top') @> '[{"word": "zqprobeword", "times": 5, "before": 2}]'::jsonb OR NOT (_j -> 'nothing') @> '[{"word": "zqprobenone", "times": 3}]'::jsonb
     OR (_j -> 'top') @> '[{"word": "zqprobenone"}]'::jsonb THEN
    RAISE EXCEPTION 'PROBE FAIL: report 7 days %', _j;
  END IF;
  IF NOT (public.admin_mp_search_report(NULL) -> 'top') @> '[{"word": "zqprobeword", "times": 7, "before": null}]'::jsonb THEN RAISE EXCEPTION 'PROBE FAIL: report all time'; END IF;
  BEGIN
    PERFORM public.admin_mp_search_report(12);
    RAISE EXCEPTION 'PROBE FAIL: an odd period passed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  PERFORM public.mp_search_note('zqprobeword', true);
  IF (SELECT times FROM public.mp_searches WHERE day = _today AND word = 'zqprobeword') <> 6 THEN RAISE EXCEPTION 'PROBE FAIL: a search is not counted'; END IF;
  IF EXISTS (SELECT 1 FROM public.mp_searches WHERE word = 'zqprobefold' AND day <> date_trunc('month', day)::date)
     OR (SELECT times FROM public.mp_searches WHERE word = 'zqprobefold' AND day = date_trunc('month', _today - 130)::date) IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'PROBE FAIL: an old day is not kept in its month';
  END IF;
  IF public.mp_search_sold(_o, 'zqprobeword') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a sale without an order'; END IF;
  INSERT INTO public.mp_orders (id, buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct, status, gateway_order_id, gateway_payment_id,
                                paid_minor, fee_minor, commission_minor, photographer_minor, licence_no, paid_at, hold_until)
  VALUES (_o, _b, _s, _p1, 'Zqprobe river', 'standard', 'inr', 49900, 10, 'paid', 'order_probe8300a', 'pay_probe8300a', 49900, 1178, 4990, 43732,
          '50MM-2026-998300', now(), now() + interval '7 days');
  IF public.mp_search_sold(_o, 'zqprobenone') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a word that found nothing got a sale'; END IF;
  IF public.mp_search_sold(_o, 'ZqProbeWord ') <> 1 OR public.mp_search_sold(_o, 'zqprobeword') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a payment is not counted exactly once'; END IF;
  IF (SELECT sales FROM public.mp_searches WHERE day = _today AND word = 'zqprobeword') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the sale is not stored'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _s, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _s::text, true);
  IF public.mp_search_sold(_o, 'zqprobeword') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: somebody else''s order counted'; END IF;

  -- a member is refused by every Admin function
  FOREACH _t IN ARRAY ARRAY['SELECT public.admin_mp_photo_ids(''live'')', 'SELECT public.admin_mp_category_counts()', 'SELECT public.admin_mp_collection_stats()',
                            'SELECT public.admin_mp_search_report(30)', 'SELECT public.admin_mp_photo_counts()', 'SELECT public.admin_mp_photos_bulk(ARRAY[''' || _p1 || '''::uuid], ''{"choice": true}'')'] LOOP
    BEGIN
      EXECUTE _t;
      RAISE EXCEPTION 'PROBE FAIL: a member could call %', _t;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  RAISE NOTICE 'PROBE PASS: 8300';
END
$p$;

ROLLBACK;
