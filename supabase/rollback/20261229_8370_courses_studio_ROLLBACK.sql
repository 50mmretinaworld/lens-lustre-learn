-- ROLLBACK · 20261229_8370 courses studio. Take the client that uses it back first.
-- LOST by this: long course texts (about), quiz questions and results, homework, own labels, earlier versions, set times, private links,
-- offer prices, order and access rules. Courses, lessons, members and progress stay. The two private buckets stay (they may hold files).
-- It also opens again what 8370 closed: a member can write a course_enrollments row directly.

BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml.', coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DELETE FROM public.cron_tasks WHERE task = 'course-publish-due';
DELETE FROM public.jobs WHERE kind = 'cron.course-publish-due';
DELETE FROM public.job_kinds WHERE kind = 'cron.course-publish-due';

DROP POLICY "course-files: editors upload" ON storage.objects;
DROP POLICY "course-files: who may open the lesson reads" ON storage.objects;
DROP POLICY "course-homework: upload to own folder" ON storage.objects;
DROP POLICY "course-homework: member, teacher, allowed wall" ON storage.objects;
DROP POLICY "course-homework: delete own unsent photo" ON storage.objects;

DROP TRIGGER trg_lesson_progress_rule ON public.lesson_progress;
DROP TRIGGER trg_certificate_course_rule ON public.certificates;

-- the four functions that existed before, as they were
CREATE OR REPLACE FUNCTION public.notify_course_published()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF (OLD.status IS DISTINCT FROM 'published') AND NEW.status = 'published'
     AND NEW.notification_sent = false THEN
    INSERT INTO public.user_notifications (user_id, actor_id, type, title, message, reference_id)
    SELECT p.id, NEW.author_id, 'course_published', 'New Course! 📚',
           '''' || NEW.title || ''' is now available', NEW.id
    FROM public.profiles p
    WHERE p.is_suspended = false AND p.id != NEW.author_id;

    NEW.notification_sent := true;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enroll_in_course(_user_id uuid, _course_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _course record;
BEGIN
  IF _user_id <> auth.uid() AND NOT has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized: you can only enroll yourself';
  END IF;
  SELECT id, title, is_free, price, status INTO _course FROM public.courses WHERE id = _course_id;
  IF _course IS NULL THEN RAISE EXCEPTION 'Course not found'; END IF;
  IF _course.status != 'published' THEN RAISE EXCEPTION 'Course is not available'; END IF;
  IF EXISTS (SELECT 1 FROM public.course_enrollments WHERE user_id = _user_id AND course_id = _course_id) THEN
    RAISE EXCEPTION 'Already enrolled in this course';
  END IF;
  IF NOT _course.is_free AND _course.price IS NOT NULL AND _course.price > 0 THEN
    PERFORM wallet_transaction(_user_id, 'course_purchase', -(_course.price), 'Enrollment: ' || _course.title, _course_id, 'course');
  END IF;
  INSERT INTO public.course_enrollments (user_id, course_id) VALUES (_user_id, _course_id);
  INSERT INTO public.user_roles (user_id, role) VALUES (_user_id, 'student') ON CONFLICT (user_id, role) DO NOTHING;
  IF _course.price IS NOT NULL AND _course.price > 0 THEN
    BEGIN
      PERFORM process_referral_reward(_user_id, 'course purchase', _course.price);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN jsonb_build_object('success', true, 'course_title', _course.title, 'amount_charged', CASE WHEN _course.is_free THEN 0 ELSE COALESCE(_course.price, 0) END);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_lesson_content(_lesson_id uuid)
 RETURNS TABLE(id uuid, title text, content text, video_url text, image_url text, sort_order integer, course_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_lesson public.lessons%ROWTYPE;
  v_course public.courses%ROWTYPE;
  v_is_privileged boolean := false;
BEGIN
  SELECT * INTO v_lesson FROM public.lessons l WHERE l.id = _lesson_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO v_course FROM public.courses c WHERE c.id = v_lesson.course_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_uid IS NOT NULL THEN
    v_is_privileged := v_course.author_id = v_uid OR public.has_role(v_uid, 'admin'::app_role);
  END IF;
  IF v_course.status <> 'published' AND NOT v_is_privileged THEN RETURN; END IF;
  IF v_course.is_free OR v_is_privileged
     OR (v_uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.course_enrollments e WHERE e.user_id = v_uid AND e.course_id = v_course.id)) THEN
    RETURN QUERY SELECT v_lesson.id, v_lesson.title, v_lesson.content, v_lesson.video_url, v_lesson.image_url, v_lesson.sort_order, v_lesson.course_id;
  ELSE
    RAISE EXCEPTION 'Enrollment required to view this lesson' USING ERRCODE = '42501';
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.enroll_in_course(uuid, uuid), public.get_lesson_content(uuid) TO authenticated;   -- as before: members call both

DROP POLICY "Members keep the courses they joined" ON public.courses;
DROP POLICY "Members keep the lessons of courses they joined" ON public.lessons;
CREATE POLICY "Users can enroll themselves" ON public.course_enrollments FOR INSERT TO public WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

DROP FUNCTION public.course_publish_due(jsonb), public.admin_course_labels(jsonb), public.admin_course_desk(uuid), public.admin_course_copy(uuid), public.admin_courses_change(jsonb),
  public.admin_courses(), public.course_homework_unsent(text), public.course_homework_visible(text), public.course_file_visible(text), public.tg_certificate_course_rule(),
  public.tg_lesson_progress_rule(), public.course_homework_answer(uuid, boolean, text), public.course_homework_send(uuid, text[], text), public.course_quiz_answer(uuid, integer[]),
  public.course_mine(uuid), public.course_member_lesson(uuid, text), public.course_lesson(uuid), public.course_preview(uuid), public.course_quiz_open(jsonb), public.course_share_draft(uuid, boolean),
  public.course_version_list(uuid), public.course_save(uuid, timestamptz, jsonb, text, timestamptz, boolean), public.course_for_editor(uuid), public.course_write(uuid, jsonb, boolean),
  public.course_not_ready(uuid), public.course_doc(uuid), public.course_lesson_access(uuid, uuid), public.course_may_join(uuid), public.course_price_now(boolean, numeric, numeric, date),
  public.course_admin_only(), public.course_may_edit(uuid);

DELETE FROM public.user_notifications WHERE type IN ('course_homework_sent', 'course_homework_answered');
DELETE FROM public.notification_types WHERE type IN ('course_homework_sent', 'course_homework_answered');
DROP TABLE public.course_versions, public.course_labels, public.course_allowed, public.course_homework, public.lesson_quiz_results, public.lesson_quiz;
ALTER TABLE public.lessons DROP COLUMN kind, DROP COLUMN minutes, DROP COLUMN free_sample, DROP COLUMN files, DROP COLUMN work;
ALTER TABLE public.courses DROP COLUMN about, DROP COLUMN cover_focus, DROP COLUMN learn, DROP COLUMN needs, DROP COLUMN language, DROP COLUMN sale_price, DROP COLUMN sale_until,
  DROP COLUMN who, DROP COLUMN in_order, DROP COLUMN drip, DROP COLUMN certificate, DROP COLUMN pass_mark, DROP COLUMN seo_title, DROP COLUMN seo_text, DROP COLUMN publish_at,
  DROP COLUMN preview_token, DROP COLUMN tell_members, DROP COLUMN sort_order;

DO $post$
BEGIN
  IF to_regclass('public.course_versions') IS NOT NULL OR to_regprocedure('public.course_save(uuid, timestamptz, jsonb, text, timestamptz, boolean)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'course-publish-due') THEN
    RAISE EXCEPTION 'ROLLBACK 8370 FAIL: not back to the state before';
  END IF;
  RAISE NOTICE 'ROLLBACK 8370: done';
END
$post$;

COMMIT;
