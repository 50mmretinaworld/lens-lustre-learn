-- PROBE · 20261228_8150. WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. PASS = versions are kept as told, the
-- private link opens a draft and nothing else, a due draft is published once and a later one is not, grants are as meant.
-- The probe article carries notification_sent = true, so no member notice is even prepared.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
DO $probe$
DECLARE _u uuid; _a uuid; _late uuid; _tok uuid := gen_random_uuid(); _n integer; _j jsonb; _r record;
BEGIN
  SELECT id INTO _u FROM auth.users ORDER BY created_at LIMIT 1;
  INSERT INTO public.journal_articles (author_id, title, slug, body, notification_sent, updated_at, preview_token, publish_at)
  VALUES (_u, 'probe', 'probe-8150-a', '<p>one</p>', true, now() - interval '1 hour', _tok, now() - interval '1 minute') RETURNING id INTO _a;
  INSERT INTO public.journal_articles (author_id, title, slug, body, notification_sent, publish_at)
  VALUES (_u, 'probe', 'probe-8150-b', '<p>x</p>', true, now() + interval '1 day') RETURNING id INTO _late;

  -- versions: one for the first change, none for the next within ten minutes, none when only the time is changed
  UPDATE public.journal_articles SET body = '<p>two</p>', updated_at = now() - interval '58 minutes' WHERE id = _a;
  UPDATE public.journal_articles SET body = '<p>three</p>', updated_at = now() - interval '57 minutes' WHERE id = _a;
  UPDATE public.journal_articles SET seo_title = 'g' WHERE id = _a;
  SELECT count(*) INTO _n FROM public.journal_versions WHERE article_id = _a;
  IF _n <> 1 THEN RAISE EXCEPTION 'PROBE FAIL: % versions kept, wanted 1', _n; END IF;
  IF (SELECT snapshot->>'body' FROM public.journal_versions WHERE article_id = _a) <> '<p>one</p>' THEN RAISE EXCEPTION 'PROBE FAIL: not the old text'; END IF;

  -- the private link
  _j := public.journal_preview(_tok);
  IF _j->>'body' IS DISTINCT FROM '<p>three</p>' OR _j ? 'author_id' THEN RAISE EXCEPTION 'PROBE FAIL: private link answers %', _j; END IF;
  IF public.journal_preview(gen_random_uuid()) IS NOT NULL OR public.journal_preview(NULL) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: a wrong token opens something'; END IF;

  -- the timer
  PERFORM public.journal_publish_due();
  SELECT status, published_at, publish_at, preview_token INTO _r FROM public.journal_articles WHERE id = _a;
  IF _r.status <> 'published' OR _r.published_at IS NULL OR _r.publish_at IS NOT NULL OR _r.preview_token IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: due article is %', _r; END IF;
  IF (SELECT status FROM public.journal_articles WHERE id = _late) <> 'draft' THEN RAISE EXCEPTION 'PROBE FAIL: published before its time'; END IF;
  IF public.journal_preview(_tok) IS NOT NULL THEN RAISE EXCEPTION 'PROBE FAIL: the private link still works after publishing'; END IF;
  -- what readers saw is always kept
  UPDATE public.journal_articles SET body = '<p>four</p>' WHERE id = _a;
  IF NOT EXISTS (SELECT 1 FROM public.journal_versions WHERE article_id = _a AND snapshot->>'body' = '<p>three</p>') THEN RAISE EXCEPTION 'PROBE FAIL: the published text was not kept'; END IF;

  -- rights
  IF has_table_privilege('anon', 'public.journal_versions', 'SELECT') OR has_table_privilege('authenticated', 'public.journal_versions', 'INSERT, UPDATE, DELETE, TRUNCATE')
    THEN RAISE EXCEPTION 'PROBE FAIL: journal_versions grants'; END IF;
  IF has_function_privilege('authenticated', 'public.journal_publish_due(jsonb)', 'EXECUTE') OR has_function_privilege('anon', 'public.journal_publish_due(jsonb)', 'EXECUTE')
    THEN RAISE EXCEPTION 'PROBE FAIL: journal_publish_due is callable by a member'; END IF;
  IF NOT has_function_privilege('anon', 'public.journal_preview(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: the private link needs a login'; END IF;
  IF NOT has_column_privilege('authenticated', 'public.journal_articles', 'publish_at', 'UPDATE') THEN RAISE EXCEPTION 'PROBE FAIL: editors cannot set a time'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'journal-publish-due' AND enabled) THEN RAISE EXCEPTION 'PROBE FAIL: the timer is not registered'; END IF;
  -- a member who is no editor sees no version
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO _n FROM public.journal_versions;
  RESET ROLE;
  IF _n <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: a member sees % versions', _n; END IF;
  RAISE NOTICE 'PROBE 8150: PASS';
END
$probe$;
ROLLBACK;
