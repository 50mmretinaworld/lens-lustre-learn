-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261228_8190 marketplace: no real counts in the shop. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · a photo with a real heart and a real past sale: every shop answer has NULL for both, the admin list has the real numbers;
--   · a heart answers "loved" and no number;
--   · a hidden photo can be turned down and removed, and is compared with new photos;
--   · a blocked word blocks that word and not a longer word that contains it.
-- The photo is made inside this transaction and rolled back. Prints no member data.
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
    IF _e LIKE '%' || _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

DO $p$
DECLARE _a uuid; _m uuid; _s uuid; _p uuid := gen_random_uuid(); _st integer[]; _u uuid; _q text; _r record; _j jsonb; _l record;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;

  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE p.id <> _a AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _m) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = p.id) LIMIT 1;
  IF _a IS NULL OR _m IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';
  INSERT INTO public.mp_sellers (user_id, status, legal_name, pan_last4, agreement_version, agreement_accepted_at, kyc_checked, reviewed_at)
  SELECT _s, 'approved', 'Probe Person', '123A', agreement_version, now(), true, now() FROM public.mp_settings WHERE id;
  SELECT price_steps INTO _st FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_photos (id, seller_id, status, title, tags, price_std, price_ext, rights_confirmed_at, original_key, original_mime, original_bytes,
                                original_etag, original_sha256, phash, uploaded_at, width, height, preview_key, preview_w, preview_h, ready_at, reviewed_at, colours)
  VALUES (_p, _s, 'live', 'Probe lake', '{probe8190}', _st[1], _st[2], now(), 'market/orig/' || _s || '/' || _p || '.jpg', 'image/jpeg', 5000000,
          md5(_p::text), encode(sha256(convert_to(_p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || _p || '.webp', 1200, 800, now(), now(), '{blue}');

  INSERT INTO public.mp_past_sales (photo_id, buyer, sold_on, currency, amount_minor, bill_no, created_by) VALUES (_p, 'Probe buyer', current_date, 'inr', 10000, 'PROBE-8190', _a);

  -- ── a heart answers no number ──
  PERFORM pg_temp.mp_as(_m);
  _j := public.mp_photo_love(_p, true);
  IF _j ->> 'loved' <> 'true' OR _j ? 'loves' THEN RAISE EXCEPTION 'PROBE FAIL: the heart answers %', _j; END IF;

  -- ── the shop: NULL, for a member and a visitor ──
  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    FOREACH _q IN ARRAY ARRAY['SELECT count(*), count(x.loves), count(x.sold) FROM public.mp_shop_photos(_tag => ''probe8190'') x',
                              format('SELECT count(*), count(x.loves), count(x.sold) FROM public.mp_shop_photo(%L) x', _p)] LOOP
      EXECUTE _q INTO _r;
      IF _r IS DISTINCT FROM ROW(1::bigint, 0::bigint, 0::bigint) THEN RAISE EXCEPTION 'PROBE FAIL: % gave %', left(_q, 90), _r; END IF;
    END LOOP;
  END LOOP;

  -- ── the admin still sees the real numbers ──
  PERFORM pg_temp.mp_as(_a);
  SELECT x.loves, x.sold INTO _l FROM public.admin_mp_photos('live') x WHERE x.id = _p;
  IF _l.loves <> 1 OR _l.sold <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the admin list lost the real numbers'; END IF;

  -- ── blocked words ──
  UPDATE public.mp_page SET live = jsonb_set(coalesce(live, '{}'), '{search}', '{"blocked": ["lak", "bad word"]}') WHERE id;
  IF public.mp_search_patterns('lake') IS NULL OR public.mp_search_patterns('lak') IS NOT NULL OR public.mp_search_patterns('a Lak, now') IS NOT NULL
     OR public.mp_search_patterns('my bad word') IS NOT NULL OR public.mp_search_patterns('bad lake word') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: blocked words'; END IF;

  -- ── hidden: compared with new photos, turned down, removed ──
  PERFORM public.admin_mp_photo_edit(_p, '{"hidden": true}');
  IF public.mp_theft_match('post', gen_random_uuid(), 0::smallint, _m, '00000000000000ff') < 1 THEN RAISE EXCEPTION 'PROBE FAIL: a hidden photo is not compared'; END IF;
  IF public.admin_mp_photo_decide(_p, 'reject', 'probe') <> 'rejected' THEN RAISE EXCEPTION 'PROBE FAIL: turning down a hidden photo'; END IF;
  UPDATE public.mp_photos SET status = 'hidden' WHERE id = _p;
  IF public.admin_mp_photo_decide(_p, 'remove', 'probe') <> 'removed' THEN RAISE EXCEPTION 'PROBE FAIL: removing a hidden photo'; END IF;

  RAISE NOTICE 'PROBE PASS: 8190 no real counts in the shop';
END
$p$;

ROLLBACK;
