-- ROLLBACK of 20261229_8371: the rule as 20261031_0609 left it.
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

CREATE POLICY "x1_merged_insert" ON public.course_enrollments AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK ((user_id = (SELECT auth.uid())));

COMMIT;
