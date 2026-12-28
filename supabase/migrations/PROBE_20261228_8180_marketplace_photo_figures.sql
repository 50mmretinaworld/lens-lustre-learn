-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261228_8180 marketplace photo figures. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · the table is closed; visitors and members cannot read or set figures through the admin functions;
--   · an admin sets them, they read back, NULL clears them; minus numbers and unconfirmed sales are refused;
--   · real hearts and the real sold count of the photo do not change;
--   · every change is in the log with the admin, the old and the new numbers and the time;
--   · the shop reads figures of photos on sale only.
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
  IF to_regclass('public.mp_photo_figures') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8180 is not applied'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) g, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) x
              WHERE has_table_privilege(g, 'public.mp_photo_figures', x)) THEN RAISE EXCEPTION 'PROBE FAIL: the table is open to an API role'; END IF;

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
  VALUES (_p, _s, 'live', 'Probe figures', '{probe8180}', _st[1], _st[2], now(), 'market/orig/' || _s || '/' || _p || '.jpg', 'image/jpeg', 5000000,
          md5(_p::text), encode(sha256(convert_to(_p::text, 'UTF8')), 'hex'), '00000000000000ff', now(), 6000, 4000, 'market/preview/' || _p || '.webp', 1200, 800, now(), now(), '{blue}');

  -- ── permissions ──
  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    FOREACH _q IN ARRAY ARRAY[format('SELECT public.admin_mp_figures(%L)', _p), format('SELECT public.admin_mp_figures_set(%L, 82, 9, true)', _p)] LOOP
      PERFORM pg_temp.mp_expect(_q, 'MP-ADMIN-001');
    END LOOP;
  END LOOP;

  -- ── set, read back, refuse ──
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_figures_set(%L, -1, 0, true)', _p), 'MP-FIG-002');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_figures_set(%L, 82, 9)', _p), 'MP-FIG-003');
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_figures_set(%L, 1, 1, true)', gen_random_uuid()), 'MP-FIG-001');
  PERFORM public.admin_mp_figures_set(_p, 82, 9, true);
  PERFORM public.admin_mp_figures_set(_p, 82, 9);  -- the same again: nothing to do, nothing logged
  PERFORM public.admin_mp_figures_set(_p, 90, 9);  -- only the score: no new confirmation needed
  _j := public.admin_mp_figures(_p);
  IF (_j ->> 'score')::integer <> 90 OR (_j ->> 'reported_sold')::integer <> 9 OR jsonb_array_length(_j -> 'log') <> 2 THEN RAISE EXCEPTION 'PROBE FAIL: read back'; END IF;

  -- ── the real counts stay as they were ──
  SELECT x.loves, x.sold INTO _r FROM public.mp_shop_photo(_p) x;
  IF _r.loves <> 0 OR _r.sold <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a figure changed a real count'; END IF;

  -- ── the log ──
  SELECT count(*) AS n, bool_and(a.actor = _a AND a.at IS NOT NULL AND a.detail ? 'old' AND a.detail ? 'new') AS ok INTO _l
    FROM public.mp_audit a WHERE a.action = 'photo_figures' AND a.detail ->> 'photo' = _p::text;
  IF _l.n <> 2 OR NOT _l.ok THEN RAISE EXCEPTION 'PROBE FAIL: the log'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_audit a WHERE a.action = 'photo_figures' AND a.detail ->> 'photo' = _p::text
                    AND a.detail #>> '{old,score}' = '82' AND a.detail #>> '{new,score}' = '90') THEN RAISE EXCEPTION 'PROBE FAIL: old and new numbers in the log'; END IF;

  -- ── the shop ──
  PERFORM pg_temp.mp_as(NULL);
  SELECT * INTO _r FROM public.mp_shop_figures(ARRAY[_p]);
  IF _r.score <> 90 OR _r.reported_sold <> 9 THEN RAISE EXCEPTION 'PROBE FAIL: the shop does not show them'; END IF;
  UPDATE public.mp_photos SET status = 'hidden' WHERE id = _p;
  IF EXISTS (SELECT 1 FROM public.mp_shop_figures(ARRAY[_p])) THEN RAISE EXCEPTION 'PROBE FAIL: a hidden photo still answers'; END IF;
  UPDATE public.mp_photos SET status = 'live' WHERE id = _p;
  PERFORM pg_temp.mp_as(_a);
  PERFORM public.admin_mp_figures_set(_p, NULL, NULL);
  IF EXISTS (SELECT 1 FROM public.mp_shop_figures(ARRAY[_p]) f WHERE f.score IS NOT NULL OR f.reported_sold IS NOT NULL) THEN RAISE EXCEPTION 'PROBE FAIL: clearing'; END IF;

  RAISE NOTICE 'PROBE PASS: 8180 photo figures';
END
$p$;

ROLLBACK;
