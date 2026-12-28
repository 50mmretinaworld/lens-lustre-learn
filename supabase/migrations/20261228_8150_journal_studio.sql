-- 20261228_8150 · THE ARTICLE EDITOR'S DATABASE PART (Owner order, 28 Dec 2026: "most advanced editor").
-- Lanes: staging, production.  Apply BEFORE the client that uses it.
--   1. journal_articles: Google title, the part of the cover that stays in view, publish at a set time, private draft link.
--   2. journal_versions: the text as it was before a change, about one per sitting, the last 50 of each article.
--   3. journal_preview(token): a draft, for whoever has its private link. Only drafts, only what a reader would see.
--   4. journal_publish_due(): every 5 minutes, publishes the drafts whose time has come (job engine, J4).
--      Members are told by the existing trigger trg_notify_journal_published, once per article, as for a normal publish.
-- Rollback: supabase/rollback/20261228_8150_journal_studio_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8150_journal_studio.sql

BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regclass('public.journal_versions') IS NOT NULL THEN RAISE EXCEPTION 'JOURNAL-8150-PRE-001: already applied'; END IF;
  IF to_regclass('public.cron_tasks') IS NULL OR to_regprocedure('public.cron_run(text)') IS NULL
     OR to_regprocedure('public.cron_next_due(text, timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'JOURNAL-8150-PRE-002: the one background job (7710) / job engine is not on this lane';
  END IF;
  IF (SELECT count(*) FROM public.system_flags WHERE key IN ('job_engine', 'job_engine_cron_http') AND value) <> 2 THEN
    RAISE EXCEPTION 'JOURNAL-8150-PRE-003: system_flags job_engine / job_engine_cron_http are not both ON on this lane';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.journal_articles'::regclass AND tgname = 'trg_notify_journal_published') THEN
    RAISE EXCEPTION 'JOURNAL-8150-PRE-004: the publish notice trigger is not on this lane';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

-- 1 · the article's new fields ───────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.journal_articles
  ADD COLUMN seo_title     text CHECK (char_length(seo_title) <= 120),
  ADD COLUMN cover_focus   text CHECK (cover_focus ~ '^\d{1,3}% \d{1,3}%$'),
  ADD COLUMN publish_at    timestamptz,
  ADD COLUMN preview_token uuid;
-- P28: journal_articles · a few dozen rows, written when an editor saves · one draft per private link (journal_preview)
CREATE UNIQUE INDEX journal_articles_preview_token_key ON public.journal_articles (preview_token) WHERE preview_token IS NOT NULL;

-- 2 · earlier versions ───────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.journal_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.journal_articles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,                              -- when this text had been saved, not when it was replaced
  snapshot   jsonb NOT NULL
);
-- P28: journal_versions · at most 50 per article, one insert per sitting · the version list, the keep-50 rule, FK article_id
CREATE INDEX journal_versions_article_idx ON public.journal_versions (article_id, created_at DESC);
ALTER TABLE public.journal_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.journal_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.journal_versions TO authenticated;      -- written by the trigger only
CREATE POLICY "Editors see versions of articles they may change" ON public.journal_versions FOR SELECT TO authenticated
USING (
  public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
  OR (public.has_role((SELECT auth.uid()), 'content_editor'::public.app_role)
      AND EXISTS (SELECT 1 FROM public.journal_articles a WHERE a.id = article_id AND a.author_id = (SELECT auth.uid())))
);

CREATE FUNCTION public.journal_keep_version()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  -- A draft saves itself every few seconds: keep one version per ten minutes of writing. What readers saw is always kept.
  IF OLD.status <> 'published' AND EXISTS (SELECT 1 FROM public.journal_versions v
       WHERE v.article_id = OLD.id AND v.created_at > OLD.updated_at - interval '10 minutes') THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.journal_versions (article_id, created_at, snapshot)
  VALUES (OLD.id, OLD.updated_at, jsonb_build_object('title', OLD.title, 'excerpt', OLD.excerpt, 'body', OLD.body, 'tags', OLD.tags,
    'cover_image_url', OLD.cover_image_url, 'cover_focus', OLD.cover_focus, 'photo_gallery', OLD.photo_gallery));
  DELETE FROM public.journal_versions v WHERE v.article_id = OLD.id
    AND v.id NOT IN (SELECT k.id FROM public.journal_versions k WHERE k.article_id = OLD.id ORDER BY k.created_at DESC, k.id LIMIT 50);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.journal_keep_version() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_journal_keep_version AFTER UPDATE ON public.journal_articles FOR EACH ROW
  WHEN (OLD.body <> '' AND (OLD.title, OLD.excerpt, OLD.body, OLD.tags, OLD.cover_image_url, OLD.photo_gallery)
        IS DISTINCT FROM (NEW.title, NEW.excerpt, NEW.body, NEW.tags, NEW.cover_image_url, NEW.photo_gallery))
  EXECUTE FUNCTION public.journal_keep_version();

-- 3 · the private draft link ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.journal_preview(_token uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT jsonb_build_object('title', a.title, 'excerpt', a.excerpt, 'body', a.body, 'tags', a.tags, 'cover_image_url', a.cover_image_url,
                            'cover_focus', a.cover_focus, 'photo_gallery', a.photo_gallery)
    FROM public.journal_articles a
   WHERE a.preview_token = _token AND a.status = 'draft'
$fn$;
REVOKE ALL ON FUNCTION public.journal_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.journal_preview(uuid) TO anon, authenticated;  -- the token is the key: a random uuid nobody can list

-- 4 · publish at a set time ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.journal_publish_due(_p jsonb DEFAULT '{}'::jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _id uuid;
  _n  integer := 0;
BEGIN
  FOR _id IN SELECT a.id FROM public.journal_articles a
              WHERE a.publish_at <= now() AND a.status = 'draft' ORDER BY a.publish_at LIMIT 20 FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      UPDATE public.journal_articles
         SET status = 'published', published_at = coalesce(published_at, now()), updated_at = now(), publish_at = NULL, preview_token = NULL
       WHERE id = _id;
      _n := _n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'JOURNAL-PUBLISH-001: article % was not published: %', _id, SQLERRM;  -- the next run tries again
    END;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.journal_publish_due(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.journal_publish_due(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.journal-publish-due', 'sql:public.journal_publish_due', 1, ARRAY[60], 30, 1,
        '20261228_8150: publish the articles whose set time has come; 1 try, the next run is 5 minutes later');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('journal-publish-due', 10, '*/5 * * * *', 'SELECT public.cron_run(''journal-publish-due'');',
        public.cron_next_due('*/5 * * * *', now()));

COMMIT;
