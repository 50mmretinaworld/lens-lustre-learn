-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261227_8130 admin work desk. Posts hidden by the desk get their old privacy back FIRST.
-- LOST: the case history (admin_report_cases / _items), member reports, alert choices. The rows of post_reports,
-- comment_reports, message_reports and mp_reports are untouched. admin_notifications stays in the realtime publication.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regclass('public.admin_report_cases') IS NULL THEN RAISE EXCEPTION 'DESK-8130-RB-001: 8130 is not applied'; END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

UPDATE public.posts p SET privacy = h.privacy_before FROM public.post_hides h WHERE h.post_id = p.id;

DROP TRIGGER admin_work_alert ON public.mp_sellers;
DROP TRIGGER admin_work_alert ON public.mp_photos;
DROP TRIGGER admin_work_alert ON public.withdrawal_requests;
DROP TRIGGER admin_work_alert ON public.account_states;
DROP TRIGGER report_closed_elsewhere ON public.message_reports;
DROP TRIGGER report_closed_elsewhere ON public.mp_reports;
DROP TRIGGER report_to_desk ON public.post_reports;
DROP TRIGGER report_to_desk ON public.comment_reports;
DROP TRIGGER report_to_desk ON public.message_reports;
DROP TRIGGER report_to_desk ON public.mp_reports;
DROP TRIGGER report_to_desk_new ON public.image_comments;
DROP TRIGGER report_to_desk_held ON public.image_comments;
DROP TRIGGER admin_notifications_push ON public.admin_notifications;

DROP FUNCTION public.admin_work_counts();
DROP FUNCTION public.admin_auto_hide_save(boolean, integer);
DROP FUNCTION public.admin_alert_settings_save(text[], boolean, time, time);
DROP FUNCTION public.admin_alert_settings();
DROP FUNCTION public.admin_report_undo(uuid);
DROP FUNCTION public.admin_report_decide(uuid, text, text, integer, boolean);
DROP FUNCTION public.admin_report_case(uuid);
DROP FUNCTION public.admin_report_cases_list(text, text, integer, integer);
DROP FUNCTION public.awd_case_json(public.admin_report_cases);
DROP FUNCTION public.member_report(uuid, text, text);
DROP TABLE public.member_reports;
DROP FUNCTION public.admin_work_alert();
DROP FUNCTION public.report_closed_elsewhere();
DROP FUNCTION public.report_to_desk();
DROP FUNCTION public.report_case_from(text, jsonb, boolean);
DROP FUNCTION public.report_post_snap(uuid);
DROP FUNCTION public.report_case_add(text, text, uuid, uuid, jsonb, text, text, uuid, text, text, timestamptz, boolean);
DROP FUNCTION public.post_hide_set(uuid, boolean, boolean, uuid);
DROP FUNCTION public.awd_tell(uuid, text, text, text, uuid);
DELETE FROM public.notification_writer_allowlist WHERE fn_name IN ('admin_alert', 'awd_tell');
-- the kinds stay registered: rows already in the bells use them
DROP FUNCTION public.admin_alert(text, uuid, text, text);
DROP FUNCTION public.admin_notifications_push();
DROP FUNCTION public.admin_alert_push(uuid, text);
DROP FUNCTION public.admin_alert_group(text);
DROP FUNCTION public.awd_name(uuid);
DROP FUNCTION public.awd_require_admin();
DROP TABLE public.admin_report_items;
DROP TABLE public.admin_report_cases;
DROP TABLE public.post_hides;
DROP TABLE public.moderation_settings;
DROP TABLE public.admin_alert_prefs;

CREATE TRIGGER trg_admin_notify_post_report AFTER INSERT ON public.post_reports FOR EACH ROW EXECUTE FUNCTION public.notify_admin_post_report();
CREATE TRIGGER trg_admin_notify_comment_report AFTER INSERT ON public.comment_reports FOR EACH ROW EXECUTE FUNCTION public.notify_admin_comment_report();
COMMIT;
