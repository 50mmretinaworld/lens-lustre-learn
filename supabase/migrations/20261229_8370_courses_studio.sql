-- 20261229_8370 · COURSES: the new editor, the new admin list, quiz, homework, free samples, planned publishing
-- (Owner order, 29 Dec 2026: "build all", drawing "Courses admin and editor").
-- Lanes: staging, production.  Apply BEFORE the client that uses it. Every present course, lesson, member and price stays.
--   1. courses / lessons: new fields. course_labels: name and colour. course_versions: earlier versions.
--   2. course_save(): course, modules, lessons and quiz in ONE step. A lesson that was taken out is really deleted, nothing is
--      half saved, a correction keeps the publish date, two people never write over each other.
--   3. Joining: who may join, offer price, lessons that open one by one. Quiz and homework, and a certificate only when met.
--   4. Admin list, members, homework desk, copy, many at once, labels.
--   5. course_publish_due(): every 5 minutes. Members are told only when that was ticked.
--   6. CLOSES A HOLE: a member could write a row into course_enrollments directly and so join a paid course without paying.
--      Joining goes through enroll_in_course() only (the one caller in src: CourseDetail).
-- Rollback: supabase/rollback/20261229_8370_courses_studio_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8370_courses_studio.sql

BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regclass('public.course_versions') IS NOT NULL THEN RAISE EXCEPTION 'COURSES-8370-PRE-001: already applied'; END IF;
  IF to_regclass('public.cron_tasks') IS NULL OR to_regprocedure('public.cron_next_due(text, timestamptz)') IS NULL
     OR to_regprocedure('public.notification_centre_emit(text, uuid, uuid, uuid, text, text, text)') IS NULL THEN
    RAISE EXCEPTION 'COURSES-8370-PRE-002: the job engine or the notification centre is not on this lane';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.courses'::regclass AND tgname = 'trg_notify_course_published') THEN
    RAISE EXCEPTION 'COURSES-8370-PRE-003: the publish notice trigger is not on this lane';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

-- ══ 1 · fields and tables ═══════════════════════════════════════════════════════════════════════════════════════
-- description stays the short plain text (cards, Google, older apps); about is the long text of the course page.
ALTER TABLE public.courses
  ADD COLUMN about         text NOT NULL DEFAULT '' CHECK (char_length(about) <= 300000),
  ADD COLUMN cover_focus   text CHECK (cover_focus ~ '^\d{1,3}% \d{1,3}%$'),
  ADD COLUMN learn         text[] NOT NULL DEFAULT '{}',
  ADD COLUMN needs         text[] NOT NULL DEFAULT '{}',
  ADD COLUMN language      text NOT NULL DEFAULT 'English' CHECK (char_length(language) <= 40),
  ADD COLUMN sale_price    numeric CHECK (sale_price > 0),
  ADD COLUMN sale_until    date,
  ADD COLUMN who           text NOT NULL DEFAULT 'everyone' CHECK (who IN ('everyone', 'premium', 'selected')),
  ADD COLUMN in_order      boolean NOT NULL DEFAULT true,
  ADD COLUMN drip          text NOT NULL DEFAULT 'none' CHECK (drip IN ('none', 'module_week', 'lesson_day')),
  ADD COLUMN certificate   boolean NOT NULL DEFAULT true,
  ADD COLUMN pass_mark     integer NOT NULL DEFAULT 70 CHECK (pass_mark BETWEEN 0 AND 100),
  ADD COLUMN seo_title     text CHECK (char_length(seo_title) <= 120),
  ADD COLUMN seo_text      text CHECK (char_length(seo_text) <= 320),
  ADD COLUMN publish_at    timestamptz,
  ADD COLUMN preview_token uuid,
  ADD COLUMN tell_members  boolean NOT NULL DEFAULT false,
  ADD COLUMN sort_order    integer NOT NULL DEFAULT 0;
-- P28: courses · a handful of rows · one draft per private link (course_preview)
CREATE UNIQUE INDEX courses_preview_token_key ON public.courses (preview_token) WHERE preview_token IS NOT NULL;

ALTER TABLE public.lessons
  ADD COLUMN kind        text NOT NULL DEFAULT 'text' CHECK (kind IN ('video', 'text', 'quiz', 'work')),
  ADD COLUMN minutes     integer CHECK (minutes BETWEEN 1 AND 6000),
  ADD COLUMN free_sample boolean NOT NULL DEFAULT false,
  ADD COLUMN files       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
  ADD COLUMN work        jsonb;
UPDATE public.lessons SET kind = 'video' WHERE btrim(coalesce(video_url, '')) <> '';
-- lessons may be read column by column on a lane: these three are what the lesson list shows
GRANT SELECT (kind, minutes, free_sample) ON public.lessons TO anon, authenticated;

-- The right answers live apart: no reader ever gets this table, only the functions below read it.
CREATE TABLE public.lesson_quiz (
  lesson_id uuid PRIMARY KEY REFERENCES public.lessons(id) ON DELETE CASCADE,
  questions jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array')          -- [{"q": text, "a": [text], "ok": 0}]
);
CREATE TABLE public.lesson_quiz_results (
  user_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES public.lessons(id) ON DELETE CASCADE,
  score     integer NOT NULL CHECK (score BETWEEN 0 AND 100),                 -- the best try, in %
  passed    boolean NOT NULL,
  tries     integer NOT NULL DEFAULT 1,
  last_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lesson_id)
);
-- P28: lesson_quiz_results · one row per member per quiz · FK lesson_id (a deleted lesson)
CREATE INDEX lesson_quiz_results_lesson_idx ON public.lesson_quiz_results (lesson_id);

CREATE TABLE public.course_homework (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  lesson_id   uuid NOT NULL REFERENCES public.lessons(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  photos      text[] NOT NULL CHECK (cardinality(photos) BETWEEN 1 AND 10),   -- paths in the private bucket course-homework
  note        text CHECK (char_length(note) <= 2000),
  status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'again')),
  answer      text CHECK (char_length(answer) <= 4000),
  answered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  answered_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- P28: course_homework · a few rows per member · one waiting per lesson; the member's own list; the desk of a course
CREATE UNIQUE INDEX course_homework_one_waiting ON public.course_homework (user_id, lesson_id) WHERE status = 'waiting';
CREATE INDEX course_homework_lesson_idx ON public.course_homework (lesson_id, user_id);
CREATE INDEX course_homework_course_idx ON public.course_homework (course_id, status, created_at);
-- P28: course_homework · a few rows per member · FK answered_by (a deleted account)
CREATE INDEX course_homework_answered_by_idx ON public.course_homework (answered_by) WHERE answered_by IS NOT NULL;

CREATE TABLE public.course_allowed (
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (course_id, user_id)
);
-- P28: course_allowed · chosen by hand, tens of rows · FK user_id (a deleted account)
CREATE INDEX course_allowed_user_idx ON public.course_allowed (user_id);

CREATE TABLE public.course_labels (
  id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name   text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  colour text NOT NULL CHECK (colour ~ '^#[0-9a-f]{6}$'),
  ord    integer NOT NULL DEFAULT 0
);
INSERT INTO public.course_labels (name, colour, ord) VALUES
  ('Filling Up 1st', '#f97316', 1), ('Few Seats Left', '#ef4444', 2), ('Early Bird Offer', '#22c55e', 3), ('Most Demand', '#3b82f6', 4);

CREATE TABLE public.course_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id  uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,                             -- when this text had been saved, not when it was replaced
  snapshot   jsonb NOT NULL
);
-- P28: course_versions · at most 30 per course · the version list, the keep-30 rule, FK course_id
CREATE INDEX course_versions_course_idx ON public.course_versions (course_id, created_at DESC);

ALTER TABLE public.lesson_quiz         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_quiz_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_homework     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_allowed      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_labels       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_versions     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lesson_quiz, public.lesson_quiz_results, public.course_homework, public.course_allowed, public.course_labels,
  public.course_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.course_labels TO anon, authenticated;
CREATE POLICY "Everyone sees the course labels" ON public.course_labels FOR SELECT TO anon, authenticated USING (true);
-- the other five are read and written by the functions below only

-- ══ 2 · who may do what ═════════════════════════════════════════════════════════════════════════════════════════
CREATE FUNCTION public.course_may_edit(_course_id uuid)          -- NULL = may this person make a course at all
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT (SELECT auth.uid()) IS NOT NULL AND (
    public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
    OR (public.has_role((SELECT auth.uid()), 'content_editor'::public.app_role)
        AND (_course_id IS NULL OR EXISTS (SELECT 1 FROM public.courses c WHERE c.id = _course_id AND c.author_id = (SELECT auth.uid())))))
$fn$;
REVOKE ALL ON FUNCTION public.course_may_edit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_may_edit(uuid) TO authenticated;

CREATE FUNCTION public.course_admin_only() RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $fn$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Only an admin can do this.' USING ERRCODE = '42501';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.course_admin_only() FROM PUBLIC, anon, authenticated;

-- The offer counts through its last day, in India time.
CREATE FUNCTION public.course_price_now(_is_free boolean, _price numeric, _sale numeric, _until date)
RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN _is_free OR coalesce(_price, 0) <= 0 THEN 0
              WHEN _sale IS NOT NULL AND _sale < _price AND (_until IS NULL OR (now() AT TIME ZONE 'Asia/Kolkata')::date <= _until) THEN _sale
              ELSE _price END
$fn$;
REVOKE ALL ON FUNCTION public.course_price_now(boolean, numeric, numeric, date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.course_may_join(_course_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT coalesce((SELECT CASE c.who
      WHEN 'premium'  THEN EXISTS (SELECT 1 FROM public.user_badges b WHERE b.user_id = (SELECT auth.uid()) AND b.badge_type = 'verified')
      WHEN 'selected' THEN EXISTS (SELECT 1 FROM public.course_allowed a WHERE a.course_id = c.id AND a.user_id = (SELECT auth.uid()))
      ELSE true END OR public.course_may_edit(c.id)
    FROM public.courses c WHERE c.id = _course_id), false)
$fn$;
REVOKE ALL ON FUNCTION public.course_may_join(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_may_join(uuid) TO authenticated;

-- May this person open this lesson? 'yes', 'none' (no such page), 'join' (join first), or the moment it opens.
CREATE FUNCTION public.course_lesson_access(_uid uuid, _lesson_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE c record; _since timestamptz; _opens timestamptz;
BEGIN
  SELECT k.id, k.status, k.author_id, k.is_free, k.who, k.drip, l.free_sample, l.sort_order, l.module_id INTO c
    FROM public.lessons l JOIN public.courses k ON k.id = l.course_id WHERE l.id = _lesson_id;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF _uid IS NOT NULL AND (c.author_id = _uid OR public.has_role(_uid, 'admin'::public.app_role)) THEN RETURN 'yes'; END IF;
  SELECT e.enrolled_at INTO _since FROM public.course_enrollments e WHERE e.user_id = _uid AND e.course_id = c.id;
  IF c.status <> 'published' AND _since IS NULL THEN RETURN 'none'; END IF;                 -- off the site: enrolled members keep it
  IF c.free_sample THEN RETURN 'yes'; END IF;
  IF _since IS NULL THEN
    -- as before: the text of a free course for everyone is not a secret
    RETURN CASE WHEN c.is_free AND c.who = 'everyone' AND c.drip = 'none' THEN 'yes' ELSE 'join' END;
  END IF;
  IF c.drip = 'none' THEN RETURN 'yes'; END IF;
  IF c.drip = 'lesson_day' THEN
    _opens := _since + (SELECT count(*) FROM public.lessons x WHERE x.course_id = c.id AND x.sort_order < c.sort_order) * interval '1 day';
  ELSE
    _opens := _since + (SELECT count(*) FROM public.course_modules m, public.course_modules own
                         WHERE own.id = c.module_id AND m.course_id = c.id AND m.sort_order < own.sort_order) * interval '7 days';
  END IF;
  RETURN CASE WHEN _opens <= now() THEN 'yes' ELSE to_char(_opens AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END;
END $fn$;
REVOKE ALL ON FUNCTION public.course_lesson_access(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ══ 3 · the whole course as one document ════════════════════════════════════════════════════════════════════════
CREATE FUNCTION public.course_doc(_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  WITH l AS (
    SELECT l.module_id, l.sort_order, jsonb_build_object('id', l.id, 'title', l.title, 'kind', l.kind, 'minutes', l.minutes, 'free_sample', l.free_sample,
             'content', l.content, 'video_url', l.video_url, 'image_url', l.image_url, 'files', l.files, 'work', l.work,
             'quiz', coalesce(q.questions, '[]'::jsonb)) AS j
      FROM public.lessons l LEFT JOIN public.lesson_quiz q ON q.lesson_id = l.id WHERE l.course_id = _id)
  SELECT jsonb_build_object(
    'course', jsonb_build_object('title', c.title, 'slug', c.slug, 'description', c.description, 'about', c.about, 'cover_image_url', c.cover_image_url,
      'cover_focus', c.cover_focus, 'learn', c.learn, 'needs', c.needs, 'category', c.category, 'difficulty', c.difficulty, 'language', c.language,
      'is_free', c.is_free, 'price', c.price, 'sale_price', c.sale_price, 'sale_until', c.sale_until, 'labels', c.labels,
      'admin_students', c.admin_students, 'admin_rating', c.admin_rating, 'admin_rating_count', c.admin_rating_count, 'reviews_enabled', c.reviews_enabled,
      'who', c.who, 'in_order', c.in_order, 'drip', c.drip, 'certificate', c.certificate, 'pass_mark', c.pass_mark, 'seo_title', c.seo_title, 'seo_text', c.seo_text),
    'modules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title,
        'lessons', coalesce((SELECT jsonb_agg(l.j ORDER BY l.sort_order) FROM l WHERE l.module_id = m.id), '[]'::jsonb)) ORDER BY m.sort_order, m.created_at)
      FROM public.course_modules m WHERE m.course_id = _id), '[]'::jsonb),
    -- lessons of old courses that were never put into a module
    'loose', coalesce((SELECT jsonb_agg(l.j ORDER BY l.sort_order) FROM l WHERE l.module_id IS NULL), '[]'::jsonb),
    'allowed', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.user_id, 'name', p.full_name) ORDER BY p.full_name, a.user_id)
      FROM public.course_allowed a LEFT JOIN public.profiles p ON p.id = a.user_id WHERE a.course_id = _id), '[]'::jsonb))
  FROM public.courses c WHERE c.id = _id
$fn$;
REVOKE ALL ON FUNCTION public.course_doc(uuid) FROM PUBLIC, anon, authenticated;

-- Why a course cannot be published yet, in plain words. NULL = it can.
CREATE FUNCTION public.course_not_ready(_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT CASE
    WHEN btrim(c.title) = '' THEN 'The course needs a name.'
    WHEN NOT EXISTS (SELECT 1 FROM public.lessons l WHERE l.course_id = _id) THEN 'The course needs at least one lesson.'
    WHEN EXISTS (SELECT 1 FROM public.lessons l WHERE l.course_id = _id AND btrim(l.title) = '') THEN 'Every lesson needs a name.'
    WHEN EXISTS (SELECT 1 FROM public.lessons l WHERE l.course_id = _id AND l.kind = 'video' AND btrim(coalesce(l.video_url, '')) = '') THEN 'Every video lesson needs a video.'
    WHEN EXISTS (SELECT 1 FROM public.lessons l LEFT JOIN public.lesson_quiz q ON q.lesson_id = l.id WHERE l.course_id = _id AND l.kind = 'quiz'
                  AND coalesce(jsonb_array_length(q.questions), 0) = 0) THEN 'Every quiz needs at least one question.'
    WHEN NOT c.is_free AND coalesce(c.price, 0) <= 0 THEN 'The course needs a price, or make it free.'
  END FROM public.courses c WHERE c.id = _id
$fn$;
REVOKE ALL ON FUNCTION public.course_not_ready(uuid) FROM PUBLIC, anon, authenticated;

-- Writes one document into its rows. Lessons and modules that are not in it any more are deleted.
CREATE FUNCTION public.course_write(_id uuid, _doc jsonb, _keep_slug boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE c jsonb := _doc -> 'course'; m record; l record; _mid uuid; _lid uuid; _n integer := 0; _mods uuid[] := '{}'; _less uuid[] := '{}'; _q jsonb;
BEGIN
  IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR jsonb_typeof(_doc -> 'modules') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'COURSES-001: not a course'; END IF;
  IF jsonb_array_length(_doc -> 'modules') > 60 THEN RAISE EXCEPTION 'A course can have 60 modules at most.'; END IF;
  IF jsonb_array_length(coalesce(_doc -> 'loose', '[]')) > 0 THEN RAISE EXCEPTION 'COURSES-006: every lesson belongs to a module'; END IF;  -- never delete a lesson by leaving it out
  UPDATE public.courses SET
    title = left(btrim(coalesce(c ->> 'title', '')), 200), slug = CASE WHEN _keep_slug THEN slug ELSE c ->> 'slug' END,
    description = nullif(left(btrim(coalesce(c ->> 'description', '')), 1000), ''), about = coalesce(c ->> 'about', ''),
    cover_image_url = nullif(c ->> 'cover_image_url', ''), cover_focus = nullif(c ->> 'cover_focus', ''),
    learn = ARRAY(SELECT left(btrim(x), 200) FROM jsonb_array_elements_text(coalesce(c -> 'learn', '[]')) WITH ORDINALITY t(x, o) WHERE btrim(x) <> '' ORDER BY o LIMIT 20),
    needs = ARRAY(SELECT left(btrim(x), 200) FROM jsonb_array_elements_text(coalesce(c -> 'needs', '[]')) WITH ORDINALITY t(x, o) WHERE btrim(x) <> '' ORDER BY o LIMIT 20),
    category = coalesce(nullif(left(btrim(c ->> 'category'), 60), ''), 'General'), difficulty = coalesce(nullif(c ->> 'difficulty', ''), 'Beginner'),
    language = coalesce(nullif(c ->> 'language', ''), 'English'), is_free = coalesce((c ->> 'is_free')::boolean, true),
    price = greatest(coalesce((c ->> 'price')::numeric, 0), 0), sale_price = (c ->> 'sale_price')::numeric, sale_until = nullif(c ->> 'sale_until', '')::date,
    labels = ARRAY(SELECT x FROM jsonb_array_elements_text(coalesce(c -> 'labels', '[]')) WITH ORDINALITY t(x, o) ORDER BY o LIMIT 10),
    admin_students = greatest(coalesce((c ->> 'admin_students')::integer, 0), 0),
    admin_rating = least(greatest(coalesce((c ->> 'admin_rating')::numeric, 0), 0), 5),
    admin_rating_count = greatest(coalesce((c ->> 'admin_rating_count')::integer, 0), 0), reviews_enabled = coalesce((c ->> 'reviews_enabled')::boolean, false),
    who = coalesce(c ->> 'who', 'everyone'), in_order = coalesce((c ->> 'in_order')::boolean, true), drip = coalesce(c ->> 'drip', 'none'),
    certificate = coalesce((c ->> 'certificate')::boolean, true), pass_mark = coalesce((c ->> 'pass_mark')::integer, 70),
    seo_title = nullif(left(btrim(c ->> 'seo_title'), 120), ''), seo_text = nullif(left(btrim(c ->> 'seo_text'), 320), '')
  WHERE id = _id;
  FOR m IN SELECT t.x, t.o FROM jsonb_array_elements(_doc -> 'modules') WITH ORDINALITY t(x, o) ORDER BY t.o LOOP
    _mid := coalesce((m.x ->> 'id')::uuid, gen_random_uuid());
    INSERT INTO public.course_modules AS t (id, course_id, title, sort_order) VALUES (_mid, _id, left(btrim(coalesce(m.x ->> 'title', '')), 200), m.o)
      ON CONFLICT (id) DO UPDATE SET title = excluded.title, sort_order = excluded.sort_order WHERE t.course_id = _id;
    IF NOT FOUND THEN RAISE EXCEPTION 'COURSES-002: a module of another course'; END IF;
    _mods := _mods || _mid;
    FOR l IN SELECT t.x FROM jsonb_array_elements(coalesce(m.x -> 'lessons', '[]')) WITH ORDINALITY t(x, o) ORDER BY t.o LOOP
      _n := _n + 1;
      IF _n > 300 THEN RAISE EXCEPTION 'A course can have 300 lessons at most.'; END IF;
      _lid := coalesce((l.x ->> 'id')::uuid, gen_random_uuid());
      INSERT INTO public.lessons AS t (id, course_id, module_id, sort_order, title, kind, minutes, free_sample, content, video_url, image_url, files, work, updated_at)
      VALUES (_lid, _id, _mid, _n, left(btrim(coalesce(l.x ->> 'title', '')), 200), coalesce(l.x ->> 'kind', 'text'), (l.x ->> 'minutes')::integer,
              coalesce((l.x ->> 'free_sample')::boolean, false), coalesce(l.x ->> 'content', ''), nullif(btrim(l.x ->> 'video_url'), ''), nullif(l.x ->> 'image_url', ''),
              coalesce(l.x -> 'files', '[]'), nullif(l.x -> 'work', 'null'::jsonb), now())
      ON CONFLICT (id) DO UPDATE SET module_id = excluded.module_id, sort_order = excluded.sort_order, title = excluded.title, kind = excluded.kind, minutes = excluded.minutes,
        free_sample = excluded.free_sample, content = excluded.content, video_url = excluded.video_url, image_url = excluded.image_url, files = excluded.files,
        work = excluded.work, updated_at = excluded.updated_at WHERE t.course_id = _id;
      IF NOT FOUND THEN RAISE EXCEPTION 'COURSES-003: a lesson of another course'; END IF;
      _less := _less || _lid;
      _q := coalesce(l.x -> 'quiz', '[]');
      IF l.x ->> 'kind' = 'quiz' AND jsonb_array_length(_q) > 0 THEN
        INSERT INTO public.lesson_quiz (lesson_id, questions) VALUES (_lid, _q) ON CONFLICT (lesson_id) DO UPDATE SET questions = excluded.questions;
      ELSE
        DELETE FROM public.lesson_quiz q WHERE q.lesson_id = _lid;
      END IF;
    END LOOP;
  END LOOP;
  DELETE FROM public.lessons x WHERE x.course_id = _id AND x.id <> ALL (_less);
  DELETE FROM public.course_modules x WHERE x.course_id = _id AND x.id <> ALL (_mods);
  DELETE FROM public.course_allowed a WHERE a.course_id = _id;
  INSERT INTO public.course_allowed (course_id, user_id)
    SELECT DISTINCT _id, (a ->> 'id')::uuid FROM jsonb_array_elements(coalesce(_doc -> 'allowed', '[]')) a
     WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = (a ->> 'id')::uuid);
END $fn$;
REVOKE ALL ON FUNCTION public.course_write(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.course_for_editor(_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot edit this course.' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT public.course_doc(_id) || jsonb_build_object('id', c.id, 'status', c.status, 'updated_at', c.updated_at, 'published_at', c.published_at,
            'publish_at', c.publish_at, 'preview_token', c.preview_token, 'tell_members', c.tell_members) FROM public.courses c WHERE c.id = _id);
END $fn$;

-- Everything in one step. {"clash": time} = somebody saved a newer version after _seen; then nothing is written.
CREATE FUNCTION public.course_save(_id uuid, _seen timestamptz, _doc jsonb, _to text, _publish_at timestamptz DEFAULT NULL, _tell boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _uid uuid := auth.uid(); _cid uuid := _id; o record; _old jsonb; _why text; _now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot edit this course.' USING ERRCODE = '42501'; END IF;
  IF _to IS NULL OR _to NOT IN ('draft', 'published', 'archived') THEN RAISE EXCEPTION 'COURSES-004: state %', _to; END IF;
  IF _cid IS NULL THEN
    INSERT INTO public.courses (author_id, title, slug, status, updated_at) VALUES (_uid, '', _doc -> 'course' ->> 'slug', 'draft', _now) RETURNING id INTO _cid;
  END IF;
  SELECT c.status, c.updated_at, c.published_at INTO o FROM public.courses c WHERE c.id = _cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This course does not exist any more.'; END IF;
  IF _id IS NOT NULL THEN
    IF o.updated_at IS DISTINCT FROM _seen THEN RETURN jsonb_build_object('clash', o.updated_at); END IF;
    _old := public.course_doc(_cid);
  END IF;
  PERFORM public.course_write(_cid, _doc, o.status = 'published');       -- a published address never changes: shared links keep working
  IF _to = 'published' OR _publish_at IS NOT NULL THEN
    _why := public.course_not_ready(_cid);
    IF _why IS NOT NULL THEN RAISE EXCEPTION '%', _why; END IF;
  END IF;
  -- one version per ten minutes of writing; what members saw is always kept
  IF _old IS NOT NULL AND _old <> public.course_doc(_cid) AND (o.status = 'published' OR NOT EXISTS (SELECT 1 FROM public.course_versions v
       WHERE v.course_id = _cid AND v.created_at > o.updated_at - interval '10 minutes')) THEN
    INSERT INTO public.course_versions (course_id, created_at, snapshot) VALUES (_cid, o.updated_at, _old);
    DELETE FROM public.course_versions v WHERE v.course_id = _cid
      AND v.id NOT IN (SELECT k.id FROM public.course_versions k WHERE k.course_id = _cid ORDER BY k.created_at DESC, k.id LIMIT 30);
  END IF;
  UPDATE public.courses SET status = _to, updated_at = _now, tell_members = coalesce(_tell, false),
    published_at = CASE WHEN _to = 'published' THEN coalesce(published_at, _now) ELSE published_at END,
    publish_at = CASE WHEN _to = 'draft' THEN _publish_at END,
    preview_token = CASE WHEN _to = 'published' THEN NULL ELSE preview_token END
  WHERE id = _cid;
  RETURN (SELECT jsonb_build_object('id', c.id, 'status', c.status, 'updated_at', c.updated_at, 'published_at', c.published_at, 'publish_at', c.publish_at, 'slug', c.slug)
            FROM public.courses c WHERE c.id = _cid);
END $fn$;

CREATE FUNCTION public.course_version_list(_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot edit this course.' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'at', v.created_at, 'doc', v.snapshot) ORDER BY v.created_at DESC), '[]')
            FROM public.course_versions v WHERE v.course_id = _id);
END $fn$;

-- The private link of a draft: on = a new link, off = the old one stops.
CREATE FUNCTION public.course_share_draft(_id uuid, _on boolean) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _t uuid;
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot edit this course.' USING ERRCODE = '42501'; END IF;
  UPDATE public.courses SET preview_token = CASE WHEN _on THEN coalesce(preview_token, gen_random_uuid()) END WHERE id = _id AND status <> 'published' RETURNING preview_token INTO _t;
  RETURN _t;
END $fn$;
REVOKE ALL ON FUNCTION public.course_for_editor(uuid), public.course_save(uuid, timestamptz, jsonb, text, timestamptz, boolean), public.course_version_list(uuid),
  public.course_share_draft(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_for_editor(uuid), public.course_save(uuid, timestamptz, jsonb, text, timestamptz, boolean), public.course_version_list(uuid),
  public.course_share_draft(uuid, boolean) TO authenticated;

-- Questions as a member sees them: without the right answers.
CREATE FUNCTION public.course_quiz_open(_q jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT coalesce(jsonb_agg(x - 'ok' ORDER BY o), '[]') FROM jsonb_array_elements(coalesce(_q, '[]')) WITH ORDINALITY t(x, o)
$fn$;
REVOKE ALL ON FUNCTION public.course_quiz_open(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.course_preview(_token uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT jsonb_build_object('course', d.j -> 'course', 'loose', '[]'::jsonb, 'allowed', '[]'::jsonb, 'modules',
      (SELECT coalesce(jsonb_agg(jsonb_set(m.x, '{lessons}', (SELECT coalesce(jsonb_agg(jsonb_set(l.x, '{quiz}', public.course_quiz_open(l.x -> 'quiz')) ORDER BY l.o), '[]')
         FROM jsonb_array_elements(m.x -> 'lessons') WITH ORDINALITY l(x, o))) ORDER BY m.o), '[]') FROM jsonb_array_elements(d.j -> 'modules') WITH ORDINALITY m(x, o)))
    FROM public.courses c CROSS JOIN LATERAL (SELECT public.course_doc(c.id) AS j) d WHERE c.preview_token = _token AND c.status = 'draft'
$fn$;
REVOKE ALL ON FUNCTION public.course_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.course_preview(uuid) TO anon, authenticated;   -- the token is the key: a random uuid nobody can list

-- ══ 4 · joining, lessons, quiz, homework, certificate ═══════════════════════════════════════════════════════════
DROP POLICY IF EXISTS "Users can enroll themselves" ON public.course_enrollments;
-- A course taken off the site stays readable for the members who joined it.
CREATE POLICY "Members keep the courses they joined" ON public.courses FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.course_enrollments e WHERE e.course_id = courses.id AND e.user_id = (SELECT auth.uid())));
CREATE POLICY "Members keep the lessons of courses they joined" ON public.lessons FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.course_enrollments e WHERE e.course_id = lessons.course_id AND e.user_id = (SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.enroll_in_course(_user_id uuid, _course_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _course record;
  _price numeric;
BEGIN
  -- BUG-074 guard: a caller may only enroll themselves (admins/service exempt).
  IF _user_id <> auth.uid() AND NOT has_role(auth.uid(), 'admin'::app_role) THEN
    RAISE EXCEPTION 'Not authorized: you can only enroll yourself';
  END IF;

  SELECT id, title, is_free, price, sale_price, sale_until, status INTO _course FROM public.courses WHERE id = _course_id;
  IF _course IS NULL THEN RAISE EXCEPTION 'Course not found'; END IF;
  IF _course.status != 'published' THEN RAISE EXCEPTION 'Course is not available'; END IF;
  -- 8370: a course can be for Premium members or for chosen members only
  IF _user_id = auth.uid() AND NOT public.course_may_join(_course_id) THEN RAISE EXCEPTION 'This course is not open for you'; END IF;

  IF EXISTS (SELECT 1 FROM public.course_enrollments WHERE user_id = _user_id AND course_id = _course_id) THEN
    RAISE EXCEPTION 'Already enrolled in this course';
  END IF;

  -- Paid course: from the student's wallet only (admin already has the money from the deposit). 8370: the offer price while it runs.
  _price := public.course_price_now(_course.is_free, _course.price, _course.sale_price, _course.sale_until);
  IF _price > 0 THEN
    PERFORM wallet_transaction(_user_id, 'course_purchase', -(_price), 'Enrollment: ' || _course.title, _course_id, 'course');
  END IF;

  INSERT INTO public.course_enrollments (user_id, course_id) VALUES (_user_id, _course_id);

  INSERT INTO public.user_roles (user_id, role) VALUES (_user_id, 'student') ON CONFLICT (user_id, role) DO NOTHING;

  IF _price > 0 THEN
    BEGIN
      PERFORM process_referral_reward(_user_id, 'course purchase', _price);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('success', true, 'course_title', _course.title, 'amount_charged', _price);
END;
$function$;

-- Older apps still ask this one: same answer as before, with the new rule of who may open a lesson.
CREATE OR REPLACE FUNCTION public.get_lesson_content(_lesson_id uuid)
 RETURNS TABLE(id uuid, title text, content text, video_url text, image_url text, sort_order integer, course_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _a text := public.course_lesson_access(auth.uid(), _lesson_id);
BEGIN
  IF _a = 'none' THEN RETURN; END IF;
  IF _a <> 'yes' THEN RAISE EXCEPTION 'Enrollment required to view this lesson' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT l.id, l.title, l.content, l.video_url, l.image_url, l.sort_order, l.course_id FROM public.lessons l WHERE l.id = _lesson_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.enroll_in_course(uuid, uuid), public.get_lesson_content(uuid) TO authenticated;   -- as before: members call both

-- One lesson for the lesson page. {"closed": "join" | the moment it opens} when it may not be read yet; NULL = no such lesson.
CREATE FUNCTION public.course_lesson(_lesson_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _uid uuid := auth.uid(); _a text := public.course_lesson_access(auth.uid(), _lesson_id); _wall boolean;
BEGIN
  IF _a = 'none' THEN RETURN NULL; END IF;
  IF _a <> 'yes' THEN RETURN jsonb_build_object('id', _lesson_id, 'closed', _a); END IF;
  _wall := EXISTS (SELECT 1 FROM public.lessons l JOIN public.course_homework h ON h.lesson_id = l.id AND h.user_id = _uid
                    WHERE l.id = _lesson_id AND coalesce((l.work ->> 'wall')::boolean, false));
  RETURN (SELECT jsonb_build_object('id', l.id, 'course_id', l.course_id, 'title', l.title, 'kind', l.kind, 'minutes', l.minutes, 'content', l.content,
      'video_url', l.video_url, 'image_url', l.image_url, 'files', l.files, 'work', l.work, 'pass_mark', c.pass_mark,
      'quiz', (SELECT public.course_quiz_open(q.questions) FROM public.lesson_quiz q WHERE q.lesson_id = l.id),
      'result', (SELECT jsonb_build_object('score', r.score, 'passed', r.passed, 'tries', r.tries) FROM public.lesson_quiz_results r WHERE r.lesson_id = l.id AND r.user_id = _uid),
      'homework', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'photos', h.photos, 'note', h.note, 'status', h.status, 'answer', h.answer, 'at', h.created_at)
                    ORDER BY h.created_at DESC), '[]') FROM public.course_homework h WHERE h.lesson_id = l.id AND h.user_id = _uid),
      -- the others' pictures: only when the teacher allows it, and only for a member who sent their own
      'wall', CASE WHEN _wall THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', w.user_id, 'name', p.full_name, 'photo', w.photos[1]) ORDER BY w.created_at DESC), '[]')
                FROM (SELECT DISTINCT ON (h.user_id) h.user_id, h.photos, h.created_at FROM public.course_homework h
                       WHERE h.lesson_id = l.id AND h.user_id <> _uid AND h.status <> 'again' ORDER BY h.user_id, h.created_at DESC LIMIT 60) w
                LEFT JOIN public.profiles p ON p.id = w.user_id) END)
    FROM public.lessons l JOIN public.courses c ON c.id = l.course_id WHERE l.id = _lesson_id);
END $fn$;
REVOKE ALL ON FUNCTION public.course_lesson(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.course_lesson(uuid) TO anon, authenticated;    -- free samples are for visitors too

-- Only a person who joined (or the teacher) can answer a quiz or send homework.
CREATE FUNCTION public.course_member_lesson(_lesson_id uuid, _kind text) RETURNS public.lessons LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE l public.lessons%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.account_can_act(auth.uid()) THEN RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.lessons x WHERE x.id = _lesson_id AND x.kind = _kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'This lesson does not exist any more.'; END IF;
  IF public.course_lesson_access(auth.uid(), _lesson_id) <> 'yes' OR NOT (public.course_may_edit(l.course_id)
     OR EXISTS (SELECT 1 FROM public.course_enrollments e WHERE e.course_id = l.course_id AND e.user_id = auth.uid())) THEN
    RAISE EXCEPTION 'Join the course first.' USING ERRCODE = '42501';
  END IF;
  RETURN l;
END $fn$;
REVOKE ALL ON FUNCTION public.course_member_lesson(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.course_quiz_answer(_lesson_id uuid, _answers integer[]) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE l public.lessons%ROWTYPE; _q jsonb; _right boolean[]; _score integer; _pass boolean; _uid uuid := auth.uid();
BEGIN
  l := public.course_member_lesson(_lesson_id, 'quiz');
  SELECT q.questions INTO _q FROM public.lesson_quiz q WHERE q.lesson_id = _lesson_id;
  IF coalesce(jsonb_array_length(_q), 0) = 0 THEN RAISE EXCEPTION 'This quiz has no questions yet.'; END IF;
  IF coalesce(cardinality(_answers), 0) <> jsonb_array_length(_q) THEN RAISE EXCEPTION 'Please answer every question.'; END IF;
  IF EXISTS (SELECT 1 FROM public.lesson_quiz_results r WHERE r.user_id = _uid AND r.lesson_id = _lesson_id AND r.last_at > now() - interval '5 seconds' AND r.tries > 3) THEN
    RAISE EXCEPTION 'Please wait a few seconds before the next try.';
  END IF;
  SELECT array_agg(coalesce((x ->> 'ok')::integer = _answers[o], false) ORDER BY o) INTO _right FROM jsonb_array_elements(_q) WITH ORDINALITY t(x, o);
  _score := round(100.0 * (SELECT count(*) FROM unnest(_right) b WHERE b) / cardinality(_right));
  _pass := _score >= (SELECT c.pass_mark FROM public.courses c WHERE c.id = l.course_id);
  INSERT INTO public.lesson_quiz_results AS r (user_id, lesson_id, score, passed) VALUES (_uid, _lesson_id, _score, _pass)
    ON CONFLICT (user_id, lesson_id) DO UPDATE SET score = greatest(r.score, excluded.score), passed = r.passed OR excluded.passed, tries = r.tries + 1, last_at = now();
  IF _pass THEN
    INSERT INTO public.lesson_progress AS p (user_id, lesson_id, completed, completed_at) VALUES (_uid, _lesson_id, true, now())
      ON CONFLICT (user_id, lesson_id) DO UPDATE SET completed = true, completed_at = coalesce(p.completed_at, now());
  END IF;
  RETURN jsonb_build_object('score', _score, 'passed', _pass, 'right', to_jsonb(_right));
END $fn$;

INSERT INTO public.notification_types
  (type, audience, group_key, wording_key, icon, channels, member_can_disable, pref_in_app, pref_push, pref_email, group_by, dedup_window, rate_per_hour)
SELECT t, 'member', 'account', 'notif.type.' || t, 'book', '{in_app,push}', false, NULL, NULL, NULL, 'none', interval '0', NULL
  FROM unnest(ARRAY['course_homework_sent', 'course_homework_answered']) t
ON CONFLICT (type) DO NOTHING;

CREATE FUNCTION public.course_homework_send(_lesson_id uuid, _photos text[], _note text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE l public.lessons%ROWTYPE; _uid uuid := auth.uid(); _id uuid; _to uuid; _course text; _p text;
BEGIN
  l := public.course_member_lesson(_lesson_id, 'work');
  IF coalesce(cardinality(_photos), 0) = 0 THEN RAISE EXCEPTION 'Please add a photo first.'; END IF;
  IF cardinality(_photos) > least(greatest(coalesce((l.work ->> 'photos')::integer, 3), 1), 10) THEN RAISE EXCEPTION 'These are too many photos for this homework.'; END IF;
  FOREACH _p IN ARRAY _photos LOOP
    IF split_part(_p, '/', 1) <> _uid::text OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'course-homework' AND o.name = _p) THEN
      RAISE EXCEPTION 'A photo is missing. Please add it again.';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.course_homework h WHERE h.lesson_id = _lesson_id AND h.user_id = _uid AND h.status IN ('waiting', 'accepted')) THEN
    RAISE EXCEPTION 'Your homework is already sent.';
  END IF;
  INSERT INTO public.course_homework (course_id, lesson_id, user_id, photos, note) VALUES (l.course_id, _lesson_id, _uid, _photos, nullif(left(btrim(_note), 2000), '')) RETURNING id INTO _id;
  SELECT c.author_id, c.title INTO _to, _course FROM public.courses c WHERE c.id = l.course_id;
  IF _to <> _uid THEN
    BEGIN
      PERFORM public.notification_centre_emit('course_homework_sent', _to, _uid, l.course_id, 'New homework', '“' || l.title || '” in ' || _course || ' waits for your answer.', NULL);
    EXCEPTION WHEN OTHERS THEN RAISE LOG 'course_homework_send: notice for % failed: %', _id, SQLERRM; END;
  END IF;
  RETURN _id;
END $fn$;

CREATE FUNCTION public.course_homework_answer(_id uuid, _ok boolean, _answer text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE h public.course_homework%ROWTYPE; _title text;
BEGIN
  SELECT * INTO h FROM public.course_homework x WHERE x.id = _id FOR UPDATE;
  IF NOT FOUND OR NOT public.course_may_edit(h.course_id) THEN RAISE EXCEPTION 'You cannot answer this homework.' USING ERRCODE = '42501'; END IF;
  IF h.status <> 'waiting' THEN RAISE EXCEPTION 'This homework is already answered.'; END IF;
  IF _ok IS NOT TRUE AND btrim(coalesce(_answer, '')) = '' THEN RAISE EXCEPTION 'Please write what should be better.'; END IF;
  UPDATE public.course_homework SET status = CASE WHEN _ok THEN 'accepted' ELSE 'again' END, answer = nullif(left(btrim(_answer), 4000), ''), answered_by = auth.uid(), answered_at = now() WHERE id = _id;
  IF _ok THEN
    INSERT INTO public.lesson_progress AS p (user_id, lesson_id, completed, completed_at) VALUES (h.user_id, h.lesson_id, true, now())
      ON CONFLICT (user_id, lesson_id) DO UPDATE SET completed = true, completed_at = coalesce(p.completed_at, now());
  END IF;
  SELECT l.title INTO _title FROM public.lessons l WHERE l.id = h.lesson_id;
  BEGIN
    PERFORM public.notification_centre_emit('course_homework_answered', h.user_id, auth.uid(), h.course_id,
      CASE WHEN _ok THEN 'Your homework is accepted' ELSE 'Your homework: one more try' END,
      '“' || _title || '”' || coalesce(': ' || nullif(left(btrim(_answer), 200), ''), ''), NULL);
  EXCEPTION WHEN OTHERS THEN RAISE LOG 'course_homework_answer: notice for % failed: %', _id, SQLERRM; END;
END $fn$;
REVOKE ALL ON FUNCTION public.course_quiz_answer(uuid, integer[]), public.course_homework_send(uuid, text[], text), public.course_homework_answer(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_quiz_answer(uuid, integer[]), public.course_homework_send(uuid, text[], text), public.course_homework_answer(uuid, boolean, text) TO authenticated;

-- What the course page needs to know about the person looking at it: may join, and which homework was sent (its newest state).
CREATE FUNCTION public.course_mine(_course_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT jsonb_build_object('may_join', public.course_may_join(_course_id), 'homework', (SELECT coalesce(jsonb_object_agg(h.lesson_id, h.status), '{}')
    FROM (SELECT DISTINCT ON (w.lesson_id) w.lesson_id, w.status FROM public.course_homework w WHERE w.course_id = _course_id AND w.user_id = (SELECT auth.uid())
           ORDER BY w.lesson_id, w.created_at DESC) h))
$fn$;
REVOKE ALL ON FUNCTION public.course_mine(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_mine(uuid) TO authenticated;

-- A quiz is finished by passing it, homework by the teacher's yes. Nobody ticks these off by hand.
CREATE FUNCTION public.tg_lesson_progress_rule() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _kind text := (SELECT l.kind FROM public.lessons l WHERE l.id = NEW.lesson_id);
BEGIN
  IF _kind = 'quiz' AND NOT EXISTS (SELECT 1 FROM public.lesson_quiz_results r WHERE r.user_id = NEW.user_id AND r.lesson_id = NEW.lesson_id AND r.passed) THEN
    RAISE EXCEPTION 'Pass the quiz to finish this lesson.';
  ELSIF _kind = 'work' AND NOT EXISTS (SELECT 1 FROM public.course_homework h WHERE h.user_id = NEW.user_id AND h.lesson_id = NEW.lesson_id AND h.status = 'accepted') THEN
    RAISE EXCEPTION 'This lesson is finished when the teacher accepts your homework.';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_lesson_progress_rule() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_lesson_progress_rule BEFORE INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW WHEN (NEW.completed) EXECUTE FUNCTION public.tg_lesson_progress_rule();

-- A course without a certificate gives none. The rest (joined, every lesson finished, one per person) stays in the old function.
CREATE FUNCTION public.tg_certificate_course_rule() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF EXISTS (SELECT 1 FROM public.courses c WHERE c.id = NEW.reference_id AND NOT c.certificate) AND NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'This course has no certificate.';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.tg_certificate_course_rule() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_certificate_course_rule BEFORE INSERT ON public.certificates FOR EACH ROW WHEN (NEW.type = 'course_completion') EXECUTE FUNCTION public.tg_certificate_course_rule();

-- ── private files ───────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('course-files', 'course-files', false, 10000000, ARRAY['application/pdf', 'application/zip', 'application/x-zip-compressed', 'image/jpeg', 'image/png', 'image/webp']),
  ('course-homework', 'course-homework', false, 5000000, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

CREATE FUNCTION public.course_file_visible(_path text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT public.course_may_edit(NULL) OR EXISTS (SELECT 1 FROM public.lessons l WHERE l.files @> jsonb_build_array(jsonb_build_object('path', _path))
    AND public.course_lesson_access((SELECT auth.uid()), l.id) = 'yes')
$fn$;
CREATE FUNCTION public.course_homework_visible(_path text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT (SELECT auth.uid()) IS NOT NULL AND (split_part(_path, '/', 1) = (SELECT auth.uid())::text OR EXISTS (
    SELECT 1 FROM public.course_homework h JOIN public.lessons l ON l.id = h.lesson_id WHERE _path = ANY (h.photos) AND h.user_id::text = split_part(_path, '/', 1)
       AND (public.course_may_edit(h.course_id) OR (coalesce((l.work ->> 'wall')::boolean, false) AND h.status <> 'again' AND h.photos[1] = _path
            AND EXISTS (SELECT 1 FROM public.course_homework own WHERE own.lesson_id = h.lesson_id AND own.user_id = (SELECT auth.uid()))))))
$fn$;
CREATE FUNCTION public.course_homework_unsent(_path text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT NOT EXISTS (SELECT 1 FROM public.course_homework h WHERE _path = ANY (h.photos))
$fn$;
REVOKE ALL ON FUNCTION public.course_file_visible(text), public.course_homework_visible(text), public.course_homework_unsent(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.course_file_visible(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.course_homework_visible(text), public.course_homework_unsent(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.course_may_edit(uuid) TO anon;                 -- answers false without a login; the file rule asks it

CREATE POLICY "course-files: editors upload" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'course-files' AND public.course_may_edit(NULL));
CREATE POLICY "course-files: who may open the lesson reads" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'course-files' AND public.course_file_visible(name));
CREATE POLICY "course-homework: upload to own folder" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'course-homework' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text AND (SELECT public.account_is_live()));
CREATE POLICY "course-homework: member, teacher, allowed wall" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'course-homework' AND public.course_homework_visible(name));
CREATE POLICY "course-homework: delete own unsent photo" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'course-homework' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text AND public.course_homework_unsent(name));

-- ══ 5 · the admin's list and desk ═══════════════════════════════════════════════════════════════════════════════
CREATE FUNCTION public.admin_courses() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  PERFORM public.course_admin_only();
  RETURN (
    WITH n AS (SELECT l.course_id, count(*) AS lessons FROM public.lessons l GROUP BY l.course_id),
    d AS (SELECT e.course_id, e.user_id, count(p.id) AS done FROM public.course_enrollments e
            LEFT JOIN public.lessons l ON l.course_id = e.course_id
            LEFT JOIN public.lesson_progress p ON p.lesson_id = l.id AND p.user_id = e.user_id AND p.completed GROUP BY e.course_id, e.user_id),
    e AS (SELECT d.course_id, count(*) AS joined, count(*) FILTER (WHERE n.lessons > 0 AND d.done >= n.lessons) AS finished
            FROM d LEFT JOIN n ON n.course_id = d.course_id GROUP BY d.course_id),
    h AS (SELECT h.course_id, count(*) AS waiting, min(h.created_at) AS oldest FROM public.course_homework h WHERE h.status = 'waiting' GROUP BY h.course_id)
    SELECT jsonb_build_object(
      'new_this_month', (SELECT count(*) FROM public.course_enrollments x WHERE x.enrolled_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'),
      'courses', coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'slug', c.slug, 'cover', c.cover_image_url, 'cover_focus', c.cover_focus,
        'category', c.category, 'level', c.difficulty, 'status', c.status, 'publish_at', c.publish_at, 'preview_token', c.preview_token, 'is_free', c.is_free, 'price', c.price,
        'price_now', public.course_price_now(c.is_free, c.price, c.sale_price, c.sale_until), 'labels', c.labels, 'star', c.is_featured, 'order', c.sort_order,
        'students', c.admin_students, 'rating', c.admin_rating, 'rating_count', c.admin_rating_count, 'updated_at', c.updated_at, 'published_at', c.published_at,
        'lessons', coalesce(n.lessons, 0), 'joined', coalesce(e.joined, 0), 'finished', coalesce(e.finished, 0), 'waiting', coalesce(h.waiting, 0), 'oldest', h.oldest)
        ORDER BY c.is_featured DESC, c.sort_order, c.published_at DESC NULLS FIRST, c.created_at DESC), '[]'))
    FROM public.courses c LEFT JOIN n ON n.course_id = c.id LEFT JOIN e ON e.course_id = c.id LEFT JOIN h ON h.course_id = c.id);
END $fn$;

-- One change for one or many courses: every row names its course and only the fields that change. Undo sends the old values back.
CREATE FUNCTION public.admin_courses_change(_rows jsonb) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE r jsonb; _id uuid; _why text; _n integer := 0; _name text;
BEGIN
  PERFORM public.course_admin_only();
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) > 1000 THEN RAISE EXCEPTION 'COURSES-005: rows'; END IF;
  FOR r IN SELECT x FROM jsonb_array_elements(_rows) x LOOP
    _id := (r ->> 'id')::uuid;
    IF r ->> 'status' = 'published' OR nullif(r ->> 'publish_at', '') IS NOT NULL THEN
      _why := public.course_not_ready(_id);
      SELECT c.title INTO _name FROM public.courses c WHERE c.id = _id;
      IF _why IS NOT NULL THEN RAISE EXCEPTION '“%”: %', coalesce(nullif(_name, ''), 'Course without a name'), _why; END IF;
    END IF;
    UPDATE public.courses c SET
      status = coalesce(r ->> 'status', c.status),
      published_at = CASE WHEN r ->> 'status' = 'published' THEN coalesce(c.published_at, now()) ELSE c.published_at END,
      publish_at = CASE WHEN r ? 'publish_at' THEN nullif(r ->> 'publish_at', '')::timestamptz WHEN r ? 'status' THEN NULL ELSE c.publish_at END,
      preview_token = CASE WHEN r ->> 'status' = 'published' THEN NULL ELSE c.preview_token END,
      price = CASE WHEN r ? 'price' THEN greatest((r ->> 'price')::numeric, 0) ELSE c.price END,
      is_free = CASE WHEN r ? 'price' THEN (r ->> 'price')::numeric <= 0 ELSE c.is_free END,
      labels = CASE WHEN r ? 'labels' THEN ARRAY(SELECT jsonb_array_elements_text(r -> 'labels')) ELSE c.labels END,
      is_featured = coalesce((r ->> 'star')::boolean, c.is_featured), sort_order = coalesce((r ->> 'order')::integer, c.sort_order),
      admin_students = greatest(coalesce((r ->> 'students')::integer, c.admin_students), 0),
      admin_rating = least(greatest(coalesce((r ->> 'rating')::numeric, c.admin_rating), 0), 5),
      admin_rating_count = greatest(coalesce((r ->> 'rating_count')::integer, c.admin_rating_count), 0),
      -- star and place are not in the editor: they must not look like somebody else's change there
      updated_at = CASE WHEN r - 'id' - 'star' - 'order' = '{}'::jsonb THEN c.updated_at ELSE clock_timestamp() END
    WHERE c.id = _id;
    IF FOUND THEN _n := _n + 1; END IF;
  END LOOP;
  RETURN _n;
END $fn$;

CREATE FUNCTION public.admin_course_copy(_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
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

CREATE FUNCTION public.admin_course_desk(_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NOT public.course_may_edit(_id) THEN RAISE EXCEPTION 'You cannot see this course.' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH l AS (SELECT l.id, l.title, l.sort_order FROM public.lessons l WHERE l.course_id = _id),
    p AS (SELECT e.user_id, e.enrolled_at, count(lp.id) AS done, max(lp.completed_at) AS last_at,
                 (array_agg(l.title ORDER BY l.sort_order DESC) FILTER (WHERE lp.id IS NOT NULL))[1] AS last_lesson
            FROM public.course_enrollments e LEFT JOIN l ON true LEFT JOIN public.lesson_progress lp ON lp.lesson_id = l.id AND lp.user_id = e.user_id AND lp.completed
           WHERE e.course_id = _id GROUP BY e.user_id, e.enrolled_at)
    SELECT jsonb_build_object(
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.user_id, 'name', pr.full_name, 'percent', CASE WHEN t.n = 0 THEN 0 ELSE round(100.0 * p.done / t.n) END,
          'lesson', p.last_lesson, 'joined', p.enrolled_at, 'last', p.last_at, 'certificate', EXISTS (SELECT 1 FROM public.certificates c
             WHERE c.user_id = p.user_id AND c.type = 'course_completion' AND c.reference_id = _id)) ORDER BY p.enrolled_at DESC), '[]')
        FROM p CROSS JOIN (SELECT count(*) AS n FROM l) t LEFT JOIN public.profiles pr ON pr.id = p.user_id),
      'stops', (SELECT coalesce(jsonb_agg(jsonb_build_object('title', l.title, 'count', (SELECT count(*) FROM public.lesson_progress lp
             JOIN public.course_enrollments e ON e.user_id = lp.user_id AND e.course_id = _id WHERE lp.lesson_id = l.id AND lp.completed)) ORDER BY l.sort_order), '[]') FROM l),
      'homework', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'user_id', h.user_id, 'name', pr.full_name, 'lesson', l.title, 'photos', h.photos, 'note', h.note, 'at', h.created_at)
             ORDER BY h.created_at), '[]') FROM public.course_homework h JOIN l ON l.id = h.lesson_id LEFT JOIN public.profiles pr ON pr.id = h.user_id WHERE h.status = 'waiting')));
END $fn$;

-- The list of labels as the admin left it. A label with its id keeps its courses under the new name; a missing one leaves every course.
CREATE FUNCTION public.admin_course_labels(_labels jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _old jsonb;
BEGIN
  PERFORM public.course_admin_only();
  IF jsonb_typeof(_labels) IS DISTINCT FROM 'array' OR jsonb_array_length(_labels) > 30 THEN RAISE EXCEPTION 'There can be 30 labels at most.'; END IF;
  IF (SELECT count(DISTINCT lower(btrim(x ->> 'name'))) FROM jsonb_array_elements(_labels) x) <> jsonb_array_length(_labels) THEN RAISE EXCEPTION 'Two labels have the same name.'; END IF;
  LOCK TABLE public.course_labels IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(jsonb_object_agg(l.id, l.name), '{}') INTO _old FROM public.course_labels l;
  -- old name → new name in one pass, so two labels can also swap their names; a label nobody knows stays as it is
  UPDATE public.courses c SET labels = ARRAY(
      SELECT coalesce(n.name, t.x) FROM unnest(c.labels) WITH ORDINALITY t(x, o)
        LEFT JOIN LATERAL (SELECT k.key::uuid AS id FROM jsonb_each_text(_old) k WHERE k.value = t.x) k ON true
        LEFT JOIN LATERAL (SELECT btrim(y ->> 'name') AS name FROM jsonb_array_elements(_labels) y WHERE (y ->> 'id')::uuid = k.id) n ON true
       WHERE k.id IS NULL OR n.name IS NOT NULL ORDER BY t.o)
   WHERE cardinality(c.labels) > 0;
  DELETE FROM public.course_labels l WHERE l.id IS NOT NULL;
  INSERT INTO public.course_labels (id, name, colour, ord)
    SELECT coalesce((t.x ->> 'id')::uuid, gen_random_uuid()), btrim(t.x ->> 'name'), lower(t.x ->> 'colour'), t.o FROM jsonb_array_elements(_labels) WITH ORDINALITY t(x, o);
END $fn$;
REVOKE ALL ON FUNCTION public.admin_courses(), public.admin_courses_change(jsonb), public.admin_course_copy(uuid), public.admin_course_desk(uuid), public.admin_course_labels(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_courses(), public.admin_courses_change(jsonb), public.admin_course_copy(uuid), public.admin_course_desk(uuid), public.admin_course_labels(jsonb) TO authenticated;

-- ══ 6 · publishing ══════════════════════════════════════════════════════════════════════════════════════════════
-- Members are told once, and only when "Tell all members once" was ticked.
CREATE OR REPLACE FUNCTION public.notify_course_published()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF (OLD.status IS DISTINCT FROM 'published') AND NEW.status = 'published'
     AND NEW.notification_sent = false AND NEW.tell_members THEN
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

CREATE FUNCTION public.course_publish_due(_p jsonb DEFAULT '{}'::jsonb) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _id uuid; _why text; _n integer := 0;
BEGIN
  FOR _id IN SELECT c.id FROM public.courses c WHERE c.publish_at <= now() AND c.status = 'draft' ORDER BY c.publish_at LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      _why := public.course_not_ready(_id);
      IF _why IS NOT NULL THEN
        RAISE WARNING 'COURSES-PUBLISH-001: course % waits: %', _id, _why;       -- somebody took something out after setting the time
      ELSE
        UPDATE public.courses SET status = 'published', published_at = coalesce(published_at, now()), updated_at = now(), publish_at = NULL, preview_token = NULL WHERE id = _id;
        _n := _n + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'COURSES-PUBLISH-002: course % was not published: %', _id, SQLERRM;  -- the next run tries again
    END;
  END LOOP;
  RETURN _n;
END $fn$;
REVOKE ALL ON FUNCTION public.course_publish_due(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.course_publish_due(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.course-publish-due', 'sql:public.course_publish_due', 1, ARRAY[60], 30, 1,
        '20261229_8370: publish the courses whose set time has come; 1 try, the next run is 5 minutes later');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('course-publish-due', 11, '*/5 * * * *', 'SELECT public.cron_run(''course-publish-due'');', public.cron_next_due('*/5 * * * *', now()));

COMMIT;
