-- ROLLBACK · 20261228_8150 journal studio. Take the client that uses it back first.
-- LOST by this: earlier versions, Google titles, cover positions, set times (those drafts stay drafts) and private links.
-- Articles themselves are untouched.

BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml.', coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DELETE FROM public.cron_tasks WHERE task = 'journal-publish-due';
DELETE FROM public.jobs WHERE kind = 'cron.journal-publish-due';
DELETE FROM public.job_kinds WHERE kind = 'cron.journal-publish-due';
DROP FUNCTION public.journal_publish_due(jsonb);
DROP FUNCTION public.journal_preview(uuid);
DROP TRIGGER trg_journal_keep_version ON public.journal_articles;
DROP FUNCTION public.journal_keep_version();
DROP TABLE public.journal_versions;
ALTER TABLE public.journal_articles DROP COLUMN seo_title, DROP COLUMN cover_focus, DROP COLUMN publish_at, DROP COLUMN preview_token;

DO $post$
BEGIN
  IF to_regclass('public.journal_versions') IS NOT NULL OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'journal-publish-due') THEN
    RAISE EXCEPTION 'ROLLBACK 8150 FAIL: not back to the state before';
  END IF;
  RAISE NOTICE 'ROLLBACK 8150: done';
END
$post$;

COMMIT;
