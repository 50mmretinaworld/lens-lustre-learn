-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8290 marketplace: Publish later, words that must not be empty, versions, e-mail words.
-- WRITES NOTHING: one transaction, ROLLBACK (the mail queue and the bell are inside it, so nobody gets anything).
-- FAILS before apply.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _t text; _j jsonb; _n bigint; _rev integer; _live jsonb; _e text; _src text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  IF to_regprocedure('public.admin_mp_page_plan(timestamptz)') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8290 is not applied'; END IF;

  -- who may call what
  FOREACH _t IN ARRAY ARRAY['admin_mp_page_plan(timestamptz)', 'admin_mp_mails()', 'admin_mp_mails_save(jsonb)', 'admin_mp_mail_test(text,jsonb)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: % is not for signed-in members only (the admin check is inside)', _t;
    END IF;
  END LOOP;
  FOREACH _t IN ARRAY ARRAY['mp_page_plan_run(jsonb)', 'mp_page_ready(jsonb)', 'mp_page_ready_check(jsonb)', 'mp_page_diff(jsonb,jsonb)', 'mp_mails_check(jsonb)',
                            'mp_mail_fill(text,text,text,text,boolean)', 'mp_buyer_body_html(text,text,text,text,text)', 'mp_news_words(text,text,text,text)', 'mp_mail_sample(uuid)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'PROBE FAIL: a member may call %', _t;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks t WHERE t.task = 'marketplace-page-plan' AND t.enabled AND t.schedule = '*/5 * * * *')
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds k WHERE k.kind = 'cron.marketplace-page-plan' AND k.handler = 'sql:public.mp_page_plan_run') THEN
    RAISE EXCEPTION 'PROBE FAIL: the 5-minute task is not in place';
  END IF;

  -- every patched function carries its change (and 8330's receipt, when 8330 is applied, is still there)
  FOREACH _t IN ARRAY ARRAY['admin_mp_page()', 'admin_mp_page_save(jsonb,integer)', 'admin_mp_page_publish(integer,text)', 'mp_buyer_mail(uuid,text)', 'mp_checkout_mail(uuid,text)', 'tg_mp_photos_news()'] LOOP
    _src := pg_get_functiondef(('public.' || _t)::regprocedure);
    IF position('8290' IN _src) = 0 AND position('mp_page_ready_check' IN _src) = 0 AND position('plan_at = NULL' IN _src) = 0 THEN RAISE EXCEPTION 'PROBE FAIL: % was not changed', _t; END IF;
  END LOOP;
  IF to_regprocedure('public.mp_receipt_html(uuid[])') IS NOT NULL
     AND position('mp_receipt_html' IN pg_get_functiondef('public.mp_buyer_mail(uuid,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'PROBE FAIL: the receipt of 8330 left the buyer e-mail';
  END IF;

  -- the rules, without any data
  IF public.mp_page_ready('{"words": {"buy": " "}, "lic": {"std": {"name": ""}}}') <> ARRAY['Buy button is empty', 'Name of the first licence is empty']
     OR cardinality(public.mp_page_ready('{"hero": {}, "notice": {"from": "2027-01-05", "to": "2027-01-10", "to_page": "/marketplace"}}')) <> 0
     OR public.mp_page_ready('{"notice": {"to_page": "https://othersite.com"}}') <> ARRAY['Notice bar: the button opens only a page of this site'] THEN
    RAISE EXCEPTION 'PROBE FAIL: the ready rules';
  END IF;
  IF public.mp_page_diff(NULL, '{}') IS NOT NULL
     OR public.mp_page_diff('{"sections": [1, 2, 3], "hideEmpty": true}', '{"sections": [1, 3, 2], "hideEmpty": false}') <> ARRAY['hideEmpty=false', 'sections#2'] THEN
    RAISE EXCEPTION 'PROBE FAIL: the version difference';
  END IF;
  IF public.mp_mail_fill(E'Hi {name}\n{licence}', 'A "B"', NULL, '50MM-1', true) <> 'Hi A &quot;B&quot;<br/>50MM-1'
     OR public.mp_mail_fill('{photo}', '{photo}', '<x>', NULL, false) <> '<x>' THEN
    RAISE EXCEPTION 'PROBE FAIL: filling the placeholders';
  END IF;
  BEGIN
    PERFORM public.mp_mails_check('{"buyer": {"body": "a\u0007b"}}');
    RAISE EXCEPTION 'PROBE FAIL: a control letter was taken';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- as an admin: the plan, the refusal by name, the planned run, the words
  SELECT r.user_id INTO _a FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id AND u.email IS NOT NULL WHERE r.role::text = 'admin'
     AND NOT EXISTS (SELECT 1 FROM public.suppressed_emails e WHERE e.email = lower(u.email)) LIMIT 1;
  IF _a IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: no admin to test with'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);

  SELECT g.rev, g.live INTO _rev, _live FROM public.mp_page g WHERE g.id;
  _rev := public.admin_mp_page_save(jsonb_set(jsonb_set(_live, '{words}', coalesce(_live -> 'words', '{}')), '{words,buy}', '""'), _rev);
  BEGIN
    PERFORM public.admin_mp_page_publish(_rev, NULL);
    RAISE EXCEPTION 'PROBE FAIL: an empty Buy button was published';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF position('Buy button is empty' IN _e) = 0 THEN RAISE EXCEPTION 'PROBE FAIL: the refusal does not name the box: %', _e; END IF;
  END;
  BEGIN
    PERFORM public.admin_mp_page_plan(now() + interval '1 hour');
    RAISE EXCEPTION 'PROBE FAIL: an empty Buy button was planned';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  _rev := public.admin_mp_page_save(jsonb_set(jsonb_set(_live, '{hero}', coalesce(_live -> 'hero', '{}')), '{hero,title}', '"Probe 8290"'), _rev);
  _j := public.admin_mp_page_plan(now() + interval '1 hour');
  IF (SELECT g.plan_at FROM public.mp_page g WHERE g.id) IS NULL OR (public.admin_mp_page() ->> 'plan_at') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: the plan was not kept'; END IF;
  IF public.mp_page_plan_run() <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a plan ran before its time'; END IF;
  UPDATE public.mp_page g SET plan_at = now() - interval '1 minute' WHERE g.id;
  _n := public.mp_page_plan_run();            -- its own statement: a read in the same one does not see the change yet
  IF _n <> 1 OR (SELECT g.live #>> '{hero,title}' FROM public.mp_page g WHERE g.id) <> 'Probe 8290'
     OR (SELECT g.draft FROM public.mp_page g WHERE g.id) IS NOT NULL OR (SELECT g.plan_at FROM public.mp_page g WHERE g.id) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: the planned run did not publish the draft';
  END IF;
  _j := public.admin_mp_page();
  IF NOT (_j #> '{versions,0,same}')::boolean OR NOT (_j #> '{versions,0,changed}') ? 'hero.title' THEN
    RAISE EXCEPTION 'PROBE FAIL: the newest version does not say what changed: %', _j #> '{versions,0}';
  END IF;

  _j := public.admin_mp_mails_save('{"buyer": {"subject": " Your licence ", "body": "Thank you, {name}. {photo}: {licence}."}, "live": {"subject": "", "body": "{photo} sells now"}}');
  IF _j #>> '{mails,buyer,subject}' <> 'Your licence' OR _j -> 'sample' IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: the e-mail words were not kept'; END IF;
  IF public.mp_news_words('shop_photo_live', 'body', 'Boats', NULL) <> 'Boats sells now' OR public.mp_news_words('shop_photo_live', 'subject', 'Boats', NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: the photographer words';
  END IF;
  PERFORM public.admin_mp_mail_test('buyer', '{"subject": "Test", "body": "Hi {name}"}');
  SELECT count(*) INTO _n FROM public.email_send_log e WHERE e.template_name = 'marketplace-licence-test' AND e.created_at >= now();
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: the test e-mail did not go to the queue'; END IF;

  RAISE NOTICE 'PROBE PASS: 8290';
END
$p$;

ROLLBACK;
