-- ROLLBACK · 20261224_8070 marketplace theft scan, reports / takedown, licence check.
-- REFUSES once an admin decided a flag or a report (that is a legal record: who decided what, and why). Open flags,
-- new reports and the scan hashes are dropped with the tables (the next scan makes the hashes again).
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF EXISTS (SELECT 1 FROM public.mp_theft_flags WHERE status <> 'open')
     OR EXISTS (SELECT 1 FROM public.mp_reports WHERE status <> 'new') THEN
    RAISE EXCEPTION 'ROLLBACK 8070 REFUSED: decided flags or reports exist — legal records are never dropped';
  END IF;
END
$pre$;

DROP FUNCTION public.mp_licence_check(text, uuid);
DROP FUNCTION public.admin_mp_report_decide(uuid, text, text);
DROP FUNCTION public.admin_mp_reports(text);
DROP FUNCTION public.mp_my_reports();
DROP FUNCTION public.mp_report_submit(text, uuid, text, text, text, text);
DROP FUNCTION public.admin_mp_theft_decide(uuid, text, text);
DROP FUNCTION public.admin_mp_theft_flags(text);
DROP FUNCTION public.mp_scan_done(jsonb);
DROP FUNCTION public.mp_scan_claim(integer);
DROP TRIGGER mp_photos_theft ON public.mp_photos;
DROP FUNCTION public.tg_mp_photos_theft();
DROP FUNCTION public.mp_theft_match(text, uuid, smallint, uuid, text);
DROP FUNCTION public.mp_theft_max_distance();
DROP FUNCTION public.mp_phash_distance(text, text);
DROP TABLE public.mp_reports;
DROP TABLE public.mp_theft_flags;
DROP TABLE public.mp_scans;

DO $post$
BEGIN
  IF to_regclass('public.mp_theft_flags') IS NOT NULL OR to_regprocedure('public.mp_scan_claim(integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8070: objects still present';
  END IF;
  RAISE NOTICE 'ROLLBACK 8070 done';
END
$post$;

COMMIT;
