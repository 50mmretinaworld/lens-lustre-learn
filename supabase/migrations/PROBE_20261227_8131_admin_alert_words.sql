-- PROBE · 20261227_8131. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS = an automatic flag and one
-- member give "New report", a second member gives "2 people"; no unread report alert is without its case; grants unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
DO $probe$
DECLARE _u uuid[]; _case uuid; _t text; _x uuid := gen_random_uuid();
BEGIN
  SELECT array_agg(q.id) INTO _u FROM (SELECT id FROM auth.users ORDER BY created_at LIMIT 2) q;
  _case := public.report_case_add('comment', 'post_comment:' || _x, _x, NULL, '{"text":"probe"}', 'comment_reports', 'probe-1', NULL, 'ai_flag', NULL, now());
  PERFORM public.report_case_add('comment', 'post_comment:' || _x, _x, NULL, '{"text":"probe"}', 'comment_reports', 'probe-2', _u[1], 'Spam', NULL, now());
  SELECT title INTO _t FROM public.admin_notifications WHERE reference_id = _case AND NOT is_read;
  IF _t IS DISTINCT FROM 'New report: comment' THEN RAISE EXCEPTION 'PROBE FAIL: the automatic check is counted as a person (%)', _t; END IF;
  PERFORM public.report_case_add('comment', 'post_comment:' || _x, _x, NULL, '{"text":"probe"}', 'comment_reports', 'probe-3', _u[2], 'Spam', NULL, now());
  SELECT title INTO _t FROM public.admin_notifications WHERE reference_id = _case AND NOT is_read;
  IF _t IS DISTINCT FROM '2 people reported a comment' THEN RAISE EXCEPTION 'PROBE FAIL: wanted 2 people, got "%"', _t; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_notifications n WHERE NOT n.is_read AND n.type IN ('post_report', 'comment_report')
             AND NOT EXISTS (SELECT 1 FROM public.admin_report_cases c WHERE c.id = n.reference_id)) THEN
    RAISE EXCEPTION 'PROBE FAIL: an unread report alert opens no report';
  END IF;
  IF has_function_privilege('authenticated', 'public.report_case_add(text,text,uuid,uuid,jsonb,text,text,uuid,text,text,timestamptz,boolean)', 'EXECUTE')
    THEN RAISE EXCEPTION 'PROBE FAIL: report_case_add is callable by a member'; END IF;
  RAISE NOTICE 'PROBE 8131: PASS';
END
$probe$;
ROLLBACK;
