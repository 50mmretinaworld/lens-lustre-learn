-- ROLLBACK of 20261229_8310_marketplace_copies_history.sql
-- Takes away the four new lists and the kept story addresses. Decisions already made stay (they live in mp_theft_flags,
-- mp_reports and mp_audit). The older lists (admin_mp_theft_flags, admin_mp_reports, admin_mp_audit) were never touched.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regprocedure('public.admin_mp_copies(text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8310-RB-001: 20261229_8310 is not applied';
  END IF;
END
$pre$;

REVOKE ALL ON FUNCTION public.admin_mp_copies(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_copies_decide(uuid[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_reports_list(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_history(text, text[], text, bigint, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_mp_scans_story_url() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_uuid(text) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.admin_mp_history(text, text[], text, bigint, integer);
DROP FUNCTION public.admin_mp_reports_list(text, text, text, integer, integer);
DROP FUNCTION public.admin_mp_copies_decide(uuid[], text, text);
DROP FUNCTION public.admin_mp_copies(text);
DROP FUNCTION public.mp_uuid(text);
DROP TRIGGER mp_scans_story_url ON public.mp_scans;
DROP FUNCTION public.tg_mp_scans_story_url();
ALTER TABLE public.mp_scans DROP COLUMN url;

DO $post$
BEGIN
  IF to_regprocedure('public.admin_mp_copies(text)') IS NOT NULL OR to_regprocedure('public.admin_mp_history(text,text[],text,bigint,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8310-RB-002: a function is still there';
  END IF;
  RAISE NOTICE 'MP-8310: rolled back';
END
$post$;

COMMIT;
