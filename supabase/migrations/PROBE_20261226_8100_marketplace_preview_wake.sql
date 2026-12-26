-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261226_8100 marketplace preview wake. WRITES NOTHING and SENDS NOTHING: one transaction, ROLLBACK
-- (pg_net sends a request only after COMMIT). FAILS before apply. The key used here is a made-up text.
-- PASS =
--   · structure: state row for this lane's branch, RLS on, no client table access; grants (admin_* authenticated only,
--     mp_preview_wake* no API role); task every 5 minutes on cron_run; job kind → sql handler;
--   · refusals: member and anon → MP-ADMIN-001 on all three admin calls; classic / wrong key → MP-WAKE-001;
--   · key: saved in the vault, replaced (one secret), status says key_set and never contains the key, audited;
--   · send: 'started' → one POST to this repository's deployments with this lane's branch, task market-preview,
--     auto_merge false; a second call at once sends nothing; the engine's own run works;
--   · answer: GitHub 401 → last_error + alarm market:preview-wake opens; 201 → error cleared, alarm closes;
--   · no key → 'no key', nothing sent.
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
    IF _e LIKE _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: a call gave "%" (wanted %)', _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: a call was accepted (wanted %)', _code;
END
$f$;

DO $p$
DECLARE
  _lane text := coalesce(current_setting('p32.lane', true), '');
  _branch text; _m uuid; _a uuid; _res jsonb; _t text; _n bigint; _q0 bigint; _id bigint; _body jsonb; _f text; _u uuid;
  _k1 constant text := 'github_pat_' || repeat('A', 60);
  _k2 constant text := 'github_pat_' || repeat('B', 60);
BEGIN
  IF _lane NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regclass('public.mp_preview_wake_state') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8100 is not applied'; END IF;
  _branch := CASE _lane WHEN 'production' THEN 'main' ELSE 'staging' END;

  -- ── structure ──
  IF (SELECT count(*) FROM public.mp_preview_wake_state WHERE branch = _branch) <> 1
     OR (SELECT count(*) FROM public.mp_preview_wake_state) <> 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: the state row is not this lane''s (%)', _branch;
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mp_preview_wake_state'::regclass)
     OR has_table_privilege('anon', 'public.mp_preview_wake_state', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.mp_preview_wake_state', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'PROBE FAIL: the state table is reachable by an API role';
  END IF;
  FOREACH _f IN ARRAY ARRAY['public.mp_preview_wake_run(boolean)', 'public.mp_preview_wake(jsonb)'] LOOP
    IF has_function_privilege('anon', _f, 'EXECUTE') OR has_function_privilege('authenticated', _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: % is callable by an API role', _f; END IF;
  END LOOP;
  FOREACH _f IN ARRAY ARRAY['public.admin_mp_preview_wake_status()', 'public.admin_mp_preview_key_set(text)', 'public.admin_mp_preview_start()'] LOOP
    IF has_function_privilege('anon', _f, 'EXECUTE') OR NOT has_function_privilege('authenticated', _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: grants of % are not as planned', _f; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'market-preview-wake' AND enabled AND schedule = '3-59/5 * * * *'
                   AND command = 'SELECT public.cron_run(''market-preview-wake'');')
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.market-preview-wake' AND enabled
                      AND handler = 'sql:public.mp_preview_wake') THEN
    RAISE EXCEPTION 'PROBE FAIL: the 5-minute task or its job kind is missing';
  END IF;

  -- ── people ──
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _m FROM public.profiles p
   WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text <> 'user') LIMIT 1;
  IF _a IS NULL OR _m IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: this lane has no admin or no member to test with'; END IF;

  -- ── refusals ──
  FOREACH _u IN ARRAY ARRAY[_m, NULL]::uuid[] LOOP
    PERFORM pg_temp.mp_as(_u);
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_preview_wake_status()', 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_preview_key_set(%L)', _k1), 'MP-ADMIN-001');
    PERFORM pg_temp.mp_expect('SELECT public.admin_mp_preview_start()', 'MP-ADMIN-001');
  END LOOP;
  PERFORM pg_temp.mp_as(_a);
  PERFORM pg_temp.mp_expect(format('SELECT public.admin_mp_preview_key_set(%L)', 'ghp_' || repeat('A', 36)), 'MP-WAKE-001');
  PERFORM pg_temp.mp_expect('SELECT public.admin_mp_preview_key_set(''hello'')', 'MP-WAKE-001');

  -- ── key ──
  PERFORM public.admin_mp_preview_key_set(_k1);
  _res := public.admin_mp_preview_key_set(E'  ' || _k2 || E'\n');
  IF NOT (_res ->> 'key_set')::boolean OR _res::text LIKE '%github_pat_%' THEN
    RAISE EXCEPTION 'PROBE FAIL: the status after saving is wrong or shows the key'; END IF;
  SELECT count(*), max(decrypted_secret) INTO _n, _t FROM vault.decrypted_secrets WHERE name = 'market:preview-wake-key';
  IF _n <> 1 OR _t <> _k2 THEN RAISE EXCEPTION 'PROBE FAIL: the vault does not hold exactly the last key (% rows)', _n; END IF;
  IF (SELECT count(*) FROM public.mp_audit WHERE actor = _a AND action = 'preview_key_saved' AND at = now()) <> 2
     OR EXISTS (SELECT 1 FROM public.mp_audit WHERE at = now() AND detail::text LIKE '%github_pat_%') THEN
    RAISE EXCEPTION 'PROBE FAIL: saving the key is not audited, or the log shows it'; END IF;

  -- ── send ──
  UPDATE public.mp_preview_wake_state SET last_wake_at = NULL, last_scan_at = NULL, last_request_id = NULL WHERE id;
  SELECT count(*) INTO _q0 FROM net.http_request_queue;
  _t := public.admin_mp_preview_start();
  IF _t <> 'started' THEN RAISE EXCEPTION 'PROBE FAIL: start answered "%"', _t; END IF;
  SELECT last_request_id INTO _id FROM public.mp_preview_wake_state WHERE id;
  SELECT convert_from(q.body, 'UTF8')::jsonb INTO _body FROM net.http_request_queue q
   WHERE q.id = _id AND q.method::text = 'POST'
     AND q.url = 'https://api.github.com/repos/50mmretinaworld/lens-lustre-learn/deployments'
     AND q.headers ->> 'Authorization' = 'Bearer ' || _k2;
  IF _body IS NULL OR _body ->> 'ref' <> _branch OR _body ->> 'task' <> 'market-preview' OR _body -> 'auto_merge' <> 'false'::jsonb
     OR _body -> 'required_contexts' <> '[]'::jsonb OR _body -> 'payload' -> 'scan' IS NULL OR _body::text LIKE '%github_pat_%' THEN
    RAISE EXCEPTION 'PROBE FAIL: the request to GitHub is not as planned'; END IF;
  IF public.admin_mp_preview_start() <> 'started a moment ago'
     OR (SELECT count(*) FROM net.http_request_queue) <> _q0 + 1 THEN
    RAISE EXCEPTION 'PROBE FAIL: a second start at once was sent too'; END IF;
  _id := public.cron_run('market-preview-wake');
  IF (SELECT status FROM public.jobs WHERE id = _id) IS DISTINCT FROM 'done' THEN
    RAISE EXCEPTION 'PROBE FAIL: the engine run ended % (%)', (SELECT status FROM public.jobs WHERE id = _id), (SELECT last_error FROM public.jobs WHERE id = _id); END IF;

  -- ── GitHub's answer ──
  UPDATE public.mp_preview_wake_state SET last_wake_at = now(), last_request_id = -8100 WHERE id;
  INSERT INTO net._http_response (id, status_code, timed_out) VALUES (-8100, 401, false);
  PERFORM public.mp_preview_wake_run(false);   -- reads the answer
  IF (SELECT last_error FROM public.mp_preview_wake_state WHERE id) IS DISTINCT FROM 'GitHub answered 401'
     OR NOT EXISTS (SELECT 1 FROM public.ops_alarms WHERE alarm_key = 'market:preview-wake' AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'PROBE FAIL: a refused key raises no alarm'; END IF;
  UPDATE public.mp_preview_wake_state SET last_wake_at = now(), last_request_id = -8101 WHERE id;
  INSERT INTO net._http_response (id, status_code, timed_out) VALUES (-8101, 201, false);
  PERFORM public.mp_preview_wake_run(false);
  IF (SELECT last_error FROM public.mp_preview_wake_state WHERE id) IS NOT NULL
     OR (SELECT last_ok_at FROM public.mp_preview_wake_state WHERE id) IS NULL
     OR EXISTS (SELECT 1 FROM public.ops_alarms WHERE alarm_key = 'market:preview-wake' AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'PROBE FAIL: a good answer does not clear the alarm'; END IF;

  -- ── no key ──
  _res := public.admin_mp_preview_key_set('');
  SELECT count(*) INTO _q0 FROM net.http_request_queue;
  UPDATE public.mp_preview_wake_state SET last_wake_at = NULL WHERE id;
  IF (_res ->> 'key_set')::boolean OR public.admin_mp_preview_start() <> 'no key'
     OR (SELECT count(*) FROM net.http_request_queue) <> _q0 THEN
    RAISE EXCEPTION 'PROBE FAIL: without a key something was sent'; END IF;

  RAISE NOTICE 'PROBE PASS 20261226_8100 (%): structure + grants, member/anon refused, wrong keys refused, key kept only in the vault and audited, one start = one request for branch %, no double start, engine run done, 401 raises and 201 clears the alarm, no key = nothing sent', _lane, _branch;
END
$p$;

ROLLBACK;
