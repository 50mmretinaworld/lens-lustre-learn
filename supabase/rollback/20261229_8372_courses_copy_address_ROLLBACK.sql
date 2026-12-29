-- ROLLBACK of 20261229_8372: admin_course_copy as in 8370.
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
DECLARE _doc jsonb; _new uuid; _title text;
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
  INSERT INTO public.courses (author_id, title, slug, status) VALUES (auth.uid(), _title, 'copy-' || replace(gen_random_uuid()::text, '-', ''), 'draft') RETURNING id INTO _new;
  PERFORM public.course_write(_new, _doc, true);
  RETURN _new;
END $fn$;

REVOKE ALL ON FUNCTION public.admin_course_copy(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_course_copy(uuid) TO authenticated;

COMMIT;
