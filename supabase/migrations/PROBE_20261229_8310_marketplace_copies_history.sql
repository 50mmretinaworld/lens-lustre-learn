-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8310 marketplace: copies in groups, reports with search, history with search.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _b uuid; _s uuid; _t text; _p uuid := '8310aaaa-0000-4000-8000-000000008310'; _st uuid := '8310bbbb-0000-4000-8000-000000008310';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.admin_mp_copies(text)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8310 is not applied'; END IF;
  FOREACH _t IN ARRAY ARRAY['admin_mp_copies(text)', 'admin_mp_copies_decide(uuid[],text,text)', 'admin_mp_reports_list(text,text,text,integer,integer)',
                            'admin_mp_history(text,text[],text,bigint,integer)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p WHERE p.id <> _a AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') ORDER BY p.id LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _b) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin')
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _b IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at, applied_at)
  SELECT _s, 'approved', 'Probe Person', '123A', t.agreement_version, now(), true, now(), now() - interval '10 days' FROM public.mp_settings t WHERE t.id;

  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes)
  SELECT _p, _s, 'uploading', 'Zqprobe ghat', '{probe8310}', t.price_steps[1], t.price_steps[2], now(), 'market/orig/' || _s || '/' || _p || '.jpg', 'image/jpeg', 5000000
    FROM public.mp_settings t WHERE t.id;
  -- a story that is scanned while it is there, then deleted by the nightly clean-up
  INSERT INTO public.stories (id, user_id, image_url) VALUES (_st, _b, 'https://example.com/zqprobe-story.webp');
  INSERT INTO public.mp_scans (kind, item_id, idx, uploader, phash) VALUES ('story', _st, 0, _b, '0123456789abcdef');
  DELETE FROM public.stories s WHERE s.id = _st;
  INSERT INTO public.mp_theft_flags (id, photo_id, kind, item_id, idx, uploader, distance) VALUES
    ('8310c001-0000-4000-8000-000000008310', _p, 'story', _st, 0, _b, 1),
    ('8310c002-0000-4000-8000-000000008310', _p, 'post', '8310dddd-0000-4000-8000-000000008310', 0, _b, 2),
    ('8310c003-0000-4000-8000-000000008310', _p, 'post', '8310dddd-0000-4000-8000-000000008310', 1, _b, 3);
  INSERT INTO public.mp_reports (reporter, kind, photo_id, licence_no, details, contact_email, created_at) VALUES
    (_b, 'not_the_owner', _p, '50MM-2026-998310', 'Zqprobe this is my own picture', 'zqprobe8310@example.com', now() - interval '26 hours'),
    (_b, 'other', _p, NULL, 'Zqprobe second report, newer', NULL, now() - interval '3 hours');
END
$p$;

DO $q$
DECLARE _a uuid; _b uuid; _j jsonb; _g jsonb; _n integer; _q text; _last bigint;
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  SELECT x INTO _g FROM jsonb_array_elements(public.admin_mp_copies('open')) x WHERE x ->> 'title' = 'Zqprobe ghat';
  IF _g IS NULL OR jsonb_array_length(_g -> 'items') <> 3 THEN RAISE EXCEPTION 'PROBE FAIL: not one group of three: %', _g; END IF;
  IF NOT (_g -> 'items') @> '[{"kind": "story", "url": "https://example.com/zqprobe-story.webp"}]' THEN RAISE EXCEPTION 'PROBE FAIL: the picture of an ended story is lost'; END IF;
  IF NOT (_g ? 'seller_handle' AND _g ? 'uploader_handle') THEN RAISE EXCEPTION 'PROBE FAIL: no @names'; END IF;

  _j := public.admin_mp_reports_list(NULL, 'zqprobe ghat', 'old', 50, 0);
  IF (_j ->> 'total')::int <> 2 OR _j #>> '{rows,0,contact_email}' <> 'zqprobe8310@example.com' OR (_j #>> '{counts,new}')::int <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: reports, oldest first: %', _j; END IF;
  IF public.admin_mp_reports_list(NULL, 'zqprobe ghat', 'new', 50, 0) #>> '{rows,0,kind}' <> 'other' THEN RAISE EXCEPTION 'PROBE FAIL: reports, newest first'; END IF;
  FOREACH _q IN ARRAY ARRAY['50mm-2026-998310', 'ZQPROBE8310@example.com'] LOOP
    IF (public.admin_mp_reports_list('new', _q) ->> 'total')::int <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: reports do not find %', _q; END IF;
  END LOOP;
  IF (public.admin_mp_reports_list('new', '#8310aaaa') ->> 'total')::int <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: reports do not find the photo number'; END IF;

  -- two of the three are a copy, one is fine
  _n := public.admin_mp_copies_decide(ARRAY['8310c001-0000-4000-8000-000000008310', '8310c002-0000-4000-8000-000000008310']::uuid[], 'confirmed', 'Zqprobe same picture');
  IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: decided % in place of 2', _n; END IF;
  BEGIN
    PERFORM public.admin_mp_copies_decide(ARRAY[]::uuid[], 'confirmed', 'Zqprobe nothing');
    RAISE EXCEPTION 'PROBE-OPEN';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'PROBE-OPEN' THEN RAISE EXCEPTION 'PROBE FAIL: an empty choice was taken'; END IF;
  END;
END
$q$;

DO $r$
DECLARE _a uuid; _b uuid; _j jsonb; _q text; _last bigint;
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  SELECT x INTO _j FROM jsonb_array_elements(public.admin_mp_copies('open')) x WHERE x ->> 'title' = 'Zqprobe ghat';
  IF jsonb_array_length(_j -> 'items') <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the third picture is not open any more'; END IF;

  FOREACH _q IN ARRAY ARRAY['zqprobe ghat', '#8310aaaa'] LOOP
    _j := public.admin_mp_history(_q, ARRAY['theft_confirmed'], to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'));
    IF jsonb_array_length(_j -> 'rows') <> 2 OR _j #>> '{rows,0,photo_title}' <> 'Zqprobe ghat' OR _j #>> '{rows,0,note}' <> 'Zqprobe same picture' THEN
      RAISE EXCEPTION 'PROBE FAIL: history does not name the photo for %: %', _q, _j;
    END IF;
  END LOOP;
  IF jsonb_array_length(public.admin_mp_history('zqprobe ghat', NULL, '2024-01') -> 'rows') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: the month is not used'; END IF;
  _j := public.admin_mp_history('zqprobe ghat', NULL, NULL, NULL, 1);
  IF jsonb_array_length(_j -> 'rows') <> 1 OR NOT (_j ->> 'more')::boolean THEN RAISE EXCEPTION 'PROBE FAIL: history has no next page'; END IF;
  _last := (_j #>> '{rows,0,id}')::bigint;
  IF (public.admin_mp_history('zqprobe ghat', NULL, NULL, _last, 1) #>> '{rows,0,id}')::bigint >= _last THEN RAISE EXCEPTION 'PROBE FAIL: the next page repeats lines'; END IF;

  -- a member who is no admin gets nothing
  SELECT p.id INTO _b FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  FOREACH _q IN ARRAY ARRAY['SELECT public.admin_mp_copies()', 'SELECT public.admin_mp_reports_list()', 'SELECT public.admin_mp_history()',
                            'SELECT public.admin_mp_copies_decide(ARRAY[''8310c003-0000-4000-8000-000000008310'']::uuid[], ''confirmed'', ''no admin'')'] LOOP
    BEGIN
      EXECUTE _q;
      RAISE EXCEPTION 'PROBE-OPEN';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'PROBE-OPEN' THEN RAISE EXCEPTION 'PROBE FAIL: a member may call %', _q; END IF;
    END;
  END LOOP;
  RAISE NOTICE 'PROBE PASS: 8310 copies in groups, story pictures, reports, history';
END
$r$;

ROLLBACK;
