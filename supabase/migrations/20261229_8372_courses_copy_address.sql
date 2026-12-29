-- 20261229_8372 · COURSES: a copy gets an address made of its name.   Lanes: staging, production.   Needs 8370.
--
-- A copy had the address copy-<32 letters>. Published straight from the admin list it kept that address for good.
-- Now it is the name plus eight letters, the form the editor knows as "made by itself", so a new name still gives a new address.
--
-- Rollback: supabase/rollback/20261229_8372_courses_copy_address_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8372_courses_copy_address.sql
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

CREATE OR REPLACE FUNCTION public.admin_course_copy(_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _doc jsonb; _new uuid; _title text; _slug text;
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot copy this course.' USING ERRCODE = '42501'; END IF;
  _doc := public.course_doc(_id);
  _title := left(coalesce(nullif(_doc -> 'course' ->> 'title', ''), 'Course'), 190) || ' (copy)';
  -- lessons outside a module go into one module of their own; every id is new; the typed numbers and the members stay with the first course
  _doc := jsonb_set(_doc, '{modules}', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', m.x ->> 'title', 'lessons',
            (SELECT coalesce(jsonb_agg(l.x - 'id' ORDER BY l.o), '[]') FROM jsonb_array_elements(m.x -> 'lessons') WITH ORDINALITY l(x, o))) ORDER BY m.o), '[]')
          FROM (SELECT jsonb_build_object('title', 'Lessons', 'lessons', _doc -> 'loose') AS x, 0::bigint AS o WHERE jsonb_array_length(_doc -> 'loose') > 0
                UNION ALL SELECT t.x, t.o FROM jsonb_array_elements(_doc -> 'modules') WITH ORDINALITY t(x, o)) m));
  _doc := jsonb_set(_doc - 'loose', '{course}', (_doc -> 'course') || jsonb_build_object('title', _title, 'labels', '[]'::jsonb, 'admin_students', 0, 'admin_rating', 0, 'admin_rating_count', 0));
  _slug := btrim(left(btrim(regexp_replace(lower(_title), '[^a-z0-9]+', '-', 'g'), '-'), 60), '-');
  INSERT INTO public.courses (author_id, title, slug, status) VALUES (auth.uid(), _title, coalesce(nullif(_slug, ''), 'course') || '-' || left(replace(gen_random_uuid()::text, '-', ''), 8), 'draft') RETURNING id INTO _new;
  PERFORM public.course_write(_new, _doc, true);
  RETURN _new;
END $fn$;

REVOKE ALL ON FUNCTION public.admin_course_copy(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_course_copy(uuid) TO authenticated;

COMMIT;
