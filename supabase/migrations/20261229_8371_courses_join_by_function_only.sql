-- 20261229_8371 · COURSES: a member joins a course only through enroll_in_course.   Lanes: staging, production.   Needs 8370.
--
-- 8370 dropped the policy "Users can enroll themselves", but 20261031_0609 had already merged it into "x1_merged_insert".
-- That one still let a signed-in member write their own row into course_enrollments, past the price and past "who can join"
-- (found by PROBE 8370 on staging). No client code writes this table directly: every way in calls enroll_in_course.
--
-- Rollback: supabase/rollback/20261229_8371_courses_join_by_function_only_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8371_courses_join_by_function_only.sql
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "x1_merged_insert" ON public.course_enrollments;
DROP POLICY IF EXISTS "Users can enroll themselves" ON public.course_enrollments;

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = 'public.course_enrollments'::regclass AND p.polpermissive AND p.polcmd IN ('a', 'w', '*')) THEN
    RAISE EXCEPTION '8371 FAIL: a rule still lets a member write an enrolment: %', (SELECT string_agg(p.polname, ', ') FROM pg_policy p
      WHERE p.polrelid = 'public.course_enrollments'::regclass AND p.polpermissive AND p.polcmd IN ('a', 'w', '*'));
  END IF;
  RAISE NOTICE '8371: done';
END
$post$;

COMMIT;
