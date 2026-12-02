-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261202_7500 push reminder / new audiences / automatic messages. WRITES NOTHING (one transaction,
-- ROLLBACK; no push leaves: nothing is committed, so the job engine never sees a job). FAILS before apply.
--   C1 structure: objects, grants (admin functions authenticated-only, helpers no client role), tables closed to
--      clients, three automatic messages Off, the daily job booked, the reminder trigger present.
--   C2 every new audience resolves (counts printed): new 7/30, inactive 30/60/90, entered / not entered (newest
--      competition), place (most common country; + its most common city).
--   C3 as a real admin: a draft with a reminder saves and lists it back; a bad reminder is refused; then the send
--      is simulated (claim → finish, one member with a phone) → the reminder is booked 24 h after the start,
--      audience "not_opened"; that member is in it until the receipt is marked opened.
--   C4 automatic: admin saves all three On, runs each (rolled back) — waiting count = what was queued;
--      the daily job runs and books the next day. Ordinary member refused.
-- Prints counts only.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _admin uuid; _member uuid; _phone uuid; _id bigint; _child record; _n bigint; _m bigint; _ok boolean;
  _comp uuid; _country text; _city text; _d bigint; _note text; k text; _list jsonb;
  f text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;

  -- C1 ──────────────────────────────────────────────────────────────────────────
  IF to_regclass('public.push_automations') IS NULL OR to_regclass('public.push_automation_log') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL C1: 7500 not applied';
  END IF;
  FOREACH f IN ARRAY ARRAY['public.admin_push_places()', 'public.admin_push_automations()',
                           'public.admin_push_automation_save(text, jsonb)', 'public.admin_push_automation_run_now(text)',
                           'public.admin_push_broadcasts(text, integer, integer)', 'public.admin_push_broadcast_save(bigint, jsonb)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL C1: % grants', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.push_auto_run(text)', 'public.push_auto_daily(jsonb)', 'public.push_auto_candidates(text)',
                           'public.push_reminder_check(jsonb)', 'public.push_audience_members(jsonb)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL C1: % callable by a client role', f;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.push_automations', 'SELECT')
     OR has_table_privilege('anon', 'public.push_automation_log', 'SELECT') THEN
    RAISE EXCEPTION 'PROBE FAIL C1: automatic-message tables open to clients';
  END IF;
  SELECT count(*) INTO _n FROM public.jobs WHERE kind = 'push.auto_daily' AND status = 'queued';
  RAISE NOTICE 'C1 automatic messages On: % · daily job queued: % (next %) · job engine: %',
    (SELECT count(*) FROM public.push_automations WHERE enabled), _n,
    (SELECT min(run_at) FROM public.jobs WHERE kind = 'push.auto_daily' AND status = 'queued'),
    coalesce((SELECT value FROM public.system_flags WHERE key = 'job_engine'), false);
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL C1: % daily jobs queued (want 1)', _n; END IF;

  -- C2 ──────────────────────────────────────────────────────────────────────────
  SELECT id INTO _comp FROM public.competitions ORDER BY starts_at DESC NULLS LAST LIMIT 1;
  SELECT initcap(lower(btrim(country))) INTO _country FROM public.profiles
   WHERE btrim(coalesce(country, '')) <> '' GROUP BY 1 ORDER BY count(*) DESC LIMIT 1;
  SELECT initcap(lower(btrim(coalesce(nullif(btrim(current_city), ''), city)))) INTO _city FROM public.profiles
   WHERE lower(btrim(coalesce(country, ''))) = lower(coalesce(_country, '')) AND btrim(coalesce(current_city, city, '')) <> ''
   GROUP BY 1 ORDER BY count(*) DESC LIMIT 1;
  RAISE NOTICE 'C2 new 7d % · new 30d % · not seen 30d % · 60d % · 90d %',
    (SELECT count(*) FROM public.push_audience_members(public.push_audience_check('{"kind":"new","days":7}'))),
    (SELECT count(*) FROM public.push_audience_members(public.push_audience_check('{"kind":"new","days":30}'))),
    (SELECT count(*) FROM public.push_audience_members(public.push_audience_check('{"kind":"inactive","days":30}'))),
    (SELECT count(*) FROM public.push_audience_members(public.push_audience_check('{"kind":"inactive","days":60}'))),
    (SELECT count(*) FROM public.push_audience_members(public.push_audience_check('{"kind":"inactive","days":90}')));
  IF _comp IS NOT NULL THEN
    SELECT count(*) INTO _n FROM public.push_audience_members(public.push_audience_check(
      jsonb_build_object('kind', 'entered', 'competition', _comp)));
    SELECT count(*) INTO _m FROM public.push_audience_members(public.push_audience_check(
      jsonb_build_object('kind', 'not_entered', 'competition', _comp)));
    IF _n + _m <> (SELECT count(*) FROM public.profiles) THEN
      RAISE EXCEPTION 'PROBE FAIL C2: entered (%) + not entered (%) <> all members', _n, _m;
    END IF;
    RAISE NOTICE 'C2 newest competition: entered % · not entered %', _n, _m;
  END IF;
  IF _country IS NOT NULL THEN
    RAISE NOTICE 'C2 place: country (top) % members · with its top city % members',
      (SELECT count(*) FROM public.push_audience_members(public.push_audience_check(jsonb_build_object('kind', 'place', 'country', _country)))),
      (SELECT count(*) FROM public.push_audience_members(public.push_audience_check(
         jsonb_build_object('kind', 'place', 'country', _country, 'city', coalesce(_city, '')))));
  END IF;
  _ok := false;
  BEGIN PERFORM public.push_audience_check('{"kind":"inactive","days":5}'); EXCEPTION WHEN others THEN _ok := true; END;
  IF NOT _ok THEN RAISE EXCEPTION 'PROBE FAIL C2: inactive 5 days accepted'; END IF;

  SELECT r.user_id INTO _admin FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT u.id INTO _member FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id) LIMIT 1;
  SELECT a.member_id INTO _phone FROM public.push_audience_members('{"kind":"all"}'::jsonb) a
   WHERE a.eligible AND EXISTS (SELECT 1 FROM public.push_tokens t WHERE t.user_id = a.member_id) LIMIT 1;
  IF _admin IS NULL THEN
    RAISE NOTICE 'PROBE PASS (C1–C2 only: no admin on this lane)';
    RETURN;
  END IF;

  -- C3 ──────────────────────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', _admin::text, true);
  SET LOCAL ROLE authenticated;
  _ok := false;
  BEGIN
    PERFORM public.admin_push_broadcast_save(NULL, jsonb_build_object('title', 'Probe', 'audience', '{"kind":"all"}'::jsonb,
      'reminder', jsonb_build_object('after_hours', 5, 'title', 'x')));
  EXCEPTION WHEN others THEN _ok := true; END;
  IF NOT _ok THEN RESET ROLE; RAISE EXCEPTION 'PROBE FAIL C3: reminder after 5 hours accepted'; END IF;
  _id := public.admin_push_broadcast_save(NULL, jsonb_build_object(
    'title', 'Probe 7500 {name}', 'body', 'probe', 'audience',
    CASE WHEN _phone IS NULL THEN '{"kind":"all"}'::jsonb ELSE jsonb_build_object('kind', 'members', 'ids', jsonb_build_array(_phone)) END,
    'reminder', jsonb_build_object('after_hours', 24, 'title', 'Probe reminder', 'body', 'still time')));
  SELECT to_jsonb(x) INTO _list FROM public.admin_push_broadcasts('drafts', 200, 0) x WHERE x.id = _id;
  RESET ROLE;
  IF _list IS NULL OR (_list->'reminder'->>'after_hours')::int <> 24 THEN
    RAISE EXCEPTION 'PROBE FAIL C3: draft list does not carry the reminder (%)', _list->'reminder';
  END IF;

  IF _phone IS NOT NULL AND coalesce((SELECT value FROM public.system_flags WHERE key = 'job_engine'), false) THEN
    UPDATE public.push_broadcasts SET status = 'scheduled', scheduled_at = now(), sent_by = _admin WHERE id = _id;
    IF NOT public.push_broadcast_claim(_id) THEN RAISE EXCEPTION 'PROBE FAIL C3: claim refused'; END IF;
    SELECT d.id INTO _d FROM public.notification_deliveries d WHERE d.broadcast_id = _id AND d.user_id = _phone;
    PERFORM public.push_broadcast_finish(_id, jsonb_build_array(jsonb_build_object('d', _d, 'ok', 1, 'failed', 0, 'removed', 0)), NULL);
    SELECT b.* INTO _child FROM public.push_broadcasts b WHERE b.reminder_of = _id;
    IF _child.id IS NULL OR _child.status <> 'scheduled' OR _child.audience->>'kind' <> 'not_opened'
       OR abs(extract(epoch FROM _child.scheduled_at - ((SELECT started_at FROM public.push_broadcasts WHERE id = _id) + interval '24 hours'))) > 5
       OR NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = _child.job_id AND j.status = 'queued') THEN
      RAISE EXCEPTION 'PROBE FAIL C3: reminder not booked right (%)', to_jsonb(_child);
    END IF;
    -- "has not opened the app since" counts too: pretend the member was last seen before the send
    UPDATE public.profiles SET last_active_at = now() - interval '1 day' WHERE id = _phone;
    IF NOT EXISTS (SELECT 1 FROM public.push_audience_members(_child.audience) a WHERE a.member_id = _phone) THEN
      RAISE EXCEPTION 'PROBE FAIL C3: member who did not open is not in the reminder';
    END IF;
    UPDATE public.notification_deliveries SET opened_at = now() WHERE id = _d;
    IF EXISTS (SELECT 1 FROM public.push_audience_members(_child.audience) a WHERE a.member_id = _phone) THEN
      RAISE EXCEPTION 'PROBE FAIL C3: member who opened is still in the reminder';
    END IF;
    RAISE NOTICE 'C3 reminder booked for % (24 h after the start), opener left out', _child.scheduled_at;
  ELSE
    RAISE NOTICE 'C3 send simulation skipped (phone member: %, job engine on: %)', _phone IS NOT NULL,
      coalesce((SELECT value FROM public.system_flags WHERE key = 'job_engine'), false);
  END IF;

  -- C4 ──────────────────────────────────────────────────────────────────────────
  SET LOCAL ROLE authenticated;
  FOREACH k IN ARRAY ARRAY['welcome_1', 'welcome_3', 'closing'] LOOP
    PERFORM public.admin_push_automation_save(k, jsonb_build_object('enabled', true,
      'title', (SELECT a.title FROM public.admin_push_automations() a WHERE a.key = k),
      'body', (SELECT a.body FROM public.admin_push_automations() a WHERE a.key = k),
      'link', (SELECT coalesce(a.link, '') FROM public.admin_push_automations() a WHERE a.key = k)));
  END LOOP;
  RESET ROLE;
  FOREACH k IN ARRAY ARRAY['welcome_1', 'welcome_3', 'closing'] LOOP
    SELECT count(*) INTO _n FROM public.push_auto_candidates(k);
    SET LOCAL ROLE authenticated;
    _note := public.admin_push_automation_run_now(k);
    RESET ROLE;
    SELECT CASE WHEN k = 'closing' THEN count(*) ELSE coalesce(sum(jsonb_array_length(b.audience->'ids')), 0) END INTO _m
      FROM public.push_broadcasts b WHERE b.auto_key = k AND b.status = 'scheduled';
    IF _m <> least(_n, CASE WHEN k = 'closing' THEN 5 ELSE 500 END) OR (SELECT count(*) FROM public.push_auto_candidates(k)) > greatest(_n - _m, 0) THEN
      RAISE EXCEPTION 'PROBE FAIL C4: % waiting % but queued % (%)', k, _n, _m, _note;
    END IF;
    RAISE NOTICE 'C4 % waiting % → queued % · "%"', k, _n, _m, _note;
  END LOOP;
  PERFORM public.push_auto_daily('{}'::jsonb);
  IF (SELECT count(*) FROM public.jobs WHERE kind = 'push.auto_daily' AND status = 'queued') < 1 THEN
    RAISE EXCEPTION 'PROBE FAIL C4: daily job did not book the next day';
  END IF;
  IF _member IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', _member, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', _member::text, true);
    SET LOCAL ROLE authenticated;
    _ok := false;
    BEGIN PERFORM public.admin_push_automations(); EXCEPTION WHEN others THEN _ok := true; END;
    RESET ROLE;
    IF NOT _ok THEN RAISE EXCEPTION 'PROBE FAIL C4: an ordinary member read the automatic messages'; END IF;
  END IF;

  RAISE NOTICE 'PROBE PASS: C1 structure, C2 audiences, C3 reminder, C4 automatic messages (member check %)',
    CASE WHEN _member IS NULL THEN 'skipped' ELSE 'tested' END;
END
$p$;

ROLLBACK;
