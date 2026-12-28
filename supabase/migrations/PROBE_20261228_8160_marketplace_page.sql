-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261228_8160 marketplace page. WRITES NOTHING: one transaction, ROLLBACK.
-- FAILS before apply. PASS =
--   · grants: nobody reads the two tables through the API; admin functions refuse visitors and members;
--   · draft → nothing changes for people; publish → they see it; an old version can be read back;
--   · two admins: the second save on an old number is refused;
--   · wrong parts, addresses, colours, double categories and switch values are refused;
--   · visitors: who.guest = false closes an open shop for them, not for members;
--   · mp_may: all / selected / off for a member, a listed member and an admin.
-- Prints no member data.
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

DO $p$
DECLARE _a uuid; _m uuid; _s uuid; _g jsonb; _rev integer; _v bigint; _n integer; _t text; _u uuid;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_page') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8160 is not applied'; END IF;

  -- ── grants ──
  FOREACH _t IN ARRAY ARRAY['public.admin_mp_page()', 'public.admin_mp_page_save(jsonb, integer)', 'public.admin_mp_page_publish(integer, text)', 'public.admin_mp_page_version(bigint)'] LOOP
    IF has_function_privilege('anon', _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: grants of %', _t; END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['public.mp_shop_page()', 'public.mp_may(text)', 'public.mp_shop_open()', 'public.mp_shop_public()'] LOOP
    IF NOT has_function_privilege('anon', _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: visitors cannot call %', _t; END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['public.mp_page_check(jsonb)', 'public.mp_require_admin()', 'public.mp_page_picture_ok(jsonb)'] LOOP
    IF has_function_privilege('anon', _t, 'EXECUTE') OR has_function_privilege('authenticated', _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: % is open', _t; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) g, unnest(ARRAY['public.mp_page', 'public.mp_page_versions']) t,
                           unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) x WHERE has_table_privilege(g, t, x)) THEN
    RAISE EXCEPTION 'PROBE FAIL: a page table is open to an API role'; END IF;

  -- ── people ──
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p WHERE p.id <> _a AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user')
     AND NOT EXISTS (SELECT 1 FROM public.feature_access_members f WHERE f.user_id = p.id) LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _m) AND NOT p.is_suspended AND NOT p.is_banned
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  IF _a IS NULL OR _m IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  INSERT INTO public.feature_access_members (feature, user_id) VALUES ('marketplace', _s) ON CONFLICT DO NOTHING;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'marketplace';

  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_page()', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_page_save(''{}''::jsonb, 1)', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_page_publish(1)', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_page_version(1)', 'MP-ADMIN-001');
  END LOOP;

  -- ── draft, publish, versions ──
  PERFORM pg_temp.mp_as(_a);
  _g := public.admin_mp_page();
  _rev := (_g ->> 'rev')::integer;
  IF _g -> 'draft' <> 'null'::jsonb THEN _rev := public.admin_mp_page_save(NULL, _rev); END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_page_publish(%s)', _rev), 'MP-PAGE-011');
  _n := public.admin_mp_page_save((_g -> 'live') || '{"hero": {"title": "Probe 8160"}, "search": {"blocked": ["probeblock"], "same": [["a", "b"]], "topics": ["Sea"]}}', _rev);
  IF _n <> _rev + 1 THEN RAISE EXCEPTION 'PROBE FAIL: rev'; END IF;
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_page_save(''{}''::jsonb, %s)', _rev), 'MP-PAGE-009');
  PERFORM pg_temp.mp_as(_m);
  IF public.mp_shop_page() #>> '{page,hero,title}' = 'Probe 8160' THEN RAISE EXCEPTION 'PROBE FAIL: people see a draft'; END IF;
  PERFORM pg_temp.mp_as(_a);
  _v := (public.admin_mp_page_publish(_n, 'probe') ->> 'version')::bigint;
  _rev := _n + 1;
  PERFORM pg_temp.mp_as(NULL);
  _g := public.mp_shop_page();
  IF _g #>> '{page,hero,title}' IS DISTINCT FROM 'Probe 8160' OR (_g ->> 'version')::bigint <> _v OR NOT (_g ->> 'open')::boolean THEN RAISE EXCEPTION 'PROBE FAIL: people do not see the published page'; END IF;
  IF _g::text LIKE '%probeblock%' OR _g #> '{page,search,same}' IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: the search rules are handed out'; END IF;
  PERFORM pg_temp.mp_as(_a);
  IF public.admin_mp_page_version(_v) #>> '{hero,title}' <> 'Probe 8160' THEN RAISE EXCEPTION 'PROBE FAIL: version'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_audit x WHERE x.action = 'page_publish' AND x.actor = _a AND x.detail ->> 'version' = _v::text) THEN RAISE EXCEPTION 'PROBE FAIL: publish is not in the log'; END IF;

  -- ── refused documents ──
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_page_save(%L::jsonb, %s)', d.doc, _rev), d.code)
     FROM (VALUES ('[]', 'MP-PAGE-001'), ('{"money": {}}', 'MP-PAGE-004'), ('{"hero": []}', 'MP-PAGE-003'),
                  ('{"hero": {"photo": "javascript:alert(1)"}}', 'MP-PAGE-005'), ('{"seo": {"share": "http://x.y/z.jpg"}}', 'MP-PAGE-005'),
                  ('{"cats": [{"id": "a", "name": "A", "photo": "https://x.y/a\"b"}]}', 'MP-PAGE-005'),
                  ('{"look": {"accent": "red"}}', 'MP-PAGE-006'), ('{"cats": [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}]}', 'MP-PAGE-007'),
                  ('{"cats": [{"id": "a", "name": " "}]}', 'MP-PAGE-007'), ('{"who": {"buy": "everyone"}}', 'MP-PAGE-008'),
                  ('{"who": {"see": "all"}}', 'MP-PAGE-008'), ('{"search": {"blocked": [""]}}', 'MP-PAGE-010')) AS d(doc, code);

  -- ── who may ──
  UPDATE public.mp_page SET live = live || '{"who": {"guest": false, "buy": "selected", "sell": "off", "hearts": "all"}, "seo": {"index": true}}' WHERE id;
  PERFORM pg_temp.mp_as(NULL);
  IF public.mp_shop_open() OR public.mp_shop_public() OR public.mp_may('hearts') THEN RAISE EXCEPTION 'PROBE FAIL: a visitor gets in'; END IF;
  IF public.mp_shop_page() #> '{page,hero}' IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a closed shop hands out its page'; END IF;
  PERFORM pg_temp.mp_as(_m);
  IF NOT public.mp_shop_open() OR public.mp_may('buy') OR public.mp_may('sell') OR NOT public.mp_may('hearts') OR NOT public.mp_may('picture') OR public.mp_may('other') THEN RAISE EXCEPTION 'PROBE FAIL: what a member may do'; END IF;
  PERFORM pg_temp.mp_as(_s);
  IF NOT public.mp_may('buy') OR public.mp_may('sell') THEN RAISE EXCEPTION 'PROBE FAIL: what a listed member may do'; END IF;
  PERFORM pg_temp.mp_as(_a);
  IF NOT public.mp_may('buy') OR public.mp_may('sell') THEN RAISE EXCEPTION 'PROBE FAIL: what an admin may do'; END IF;
  UPDATE public.mp_page SET live = live || '{"who": {"guest": true}}' WHERE id;
  PERFORM pg_temp.mp_as(NULL);
  IF NOT public.mp_shop_open() OR NOT public.mp_shop_public() THEN RAISE EXCEPTION 'PROBE FAIL: an open shop is closed for visitors'; END IF;
  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'marketplace';
  PERFORM pg_temp.mp_as(_m);
  IF public.mp_shop_open() OR public.mp_may('hearts') THEN RAISE EXCEPTION 'PROBE FAIL: Off is not off'; END IF;

  RAISE NOTICE 'PROBE PASS: 8160 marketplace page';
END
$p$;

ROLLBACK;
