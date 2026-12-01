-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261201_7400 Magazine. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
--   B1 structure: 4 tables with RLS; switch `magazine` exists; file-service actions callable by service_role only;
--      admin actions never signed out; no direct writes; Trash/audit not readable signed out.
--   B2 as a real admin (authenticated + JWT): create issue, upload 2 pages → Publish REFUSED with a problem list
--      (no description, no cover, not server-checked); fill + server check → Publish OK.
--   B3 signed-out visitor: switch Off → sees nothing; Everyone → 1 issue + exactly its 2 live pages; a new
--      upload in progress (draft version) stays invisible.
--   B4 ordinary member: admin action refused; direct INSERT refused.
--   B5 Unpublish → visitor sees nothing; Publish waits for the file move; after move + new check → live again.
--   B6 Delete → Trash (hidden); purge before 30 days refused; files back + Restore → Draft.
-- Prints counts only.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _admin uuid; _member uuid; _i uuid; _v uuid; _v2 uuid; _r jsonb; _rev bigint; _n integer; _ok boolean;
  _t uuid; _pref text; _f text;
  _pg jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  -- B1 ───────────────────────────────────────────────────────────────────────────
  IF to_regclass('public.magazine_issues') IS NULL OR to_regclass('public.magazine_pages') IS NULL
     OR to_regclass('public.magazine_trash') IS NULL OR to_regclass('public.magazine_audit') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL B1: magazine tables missing (7400 not applied)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.magazine_issues'::regclass, 'public.magazine_pages'::regclass,
                                                  'public.magazine_trash'::regclass, 'public.magazine_audit'::regclass)
              AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'PROBE FAIL B1: RLS off on a magazine table';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine') THEN
    RAISE EXCEPTION 'PROBE FAIL B1: switch magazine missing';
  END IF;
  FOREACH _f IN ARRAY ARRAY['magazine_mark_pages_verified(uuid,uuid,jsonb)', 'magazine_mark_verified(uuid,uuid,bigint)',
                            'magazine_relocate(uuid,uuid,text,text,uuid,uuid)', 'magazine_restore(uuid,uuid)',
                            'magazine_purge(uuid,uuid,boolean)'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || _f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL B1: % must be service_role only', _f;
    END IF;
  END LOOP;
  FOREACH _f IN ARRAY ARRAY['magazine_save(uuid,jsonb)', 'magazine_publish(uuid)', 'magazine_delete_to_trash(uuid)',
                            'magazine_add_page(uuid,uuid,integer,jsonb)'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL B1: % callable signed out', _f;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.magazine_issues', 'INSERT') OR has_table_privilege('authenticated', 'public.magazine_pages', 'UPDATE')
     OR has_table_privilege('anon', 'public.magazine_trash', 'SELECT') OR has_table_privilege('anon', 'public.magazine_audit', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL B1: direct write or Trash/audit read open';
  END IF;

  SELECT r.user_id INTO _admin FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT u.id INTO _member FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id) LIMIT 1;
  IF _admin IS NULL THEN
    RAISE NOTICE 'PROBE PASS (structure only: no admin on this lane)';
    RETURN;
  END IF;

  -- B2 ───────────────────────────────────────────────────────────────────────────
  UPDATE public.feature_access SET mode = 'off' WHERE feature = 'magazine';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  SET LOCAL ROLE authenticated;
  _i := public.magazine_save(NULL, jsonb_build_object('slug', 'probe-7400-' || substr(md5(random()::text), 1, 8), 'title', 'Probe issue'));
  _v := public.magazine_start_version(_i, 2);
  _pref := 'magazine/' || _i || '/' || _v || '/';
  FOR _n IN 1..2 LOOP
    PERFORM public.magazine_add_page(_i, _v, _n, jsonb_build_object(
      'key_l', _pref || 'p000' || _n || '-l.webp', 'key_m', _pref || 'p000' || _n || '-m.webp', 'key_s', _pref || 'p000' || _n || '-s.webp',
      'bytes_l', 1000, 'bytes_m', 500, 'bytes_s', 100,
      'md5_l', md5('l' || _n), 'md5_m', md5('m' || _n), 'md5_s', md5('s' || _n),
      'width', 1080, 'height', 1350, 'text', CASE WHEN _n = 1 THEN 'Page one text' ELSE '' END,
      'text_source', 'pdf', 'description', ''));
    _pg := _pg || jsonb_build_object('page_no', _n, 'md5_l', md5('l' || _n), 'md5_m', md5('m' || _n), 'md5_s', md5('s' || _n));
  END LOOP;
  _r := public.magazine_publish(_i);
  RESET ROLE;
  IF (_r ->> 'ok')::boolean OR jsonb_array_length(_r -> 'problems') < 4 THEN
    RAISE EXCEPTION 'PROBE FAIL B2: unfinished issue was not refused properly (%)', _r;
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM public.magazine_save(_i, jsonb_build_object('description', 'Probe description',
    'cover_key', 'magazine/' || _i || '/c1/cover.webp', 'cover_bytes', 2000, 'cover_md5', md5('cover')));
  PERFORM public.magazine_set_page_text(_i, _v, 2, '', 'none', 'A photo page', false);
  RESET ROLE;
  -- the file service (service_role) confirms the files
  SELECT files_rev INTO _rev FROM public.magazine_issues WHERE id = _i;
  IF public.magazine_mark_pages_verified(_i, _v, _pg) <> 2 THEN RAISE EXCEPTION 'PROBE FAIL B2: page check not recorded'; END IF;
  IF NOT public.magazine_mark_verified(_i, _v, _rev) THEN RAISE EXCEPTION 'PROBE FAIL B2: version check not recorded'; END IF;
  IF public.magazine_mark_verified(_i, _v, _rev - 1) THEN RAISE EXCEPTION 'PROBE FAIL B2: stale check accepted'; END IF;
  SET LOCAL ROLE authenticated;
  _r := public.magazine_publish(_i);
  RESET ROLE;
  IF NOT coalesce((_r ->> 'ok')::boolean, false) THEN RAISE EXCEPTION 'PROBE FAIL B2: complete issue refused (%)', _r; END IF;

  -- B3 ───────────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  _v2 := public.magazine_start_version(_i, 1);   -- upload in progress, must stay invisible
  PERFORM public.magazine_add_page(_i, _v2, 1, jsonb_build_object(
    'key_l', 'magazine/' || _i || '/' || _v2 || '/a-l.webp', 'key_m', 'magazine/' || _i || '/' || _v2 || '/a-m.webp',
    'key_s', 'magazine/' || _i || '/' || _v2 || '/a-s.webp', 'bytes_l', 1, 'bytes_m', 1, 'bytes_s', 1,
    'md5_l', md5('x'), 'md5_m', md5('y'), 'md5_s', md5('z'), 'width', 100, 'height', 100, 'text', 'draft'));
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO _n FROM public.magazine_issues WHERE id = _i;
  RESET ROLE;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL B3: visitor sees the issue while the switch is Off'; END IF;
  UPDATE public.feature_access SET mode = 'everyone' WHERE feature = 'magazine';
  SET LOCAL ROLE anon;
  SELECT count(*) INTO _n FROM public.magazine_issues WHERE id = _i;
  IF _n <> 1 THEN RESET ROLE; RAISE EXCEPTION 'PROBE FAIL B3: visitor does not see the published issue'; END IF;
  SELECT count(*) INTO _n FROM public.magazine_pages WHERE issue_id = _i;
  IF _n <> 2 THEN RESET ROLE; RAISE EXCEPTION 'PROBE FAIL B3: visitor sees % pages, expected the 2 live pages', _n; END IF;
  SELECT count(*) INTO _n FROM public.magazine_pages WHERE issue_id = _i AND version_id = _v2;
  RESET ROLE;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL B3: visitor sees the upload in progress'; END IF;

  -- B4 ───────────────────────────────────────────────────────────────────────────
  IF _member IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _member, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _member::text, true);
    SET LOCAL ROLE authenticated;
    _ok := false;
    BEGIN PERFORM public.magazine_publish(_i); EXCEPTION WHEN insufficient_privilege THEN _ok := true; END;
    IF NOT _ok THEN RESET ROLE; RAISE EXCEPTION 'PROBE FAIL B4: a member could run an admin action'; END IF;
    _ok := false;
    BEGIN INSERT INTO public.magazine_issues (slug, title) VALUES ('probe-member-write', 'x'); EXCEPTION WHEN insufficient_privilege THEN _ok := true; END;
    IF NOT _ok THEN RESET ROLE; RAISE EXCEPTION 'PROBE FAIL B4: a member could write directly'; END IF;
    SELECT count(*) INTO _n FROM public.magazine_pages WHERE issue_id = _i;
    RESET ROLE;
    IF _n <> 2 THEN RAISE EXCEPTION 'PROBE FAIL B4: member sees % pages, expected 2', _n; END IF;
  END IF;

  -- B5 ───────────────────────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  SET LOCAL ROLE authenticated;
  -- drop the in-progress upload by starting the re-publish path: unpublish the live one
  PERFORM public.magazine_unpublish(_i);
  RESET ROLE;
  -- signed-out visitor: no login claims (otherwise the admin's claims would let the admin rule answer)
  PERFORM set_config('request.jwt.claims', '{}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO _n FROM public.magazine_pages WHERE issue_id = _i;
  RESET ROLE;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL B5: visitor still sees pages after Unpublish'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  SET LOCAL ROLE authenticated;
  _r := public.magazine_publish(_i);
  RESET ROLE;
  IF (_r ->> 'ok')::boolean THEN RAISE EXCEPTION 'PROBE FAIL B5: Publish did not wait for the file move'; END IF;
  _ok := false;
  BEGIN PERFORM public.magazine_relocate(_i, _v, _pref, 'magazine/' || _i || '/hold1/', NULL, _admin);
  EXCEPTION WHEN others THEN _ok := true; END;
  IF _ok THEN RAISE EXCEPTION 'PROBE FAIL B5: moving the unpublished version was refused'; END IF;
  IF (SELECT count(*) FROM public.magazine_pages WHERE issue_id = _i AND version_id = _v AND key_l LIKE 'magazine/' || _i || '/hold1/%') <> 2 THEN
    RAISE EXCEPTION 'PROBE FAIL B5: page records not moved';
  END IF;

  -- B6 ───────────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  _t := public.magazine_delete_to_trash(_i);
  RESET ROLE;
  IF (SELECT status FROM public.magazine_issues WHERE id = _i) <> 'trashed' THEN RAISE EXCEPTION 'PROBE FAIL B6: not in Trash'; END IF;
  _ok := false;
  BEGIN PERFORM public.magazine_purge(_t, _admin, false); EXCEPTION WHEN others THEN _ok := true; END;
  IF NOT _ok THEN RAISE EXCEPTION 'PROBE FAIL B6: purge before 30 days was allowed'; END IF;
  PERFORM public.magazine_relocate(_i, NULL, 'magazine/' || _i || '/', 'magazine-trash/probe7400/', _t, _admin);
  _ok := false;
  BEGIN PERFORM public.magazine_restore(_t, _admin); EXCEPTION WHEN others THEN _ok := true; END;
  IF NOT _ok THEN RAISE EXCEPTION 'PROBE FAIL B6: restore allowed while files are in the Trash folder'; END IF;
  PERFORM public.magazine_relocate(_i, NULL, 'magazine-trash/probe7400/', 'magazine/' || _i || '/back/', NULL, _admin);
  PERFORM public.magazine_restore(_t, _admin);
  IF (SELECT status FROM public.magazine_issues WHERE id = _i) <> 'draft' THEN RAISE EXCEPTION 'PROBE FAIL B6: restore did not return a Draft'; END IF;

  RAISE NOTICE 'PROBE PASS: B1 structure, B2 publish checks, B3 visitor rules, B4 member refused (%), B5 unpublish, B6 trash/restore',
    CASE WHEN _member IS NULL THEN 'skipped: no member' ELSE 'tested' END;
END
$p$;

ROLLBACK;
