-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261201_7400 · Magazine — database (plan v3.3 §6, §10). Lanes: staging, production.
-- Owner 1 Dec 2026: "Go ahead for building now." Web first; switch `magazine` created OFF (only admins see it).
--
-- WHAT THIS ADDS (nothing existing is changed except the feature-switch key list):
--   magazine_issues  one row per issue (text, Trust Settings shown like Courses, cover/music file records, status)
--   magazine_pages   one row per page per version (3 WebP keys + bytes + MD5, size, text, description, verified_at)
--   magazine_trash   one row per removed issue / old version, with a full snapshot; purge_after = 30 days
--   magazine_audit   who did what and when
--
-- READ RULES: visitors see only status = 'published' issues and only their live_version pages, and only while
--   the `magazine` switch lets them (Everyone, or Selected and on the list). Admins see everything.
--   Nobody writes directly; every change goes through the functions below.
--
-- ADMIN ACTIONS (signed-in admin):  magazine_save · magazine_start_version · magazine_add_page ·
--   magazine_set_page_text · magazine_publish (returns the problem list, nothing goes live until it is empty) ·
--   magazine_unpublish · magazine_delete_to_trash
-- FILE-SERVICE ACTIONS (service_role only, called by the Admin-only edge function after it checked the admin and
--   the real files): magazine_mark_pages_verified · magazine_mark_verified · magazine_relocate ·
--   magazine_restore · magazine_purge
--
-- Rollback: supabase/rollback/20261201_7400_magazine_ROLLBACK.sql — switches OFF and MOVES the tables into a
--   kept schema. It never deletes magazine data (plan §10.7).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION
      'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.feature_access') IS NULL OR to_regclass('public.feature_access_audit') IS NULL
     OR to_regprocedure('public.feature_allowed(text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'MAG-7400-PRE-001: feature switch tables or feature_allowed(text,uuid) missing';
  END IF;
  IF to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL THEN
    RAISE EXCEPTION 'MAG-7400-PRE-002: public.has_role(uuid, app_role) missing';
  END IF;
  IF to_regclass('public.magazine_issues') IS NOT NULL OR to_regclass('public.magazine_pages') IS NOT NULL
     OR to_regclass('public.magazine_trash') IS NOT NULL OR to_regclass('public.magazine_audit') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine') THEN
    RAISE EXCEPTION 'MAG-7400-PRE-003: already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1. tables ─────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.magazine_issues (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                 text NOT NULL UNIQUE
                       CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 3 AND 80),
  issue_number         integer CHECK (issue_number IS NULL OR issue_number BETWEEN 1 AND 100000),
  issue_label          text NOT NULL DEFAULT '' CHECK (length(issue_label) <= 60),
  title                text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  subtitle             text NOT NULL DEFAULT '' CHECK (length(subtitle) <= 200),
  description          text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  cover_key            text CHECK (cover_key IS NULL OR cover_key ~ '^magazine(-trash)?/[a-z0-9/_.-]+\.webp$'),
  cover_bytes          bigint CHECK (cover_bytes IS NULL OR cover_bytes > 0),
  cover_md5            text CHECK (cover_md5 IS NULL OR cover_md5 ~ '^[0-9a-f]{32}$'),
  cover_w              integer CHECK (cover_w IS NULL OR cover_w BETWEEN 50 AND 10000),
  cover_h              integer CHECK (cover_h IS NULL OR cover_h BETWEEN 50 AND 10000),
  live_version         uuid,
  page_count           integer CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 1000),
  draft_version        uuid,
  draft_expected_pages integer CHECK (draft_expected_pages IS NULL OR draft_expected_pages BETWEEN 1 AND 1000),
  page_w               integer CHECK (page_w IS NULL OR page_w BETWEEN 50 AND 10000),
  page_h               integer CHECK (page_h IS NULL OR page_h BETWEEN 50 AND 10000),
  music_key            text CHECK (music_key IS NULL OR music_key ~ '^magazine(-trash)?/[a-z0-9/_.-]+\.(mp3|m4a|ogg)$'),
  music_title          text NOT NULL DEFAULT '' CHECK (length(music_title) <= 120),
  music_volume         numeric NOT NULL DEFAULT 0.5 CHECK (music_volume BETWEEN 0 AND 1),
  music_bytes          bigint CHECK (music_bytes IS NULL OR music_bytes > 0),
  music_md5            text CHECK (music_md5 IS NULL OR music_md5 ~ '^[0-9a-f]{32}$'),
  admin_readers        integer NOT NULL DEFAULT 0 CHECK (admin_readers >= 0),
  admin_rating         numeric NOT NULL DEFAULT 0 CHECK (admin_rating BETWEEN 0 AND 5),
  admin_rating_count   integer NOT NULL DEFAULT 0 CHECK (admin_rating_count >= 0),
  contents             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(contents) = 'array'),
  seo_title            text NOT NULL DEFAULT '' CHECK (length(seo_title) <= 120),
  seo_description      text NOT NULL DEFAULT '' CHECK (length(seo_description) <= 320),
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'trashed')),
  files_rev            bigint NOT NULL DEFAULT 1,
  verified_at          timestamptz,
  verified_version     uuid,
  verified_rev         bigint,
  hide_files_pending   boolean NOT NULL DEFAULT false,
  first_published_at   timestamptz,
  published_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT magazine_issues_published_has_pages CHECK (status <> 'published' OR (live_version IS NOT NULL AND page_count IS NOT NULL)),
  CONSTRAINT magazine_issues_draft_pair CHECK ((draft_version IS NULL) = (draft_expected_pages IS NULL))
);
-- P28: magazine_issues · a few issues a year (tens) · library list of published issues, newest first; reviewed 2026-12-01.
CREATE INDEX magazine_issues_published_idx ON public.magazine_issues (first_published_at DESC) WHERE status = 'published';

CREATE TABLE public.magazine_pages (
  issue_id     uuid NOT NULL REFERENCES public.magazine_issues (id) ON DELETE CASCADE,
  version_id   uuid NOT NULL,
  page_no      integer NOT NULL CHECK (page_no BETWEEN 1 AND 1000),
  key_l        text NOT NULL CHECK (key_l ~ '^magazine(-trash)?/[a-z0-9/_.-]+\.webp$'),
  key_m        text NOT NULL CHECK (key_m ~ '^magazine(-trash)?/[a-z0-9/_.-]+\.webp$'),
  key_s        text NOT NULL CHECK (key_s ~ '^magazine(-trash)?/[a-z0-9/_.-]+\.webp$'),
  bytes_l      bigint NOT NULL CHECK (bytes_l > 0),
  bytes_m      bigint NOT NULL CHECK (bytes_m > 0),
  bytes_s      bigint NOT NULL CHECK (bytes_s > 0),
  md5_l        text NOT NULL CHECK (md5_l ~ '^[0-9a-f]{32}$'),
  md5_m        text NOT NULL CHECK (md5_m ~ '^[0-9a-f]{32}$'),
  md5_s        text NOT NULL CHECK (md5_s ~ '^[0-9a-f]{32}$'),
  width        integer NOT NULL CHECK (width BETWEEN 50 AND 10000),
  height       integer NOT NULL CHECK (height BETWEEN 50 AND 10000),
  text         text NOT NULL DEFAULT '' CHECK (length(text) <= 20000),
  text_source  text NOT NULL DEFAULT 'none' CHECK (text_source IN ('pdf', 'ocr', 'admin', 'none')),
  description  text NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  needs_check  boolean NOT NULL DEFAULT false,
  verified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issue_id, version_id, page_no),
  CONSTRAINT magazine_pages_three_keys CHECK (key_l <> key_m AND key_m <> key_s AND key_l <> key_s)
);

CREATE TABLE public.magazine_trash (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id     uuid NOT NULL,                -- no FK on purpose: the record outlives a permanent delete
  kind         text NOT NULL CHECK (kind IN ('issue', 'version')),
  version_id   uuid,
  snapshot     jsonb NOT NULL,
  trash_folder text CHECK (trash_folder IS NULL OR trash_folder ~ '^magazine-trash/[a-z0-9-]+/$'),
  move_after   timestamptz NOT NULL,
  moved_at     timestamptz,
  removed_at   timestamptz NOT NULL DEFAULT now(),
  removed_by   uuid,
  purge_after  timestamptz NOT NULL,
  restored_at  timestamptz,
  restored_by  uuid,
  purged_at    timestamptz,
  CONSTRAINT magazine_trash_kind_version CHECK ((kind = 'issue') = (version_id IS NULL))
);
-- P28: magazine_trash · a few rows a month · Trash rows of one issue (Admin Trash tab, purge of a whole issue); reviewed 2026-12-01.
CREATE INDEX magazine_trash_issue_idx ON public.magazine_trash (issue_id);
-- P28: magazine_trash · a few rows a month · daily cleanup finds open items whose move/purge time passed; reviewed 2026-12-01.
CREATE INDEX magazine_trash_open_idx ON public.magazine_trash (move_after, purge_after)
  WHERE restored_at IS NULL AND purged_at IS NULL;

CREATE TABLE public.magazine_audit (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id uuid,
  actor    uuid,
  action   text NOT NULL CHECK (length(action) <= 40),
  note     text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  at       timestamptz NOT NULL DEFAULT now()
);
-- P28: magazine_audit · tens of rows per issue · Admin history of one issue, newest first; reviewed 2026-12-01.
CREATE INDEX magazine_audit_issue_idx ON public.magazine_audit (issue_id, at DESC);

-- ── 2. switch: who may see the Magazine ───────────────────────────────────────────────────────────────────
LOCK TABLE public.feature_access IN ACCESS EXCLUSIVE MODE;

DO $switch$
DECLARE _def text; _keys text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_constraint c
   WHERE c.conrelid = 'public.feature_access'::regclass AND c.conname = 'feature_access_feature_check';
  IF _def IS NULL OR _def !~ '^CHECK \(\(feature = ANY \(ARRAY\[''[a-z0-9_]+''::text(, ''[a-z0-9_]+''::text)*\]\)\)\)$' THEN
    RAISE EXCEPTION 'MAG-7400-PRE-004: feature_access_feature_check is not a plain key list (read: %)', coalesce(_def, '<none>');
  END IF;
  SELECT array_agg(t.m[1] ORDER BY t.i) INTO _keys
    FROM regexp_matches(_def, '''([a-z0-9_]+)''::text', 'g') WITH ORDINALITY AS t(m, i);
  EXECUTE format(
    'ALTER TABLE public.feature_access DROP CONSTRAINT feature_access_feature_check, '
    'ADD CONSTRAINT feature_access_feature_check CHECK (feature IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ' ORDER BY i)
       FROM unnest(_keys || ARRAY['magazine']) WITH ORDINALITY AS u(k, i)));
END
$switch$;

WITH ins AS (
  INSERT INTO public.feature_access (feature, mode) VALUES ('magazine', 'off') RETURNING feature
)
INSERT INTO public.feature_access_audit (actor, feature, action, old_value, new_value, note)
SELECT NULL, ins.feature, 'mode', NULL, 'off', '20261201_7400: Magazine switch created Off (admins only)' FROM ins;

-- ── 3. helpers (internal) ─────────────────────────────────────────────────────────────────────────────────
-- True when the caller is an admin. Used by the read rules (callable signed out: answers false).
CREATE FUNCTION public.magazine_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND coalesce(public.has_role((SELECT auth.uid()), 'admin'::public.app_role), false);
$fn$;
REVOKE ALL ON FUNCTION public.magazine_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.magazine_is_admin() TO anon, authenticated, service_role;

-- True when the caller may see published issues: switch Everyone (signed-out visitors and Google included),
-- or Selected and the caller is on the list, or the caller is an admin.
CREATE FUNCTION public.magazine_open()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine' AND mode = 'everyone')
      OR public.feature_allowed('magazine', (SELECT auth.uid()))
      OR public.magazine_is_admin();
$fn$;
REVOKE ALL ON FUNCTION public.magazine_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.magazine_open() TO anon, authenticated, service_role;

CREATE FUNCTION public.magazine_admin_uid()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := (SELECT auth.uid());
BEGIN
  IF _uid IS NULL OR NOT coalesce(public.has_role(_uid, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'Only an admin can change the Magazine.' USING ERRCODE = '42501';
  END IF;
  RETURN _uid;
END
$fn$;
REVOKE ALL ON FUNCTION public.magazine_admin_uid() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.magazine_log(_issue uuid, _actor uuid, _action text, _note text DEFAULT '')
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
  INSERT INTO public.magazine_audit (issue_id, actor, action, note) VALUES (_issue, _actor, _action, left(coalesce(_note, ''), 500));
$fn$;
REVOKE ALL ON FUNCTION public.magazine_log(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Full copy of the issue row and its pages (all versions, or one version).
CREATE FUNCTION public.magazine_snapshot(_issue uuid, _version uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT jsonb_build_object(
           'taken_at', now(),
           'issue', (SELECT to_jsonb(i) FROM public.magazine_issues i WHERE i.id = _issue),
           'pages', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.version_id, p.page_no)
                                FROM public.magazine_pages p
                               WHERE p.issue_id = _issue AND (_version IS NULL OR p.version_id = _version)), '[]'::jsonb));
$fn$;
REVOKE ALL ON FUNCTION public.magazine_snapshot(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A version that leaves use (replaced, abandoned): goes to Trash; its files move after _move_after.
CREATE FUNCTION public.magazine_trash_version(_issue uuid, _version uuid, _actor uuid, _move_after timestamptz)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.magazine_pages WHERE issue_id = _issue AND version_id = _version) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.magazine_trash (issue_id, kind, version_id, snapshot, move_after, removed_by, purge_after)
  VALUES (_issue, 'version', _version, public.magazine_snapshot(_issue, _version), _move_after, _actor,
          _move_after + interval '30 days')
  RETURNING id INTO _id;
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.magazine_trash_version(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- ── 4. read rules ─────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.magazine_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.magazine_pages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.magazine_trash  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.magazine_audit  ENABLE ROW LEVEL SECURITY;

CREATE POLICY magazine_issues_read ON public.magazine_issues FOR SELECT TO anon, authenticated
  USING ((status = 'published' AND (SELECT public.magazine_open()))
         OR (SELECT public.magazine_is_admin()));

CREATE POLICY magazine_pages_read ON public.magazine_pages FOR SELECT TO anon, authenticated
  USING (((SELECT public.magazine_open())
          AND EXISTS (SELECT 1 FROM public.magazine_issues i
                       WHERE i.id = magazine_pages.issue_id AND i.status = 'published'
                         AND i.live_version = magazine_pages.version_id))
         OR (SELECT public.magazine_is_admin()));

CREATE POLICY magazine_trash_admin_read ON public.magazine_trash FOR SELECT TO authenticated
  USING ((SELECT public.magazine_is_admin()));

CREATE POLICY magazine_audit_admin_read ON public.magazine_audit FOR SELECT TO authenticated
  USING ((SELECT public.magazine_is_admin()));

REVOKE ALL ON public.magazine_issues, public.magazine_pages, public.magazine_trash, public.magazine_audit
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.magazine_issues, public.magazine_pages TO anon, authenticated;
GRANT SELECT ON public.magazine_trash, public.magazine_audit TO authenticated;
GRANT ALL ON public.magazine_issues, public.magazine_pages, public.magazine_trash, public.magazine_audit TO service_role;

-- ── 5. admin actions ──────────────────────────────────────────────────────────────────────────────────────
-- Create (_id NULL) or change an issue. Only the listed fields; unknown fields are refused. Returns the id.
-- cover_* / music_* describe files already uploaded under magazine/<issue id>/; changing them needs a new
-- server file check before Publish.
CREATE FUNCTION public.magazine_save(_id uuid, _f jsonb)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _uid   uuid := public.magazine_admin_uid();
  _row   public.magazine_issues;
  _bad   text;
  _pref  text;
  _files boolean;
BEGIN
  IF _f IS NULL OR jsonb_typeof(_f) <> 'object' THEN
    RAISE EXCEPTION 'MAG-SAVE-001: nothing to save' USING ERRCODE = '22023';
  END IF;
  SELECT k INTO _bad FROM jsonb_object_keys(_f) k
   WHERE k NOT IN ('slug', 'issue_number', 'issue_label', 'title', 'subtitle', 'description',
                   'cover_key', 'cover_bytes', 'cover_md5', 'cover_w', 'cover_h',
                   'music_key', 'music_title', 'music_volume', 'music_bytes', 'music_md5',
                   'admin_readers', 'admin_rating', 'admin_rating_count', 'contents', 'seo_title', 'seo_description')
   LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MAG-SAVE-002: unknown field %', _bad USING ERRCODE = '22023';
  END IF;

  IF _id IS NULL THEN
    IF coalesce(btrim(_f ->> 'slug'), '') = '' OR coalesce(btrim(_f ->> 'title'), '') = '' THEN
      RAISE EXCEPTION 'A new issue needs a title and a web address.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.magazine_issues WHERE slug = lower(btrim(_f ->> 'slug'))) THEN
      RAISE EXCEPTION 'This web address is already used by another issue.' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.magazine_issues (slug, title) VALUES (lower(btrim(_f ->> 'slug')), btrim(_f ->> 'title'))
    RETURNING * INTO _row;
    PERFORM public.magazine_log(_row.id, _uid, 'create', _row.slug);
  ELSE
    SELECT * INTO _row FROM public.magazine_issues WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
    IF _row.status = 'trashed' THEN RAISE EXCEPTION 'This issue is in Trash. Restore it first.' USING ERRCODE = '22023'; END IF;
  END IF;

  IF _f ? 'slug' AND _row.first_published_at IS NOT NULL AND lower(btrim(_f ->> 'slug')) IS DISTINCT FROM _row.slug THEN
    RAISE EXCEPTION 'The web address is locked after the first Publish.' USING ERRCODE = '22023';
  END IF;
  IF _f ? 'slug' AND EXISTS (SELECT 1 FROM public.magazine_issues
                              WHERE slug = lower(btrim(_f ->> 'slug')) AND id <> _row.id) THEN
    RAISE EXCEPTION 'This web address is already used by another issue.' USING ERRCODE = '23505';
  END IF;

  _pref := 'magazine/' || _row.id::text || '/';
  IF _f ? 'cover_key' AND (_f ->> 'cover_key') IS NOT NULL AND left(_f ->> 'cover_key', length(_pref)) <> _pref THEN
    RAISE EXCEPTION 'MAG-SAVE-003: cover file must be inside this issue''s folder' USING ERRCODE = '22023';
  END IF;
  IF _f ? 'music_key' AND (_f ->> 'music_key') IS NOT NULL AND left(_f ->> 'music_key', length(_pref)) <> _pref THEN
    RAISE EXCEPTION 'MAG-SAVE-004: music file must be inside this issue''s folder' USING ERRCODE = '22023';
  END IF;

  IF _f ? 'contents' THEN
    IF jsonb_typeof(_f -> 'contents') <> 'array' OR jsonb_array_length(_f -> 'contents') > 200
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(_f -> 'contents') e
                   WHERE jsonb_typeof(e) <> 'object'
                      OR jsonb_typeof(e -> 'page') <> 'number'
                      OR (CASE WHEN (e ->> 'page') ~ '^[0-9]{1,4}$' THEN (e ->> 'page')::int ELSE 0 END) < 1
                      OR jsonb_typeof(e -> 'title') <> 'string'
                      OR length(btrim(e ->> 'title')) NOT BETWEEN 1 AND 200) THEN
      RAISE EXCEPTION 'MAG-SAVE-005: "In this issue" rows need a page number and a title (max 200 rows)' USING ERRCODE = '22023';
    END IF;
  END IF;

  _files := (_f ? 'cover_key'   AND (_f ->> 'cover_key')   IS DISTINCT FROM _row.cover_key)
         OR (_f ? 'cover_bytes' AND (_f ->> 'cover_bytes')::bigint IS DISTINCT FROM _row.cover_bytes)
         OR (_f ? 'cover_md5'   AND (_f ->> 'cover_md5')   IS DISTINCT FROM _row.cover_md5)
         OR (_f ? 'music_key'   AND (_f ->> 'music_key')   IS DISTINCT FROM _row.music_key)
         OR (_f ? 'music_bytes' AND (_f ->> 'music_bytes')::bigint IS DISTINCT FROM _row.music_bytes)
         OR (_f ? 'music_md5'   AND (_f ->> 'music_md5')   IS DISTINCT FROM _row.music_md5);

  UPDATE public.magazine_issues SET
    slug               = CASE WHEN _f ? 'slug' THEN lower(btrim(_f ->> 'slug')) ELSE slug END,
    issue_number       = CASE WHEN _f ? 'issue_number' THEN (_f ->> 'issue_number')::integer ELSE issue_number END,
    issue_label        = CASE WHEN _f ? 'issue_label' THEN coalesce(btrim(_f ->> 'issue_label'), '') ELSE issue_label END,
    title              = CASE WHEN _f ? 'title' THEN btrim(_f ->> 'title') ELSE title END,
    subtitle           = CASE WHEN _f ? 'subtitle' THEN coalesce(btrim(_f ->> 'subtitle'), '') ELSE subtitle END,
    description        = CASE WHEN _f ? 'description' THEN coalesce(btrim(_f ->> 'description'), '') ELSE description END,
    cover_key          = CASE WHEN _f ? 'cover_key' THEN _f ->> 'cover_key' ELSE cover_key END,
    cover_bytes        = CASE WHEN _f ? 'cover_bytes' THEN (_f ->> 'cover_bytes')::bigint ELSE cover_bytes END,
    cover_md5          = CASE WHEN _f ? 'cover_md5' THEN _f ->> 'cover_md5' ELSE cover_md5 END,
    cover_w            = CASE WHEN _f ? 'cover_w' THEN (_f ->> 'cover_w')::integer ELSE cover_w END,
    cover_h            = CASE WHEN _f ? 'cover_h' THEN (_f ->> 'cover_h')::integer ELSE cover_h END,
    music_key          = CASE WHEN _f ? 'music_key' THEN _f ->> 'music_key' ELSE music_key END,
    music_title        = CASE WHEN _f ? 'music_title' THEN coalesce(btrim(_f ->> 'music_title'), '') ELSE music_title END,
    music_volume       = CASE WHEN _f ? 'music_volume' THEN (_f ->> 'music_volume')::numeric ELSE music_volume END,
    music_bytes        = CASE WHEN _f ? 'music_bytes' THEN (_f ->> 'music_bytes')::bigint ELSE music_bytes END,
    music_md5          = CASE WHEN _f ? 'music_md5' THEN _f ->> 'music_md5' ELSE music_md5 END,
    admin_readers      = CASE WHEN _f ? 'admin_readers' THEN (_f ->> 'admin_readers')::integer ELSE admin_readers END,
    admin_rating       = CASE WHEN _f ? 'admin_rating' THEN (_f ->> 'admin_rating')::numeric ELSE admin_rating END,
    admin_rating_count = CASE WHEN _f ? 'admin_rating_count' THEN (_f ->> 'admin_rating_count')::integer ELSE admin_rating_count END,
    contents           = CASE WHEN _f ? 'contents' THEN _f -> 'contents' ELSE contents END,
    seo_title          = CASE WHEN _f ? 'seo_title' THEN coalesce(btrim(_f ->> 'seo_title'), '') ELSE seo_title END,
    seo_description    = CASE WHEN _f ? 'seo_description' THEN coalesce(btrim(_f ->> 'seo_description'), '') ELSE seo_description END,
    files_rev          = CASE WHEN _files THEN files_rev + 1 ELSE files_rev END,
    verified_at        = CASE WHEN _files THEN NULL ELSE verified_at END,
    verified_rev       = CASE WHEN _files THEN NULL ELSE verified_rev END,
    updated_at         = now()
  WHERE id = _row.id;

  IF _id IS NOT NULL THEN
    PERFORM public.magazine_log(_row.id, _uid, 'save', CASE WHEN _files THEN 'files changed' ELSE '' END);
  END IF;
  RETURN _row.id;
END
$fn$;

-- Start uploading a new set of pages. The live pages stay live until Publish. An unfinished earlier upload
-- (if it has pages) goes to Trash. Returns the new version id (the random folder name).
CREATE FUNCTION public.magazine_start_version(_issue uuid, _pages integer)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.magazine_admin_uid(); _row public.magazine_issues; _v uuid := gen_random_uuid();
BEGIN
  IF _pages IS NULL OR _pages NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Page count must be 1 to 1000.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.status = 'trashed' THEN RAISE EXCEPTION 'This issue is in Trash. Restore it first.' USING ERRCODE = '22023'; END IF;
  IF _row.draft_version IS NOT NULL THEN
    PERFORM public.magazine_trash_version(_issue, _row.draft_version, _uid, now());
  END IF;
  UPDATE public.magazine_issues
     SET draft_version = _v, draft_expected_pages = _pages,
         files_rev = files_rev + 1, verified_at = NULL, verified_rev = NULL, verified_version = NULL, updated_at = now()
   WHERE id = _issue;
  PERFORM public.magazine_log(_issue, _uid, 'start_version', _pages || ' pages');
  RETURN _v;
END
$fn$;

-- Record one uploaded page (3 files) of the upload in progress. Re-sending a page replaces its record and
-- clears its server check. A page counts as done only after the file service confirmed its files.
CREATE FUNCTION public.magazine_add_page(_issue uuid, _version uuid, _page_no integer, _p jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.magazine_admin_uid(); _row public.magazine_issues; _pref text;
BEGIN
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.draft_version IS DISTINCT FROM _version THEN
    RAISE EXCEPTION 'MAG-PAGE-001: this upload is no longer the current one — start again' USING ERRCODE = '22023';
  END IF;
  IF _page_no IS NULL OR _page_no NOT BETWEEN 1 AND _row.draft_expected_pages THEN
    RAISE EXCEPTION 'MAG-PAGE-002: page % is outside 1..%', _page_no, _row.draft_expected_pages USING ERRCODE = '22023';
  END IF;
  IF _p IS NULL OR jsonb_typeof(_p) <> 'object' THEN
    RAISE EXCEPTION 'MAG-PAGE-003: page record missing' USING ERRCODE = '22023';
  END IF;
  _pref := 'magazine/' || _issue::text || '/' || _version::text || '/';
  IF left(_p ->> 'key_l', length(_pref)) IS DISTINCT FROM _pref OR left(_p ->> 'key_m', length(_pref)) IS DISTINCT FROM _pref
     OR left(_p ->> 'key_s', length(_pref)) IS DISTINCT FROM _pref THEN
    RAISE EXCEPTION 'MAG-PAGE-004: page files must be inside this upload''s folder' USING ERRCODE = '22023';
  END IF;
  IF coalesce(_p ->> 'text_source', 'none') NOT IN ('pdf', 'ocr', 'admin', 'none') THEN
    RAISE EXCEPTION 'MAG-PAGE-005: unknown text source' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.magazine_pages AS p
    (issue_id, version_id, page_no, key_l, key_m, key_s, bytes_l, bytes_m, bytes_s, md5_l, md5_m, md5_s,
     width, height, text, text_source, description, needs_check)
  VALUES
    (_issue, _version, _page_no, _p ->> 'key_l', _p ->> 'key_m', _p ->> 'key_s',
     (_p ->> 'bytes_l')::bigint, (_p ->> 'bytes_m')::bigint, (_p ->> 'bytes_s')::bigint,
     _p ->> 'md5_l', _p ->> 'md5_m', _p ->> 'md5_s',
     (_p ->> 'width')::integer, (_p ->> 'height')::integer,
     coalesce(_p ->> 'text', ''), coalesce(_p ->> 'text_source', 'none'), coalesce(btrim(_p ->> 'description'), ''),
     coalesce((_p ->> 'needs_check')::boolean, false))
  ON CONFLICT (issue_id, version_id, page_no) DO UPDATE SET
    key_l = EXCLUDED.key_l, key_m = EXCLUDED.key_m, key_s = EXCLUDED.key_s,
    bytes_l = EXCLUDED.bytes_l, bytes_m = EXCLUDED.bytes_m, bytes_s = EXCLUDED.bytes_s,
    md5_l = EXCLUDED.md5_l, md5_m = EXCLUDED.md5_m, md5_s = EXCLUDED.md5_s,
    width = EXCLUDED.width, height = EXCLUDED.height,
    text = EXCLUDED.text, text_source = EXCLUDED.text_source, description = EXCLUDED.description,
    needs_check = EXCLUDED.needs_check, verified_at = NULL, updated_at = now();

  UPDATE public.magazine_issues
     SET files_rev = files_rev + 1, verified_at = NULL, verified_rev = NULL, updated_at = now()
   WHERE id = _issue;
END
$fn$;

-- Change a page's text / description (no file change, no new file check needed).
CREATE FUNCTION public.magazine_set_page_text(_issue uuid, _version uuid, _page_no integer,
                                              _text text, _text_source text, _description text, _needs_check boolean)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.magazine_admin_uid();
BEGIN
  IF coalesce(_text_source, 'admin') NOT IN ('pdf', 'ocr', 'admin', 'none') THEN
    RAISE EXCEPTION 'MAG-TEXT-001: unknown text source' USING ERRCODE = '22023';
  END IF;
  UPDATE public.magazine_pages
     SET text = coalesce(_text, ''), text_source = coalesce(_text_source, 'admin'),
         description = coalesce(btrim(_description), ''), needs_check = coalesce(_needs_check, false), updated_at = now()
   WHERE issue_id = _issue AND version_id = _version AND page_no = _page_no;
  IF NOT FOUND THEN RAISE EXCEPTION 'Page not found.' USING ERRCODE = 'P0002'; END IF;
  UPDATE public.magazine_issues SET updated_at = now() WHERE id = _issue;
END
$fn$;

-- Publish: runs every check (plan §5.4). Returns {ok:false, problems:[...]} and changes nothing when any check
-- fails; {ok:true, version} after going live. A new version replaces the live one in one step; the old one goes to
-- Trash and its files move after 24 hours.
CREATE FUNCTION public.magazine_publish(_issue uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _uid  uuid := public.magazine_admin_uid();
  _row  public.magazine_issues;
  _v    uuid;
  _n    integer;
  _pr   text[] := '{}';
  _list text;
  _w    integer;
  _h    integer;
BEGIN
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.status = 'trashed' THEN RAISE EXCEPTION 'This issue is in Trash. Restore it first.' USING ERRCODE = '22023'; END IF;
  IF _row.hide_files_pending THEN
    RETURN jsonb_build_object('ok', false, 'problems',
      jsonb_build_array('Files are still being moved after Unpublish. Try again in a minute.'));
  END IF;

  _v := coalesce(_row.draft_version, _row.live_version);
  _n := CASE WHEN _row.draft_version IS NOT NULL THEN _row.draft_expected_pages ELSE _row.page_count END;

  IF btrim(_row.title) = '' THEN _pr := _pr || 'Title is empty.'; END IF;
  IF btrim(_row.description) = '' THEN _pr := _pr || 'Description is empty.'; END IF;
  IF _row.cover_key IS NULL OR _row.cover_bytes IS NULL OR _row.cover_md5 IS NULL THEN _pr := _pr || 'Cover is missing.'; END IF;
  IF _row.music_key IS NOT NULL AND (_row.music_bytes IS NULL OR _row.music_md5 IS NULL) THEN
    _pr := _pr || 'Music record is incomplete.';
  END IF;

  IF _v IS NULL OR _n IS NULL THEN
    _pr := _pr || 'No pages uploaded yet.';
  ELSE
    SELECT string_agg(g::text, ', ' ORDER BY g) INTO _list
      FROM (SELECT g FROM generate_series(1, _n) g
             WHERE NOT EXISTS (SELECT 1 FROM public.magazine_pages p
                                WHERE p.issue_id = _issue AND p.version_id = _v AND p.page_no = g)
             ORDER BY g LIMIT 30) s;
    IF _list IS NOT NULL THEN _pr := _pr || ('Pages missing: ' || _list); END IF;

    SELECT string_agg(page_no::text, ', ' ORDER BY page_no) INTO _list
      FROM (SELECT page_no FROM public.magazine_pages
             WHERE issue_id = _issue AND version_id = _v AND page_no > _n ORDER BY page_no LIMIT 30) s;
    IF _list IS NOT NULL THEN _pr := _pr || ('Pages beyond the page count: ' || _list); END IF;

    SELECT string_agg(page_no::text, ', ' ORDER BY page_no) INTO _list
      FROM (SELECT page_no FROM public.magazine_pages
             WHERE issue_id = _issue AND version_id = _v AND btrim(text) = '' AND btrim(description) = ''
             ORDER BY page_no LIMIT 30) s;
    IF _list IS NOT NULL THEN _pr := _pr || ('Pages without text or description: ' || _list); END IF;

    SELECT string_agg(page_no::text, ', ' ORDER BY page_no) INTO _list
      FROM (SELECT page_no FROM public.magazine_pages
             WHERE issue_id = _issue AND version_id = _v AND verified_at IS NULL ORDER BY page_no LIMIT 30) s;
    IF _list IS NOT NULL THEN _pr := _pr || ('Pages not confirmed on the server: ' || _list); END IF;

    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_row.contents) e WHERE (e ->> 'page')::int > _n) THEN
      _pr := _pr || '"In this issue" points to a page that does not exist.';
    END IF;

    IF _row.verified_version IS DISTINCT FROM _v OR _row.verified_rev IS DISTINCT FROM _row.files_rev
       OR _row.verified_at IS NULL THEN
      _pr := _pr || 'Run the server file check (files changed since the last check).';
    END IF;
  END IF;

  IF cardinality(_pr) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'problems', to_jsonb(_pr));
  END IF;

  SELECT width, height INTO _w, _h FROM public.magazine_pages WHERE issue_id = _issue AND version_id = _v AND page_no = 1;

  IF _row.draft_version IS NOT NULL AND _row.live_version IS NOT NULL THEN
    PERFORM public.magazine_trash_version(_issue, _row.live_version, _uid, now() + interval '24 hours');
  END IF;

  UPDATE public.magazine_issues
     SET live_version = _v, page_count = _n, draft_version = NULL, draft_expected_pages = NULL,
         page_w = _w, page_h = _h, status = 'published', published_at = now(),
         first_published_at = coalesce(first_published_at, now()), updated_at = now()
   WHERE id = _issue;
  PERFORM public.magazine_log(_issue, _uid, 'publish', _n || ' pages');
  RETURN jsonb_build_object('ok', true, 'version', _v);
END
$fn$;

-- Unpublish: hidden from visitors at once (the read rules only show published issues). The file service then
-- moves the files to a hidden folder; Publish waits for that.
CREATE FUNCTION public.magazine_unpublish(_issue uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.magazine_admin_uid(); _row public.magazine_issues;
BEGIN
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.status <> 'published' THEN RAISE EXCEPTION 'This issue is not published.' USING ERRCODE = '22023'; END IF;
  UPDATE public.magazine_issues SET status = 'draft', hide_files_pending = true, updated_at = now() WHERE id = _issue;
  PERFORM public.magazine_log(_issue, _uid, 'unpublish', '');
  RETURN _row.live_version;
END
$fn$;

-- Delete: the issue goes to Trash for 30 days with a full snapshot; hidden at once. Returns the Trash id.
CREATE FUNCTION public.magazine_delete_to_trash(_issue uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.magazine_admin_uid(); _row public.magazine_issues; _id uuid;
BEGIN
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.status = 'trashed' THEN RAISE EXCEPTION 'This issue is already in Trash.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.magazine_trash (issue_id, kind, snapshot, move_after, removed_by, purge_after)
  VALUES (_issue, 'issue', public.magazine_snapshot(_issue), now(), _uid, now() + interval '30 days')
  RETURNING id INTO _id;
  UPDATE public.magazine_issues SET status = 'trashed', hide_files_pending = false, updated_at = now() WHERE id = _issue;
  PERFORM public.magazine_log(_issue, _uid, 'delete_to_trash', _id::text);
  RETURN _id;
END
$fn$;

REVOKE ALL ON FUNCTION public.magazine_save(uuid, jsonb), public.magazine_start_version(uuid, integer),
  public.magazine_add_page(uuid, uuid, integer, jsonb),
  public.magazine_set_page_text(uuid, uuid, integer, text, text, text, boolean),
  public.magazine_publish(uuid), public.magazine_unpublish(uuid), public.magazine_delete_to_trash(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.magazine_save(uuid, jsonb), public.magazine_start_version(uuid, integer),
  public.magazine_add_page(uuid, uuid, integer, jsonb),
  public.magazine_set_page_text(uuid, uuid, integer, text, text, text, boolean),
  public.magazine_publish(uuid), public.magazine_unpublish(uuid), public.magazine_delete_to_trash(uuid)
  TO authenticated;

-- ── 6. file-service actions (service_role only) ───────────────────────────────────────────────────────────
-- Pages whose 3 files the service opened on the file store and found right (type, size, MD5). _pages =
-- [{page_no, md5_l, md5_m, md5_s}] — a page is marked only when those match its record. Returns how many.
CREATE FUNCTION public.magazine_mark_pages_verified(_issue uuid, _version uuid, _pages jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _n integer;
BEGIN
  IF _pages IS NULL OR jsonb_typeof(_pages) <> 'array' THEN
    RAISE EXCEPTION 'MAG-VER-001: pages must be an array' USING ERRCODE = '22023';
  END IF;
  UPDATE public.magazine_pages p SET verified_at = now()
    FROM jsonb_array_elements(_pages) e
   WHERE p.issue_id = _issue AND p.version_id = _version
     AND p.page_no = (CASE WHEN (e ->> 'page_no') ~ '^[0-9]{1,4}$' THEN (e ->> 'page_no')::int ELSE -1 END)
     AND p.md5_l = e ->> 'md5_l' AND p.md5_m = e ->> 'md5_m' AND p.md5_s = e ->> 'md5_s';
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;

-- Whole-version check passed (every page + cover + music). _files_rev = the files_rev the service read BEFORE it
-- started checking; anything changed since → refused, check again.
CREATE FUNCTION public.magazine_mark_verified(_issue uuid, _version uuid, _files_rev bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _row public.magazine_issues;
BEGIN
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.files_rev <> _files_rev THEN RETURN false; END IF;
  IF coalesce(_row.draft_version, _row.live_version) IS DISTINCT FROM _version THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.magazine_pages WHERE issue_id = _issue AND version_id = _version AND verified_at IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.magazine_pages WHERE issue_id = _issue AND version_id = _version) THEN
    RETURN false;
  END IF;
  UPDATE public.magazine_issues SET verified_at = now(), verified_version = _version, verified_rev = _files_rev WHERE id = _issue;
  RETURN true;
END
$fn$;

-- After the service MOVED files from _from to _to (both folders ending in '/'), point the records at the new
-- place. _version NULL = every version of the issue (and its cover/music). A live published version is never
-- moved. With _trash_id the Trash row records where its files now are.
CREATE FUNCTION public.magazine_relocate(_issue uuid, _version uuid, _from text, _to text, _trash_id uuid, _actor uuid)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _row public.magazine_issues; _n integer; _len integer := length(_from);
BEGIN
  IF _from !~ '^magazine(-trash)?/[a-z0-9-]+(/[a-z0-9-]+)*/$' OR _to !~ '^magazine(-trash)?/[a-z0-9-]+(/[a-z0-9-]+)*/$'
     OR _from = _to THEN
    RAISE EXCEPTION 'MAG-MOVE-001: bad folder' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _issue FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue not found.' USING ERRCODE = 'P0002'; END IF;
  IF _row.status = 'published' AND (_version IS NULL OR _version = _row.live_version) THEN
    RAISE EXCEPTION 'MAG-MOVE-002: the live pages of a published issue are never moved' USING ERRCODE = '22023';
  END IF;

  UPDATE public.magazine_pages SET
    key_l = CASE WHEN left(key_l, _len) = _from THEN _to || substr(key_l, _len + 1) ELSE key_l END,
    key_m = CASE WHEN left(key_m, _len) = _from THEN _to || substr(key_m, _len + 1) ELSE key_m END,
    key_s = CASE WHEN left(key_s, _len) = _from THEN _to || substr(key_s, _len + 1) ELSE key_s END,
    verified_at = NULL, updated_at = now()
  WHERE issue_id = _issue AND (_version IS NULL OR version_id = _version)
    AND (left(key_l, _len) = _from OR left(key_m, _len) = _from OR left(key_s, _len) = _from);
  GET DIAGNOSTICS _n = ROW_COUNT;

  UPDATE public.magazine_issues SET
    cover_key = CASE WHEN _version IS NULL AND left(cover_key, _len) = _from THEN _to || substr(cover_key, _len + 1) ELSE cover_key END,
    music_key = CASE WHEN _version IS NULL AND left(music_key, _len) = _from THEN _to || substr(music_key, _len + 1) ELSE music_key END,
    files_rev = files_rev + 1, verified_at = NULL, verified_rev = NULL,
    hide_files_pending = CASE WHEN status = 'published' THEN hide_files_pending ELSE false END,
    updated_at = now()
  WHERE id = _issue;

  IF _trash_id IS NOT NULL THEN
    UPDATE public.magazine_trash
       SET trash_folder = CASE WHEN _to ~ '^magazine-trash/[a-z0-9-]+/$' THEN _to ELSE trash_folder END,
           moved_at = CASE WHEN left(_to, 15) = 'magazine-trash/' THEN now() ELSE moved_at END
     WHERE id = _trash_id AND issue_id = _issue;
  END IF;
  PERFORM public.magazine_log(_issue, _actor, 'move_files', _n || ' pages: ' || _from || ' -> ' || _to);
  RETURN _n;
END
$fn$;

-- Restore from Trash (the service has already moved the files back out of magazine-trash/). The issue comes
-- back as a Draft; a restored old version becomes the upload in progress, for checking before Publish.
CREATE FUNCTION public.magazine_restore(_trash_id uuid, _actor uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _t public.magazine_trash; _row public.magazine_issues; _n integer;
BEGIN
  IF NOT coalesce(public.has_role(_actor, 'admin'::public.app_role), false) THEN
    RAISE EXCEPTION 'Only an admin can restore.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _t FROM public.magazine_trash WHERE id = _trash_id FOR UPDATE;
  IF NOT FOUND OR _t.restored_at IS NOT NULL OR _t.purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing to restore.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _t.issue_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Issue record is gone.' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.magazine_pages
              WHERE issue_id = _t.issue_id
                AND version_id IN (CASE WHEN _t.kind = 'issue' THEN _row.live_version ELSE _t.version_id END,
                                   CASE WHEN _t.kind = 'issue' THEN _row.draft_version ELSE _t.version_id END)
                AND (key_l LIKE 'magazine-trash/%' OR key_m LIKE 'magazine-trash/%' OR key_s LIKE 'magazine-trash/%'))
     OR (_t.kind = 'issue' AND (_row.cover_key LIKE 'magazine-trash/%' OR _row.music_key LIKE 'magazine-trash/%')) THEN
    RAISE EXCEPTION 'MAG-RESTORE-001: files are still in the Trash folder' USING ERRCODE = '22023';
  END IF;

  IF _t.kind = 'issue' THEN
    IF _row.status <> 'trashed' THEN RAISE EXCEPTION 'MAG-RESTORE-002: issue is not in Trash' USING ERRCODE = '22023'; END IF;
    UPDATE public.magazine_issues SET status = 'draft', hide_files_pending = false, updated_at = now() WHERE id = _row.id;
  ELSE
    IF _row.status = 'trashed' THEN RAISE EXCEPTION 'Restore the issue first.' USING ERRCODE = '22023'; END IF;
    IF _row.draft_version IS NOT NULL THEN
      RAISE EXCEPTION 'Finish or replace the upload in progress first.' USING ERRCODE = '22023';
    END IF;
    SELECT max(page_no) INTO _n FROM public.magazine_pages WHERE issue_id = _row.id AND version_id = _t.version_id;
    IF _n IS NULL THEN RAISE EXCEPTION 'MAG-RESTORE-003: the version has no page records' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.magazine_issues
       SET draft_version = _t.version_id, draft_expected_pages = _n,
           files_rev = files_rev + 1, verified_at = NULL, verified_rev = NULL, updated_at = now()
     WHERE id = _row.id;
  END IF;
  UPDATE public.magazine_trash SET restored_at = now(), restored_by = _actor WHERE id = _trash_id;
  PERFORM public.magazine_log(_row.id, _actor, 'restore', _t.kind);
  RETURN _row.id;
END
$fn$;

-- Permanent delete of one Trash item's records, after purge_after (or earlier with _force by an admin, "Delete
-- forever"). Returns the file keys the service must delete. The Trash row and its snapshot are kept.
CREATE FUNCTION public.magazine_purge(_trash_id uuid, _actor uuid, _force boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _t public.magazine_trash; _row public.magazine_issues; _keys jsonb;
BEGIN
  SELECT * INTO _t FROM public.magazine_trash WHERE id = _trash_id FOR UPDATE;
  IF NOT FOUND OR _t.restored_at IS NOT NULL OR _t.purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing to delete.' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(_force, false) THEN
    IF NOT coalesce(public.has_role(_actor, 'admin'::public.app_role), false) THEN
      RAISE EXCEPTION 'Only an admin can delete forever.' USING ERRCODE = '42501';
    END IF;
  ELSIF _t.purge_after > now() THEN
    RAISE EXCEPTION 'MAG-PURGE-001: kept in Trash until %', _t.purge_after USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _row FROM public.magazine_issues WHERE id = _t.issue_id FOR UPDATE;

  IF _t.kind = 'version' THEN
    IF FOUND AND (_row.live_version = _t.version_id OR _row.draft_version = _t.version_id) THEN
      RAISE EXCEPTION 'MAG-PURGE-002: this version is in use' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(k), '[]'::jsonb) INTO _keys
      FROM public.magazine_pages p, LATERAL unnest(ARRAY[p.key_l, p.key_m, p.key_s]) k
     WHERE p.issue_id = _t.issue_id AND p.version_id = _t.version_id;
    DELETE FROM public.magazine_pages WHERE issue_id = _t.issue_id AND version_id = _t.version_id;
  ELSE
    IF FOUND AND _row.status <> 'trashed' THEN
      RAISE EXCEPTION 'MAG-PURGE-003: issue is not in Trash' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(k), '[]'::jsonb) INTO _keys
      FROM (SELECT unnest(ARRAY[p.key_l, p.key_m, p.key_s]) k FROM public.magazine_pages p WHERE p.issue_id = _t.issue_id
            UNION ALL SELECT _row.cover_key UNION ALL SELECT _row.music_key) s
     WHERE k IS NOT NULL;
    DELETE FROM public.magazine_issues WHERE id = _t.issue_id;   -- pages follow (ON DELETE CASCADE)
    UPDATE public.magazine_trash SET purged_at = now()
     WHERE issue_id = _t.issue_id AND id <> _trash_id AND purged_at IS NULL AND restored_at IS NULL;
  END IF;
  UPDATE public.magazine_trash SET purged_at = now() WHERE id = _trash_id;
  PERFORM public.magazine_log(_t.issue_id, _actor, 'purge', _t.kind || CASE WHEN _force THEN ' (forced)' ELSE '' END);
  RETURN _keys;
END
$fn$;

REVOKE ALL ON FUNCTION public.magazine_mark_pages_verified(uuid, uuid, jsonb), public.magazine_mark_verified(uuid, uuid, bigint),
  public.magazine_relocate(uuid, uuid, text, text, uuid, uuid), public.magazine_restore(uuid, uuid),
  public.magazine_purge(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.magazine_mark_pages_verified(uuid, uuid, jsonb), public.magazine_mark_verified(uuid, uuid, bigint),
  public.magazine_relocate(uuid, uuid, text, text, uuid, uuid), public.magazine_restore(uuid, uuid),
  public.magazine_purge(uuid, uuid, boolean)
  TO service_role;

-- ── 7. post-checks ────────────────────────────────────────────────────────────────────────────────────────
DO $post$
DECLARE _f text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine' AND mode = 'off') THEN
    RAISE EXCEPTION 'MAG-7400-POST-001: switch magazine missing or not Off';
  END IF;
  FOREACH _f IN ARRAY ARRAY['magazine_mark_pages_verified(uuid,uuid,jsonb)', 'magazine_mark_verified(uuid,uuid,bigint)',
                            'magazine_relocate(uuid,uuid,text,text,uuid,uuid)', 'magazine_restore(uuid,uuid)',
                            'magazine_purge(uuid,uuid,boolean)', 'magazine_admin_uid()', 'magazine_log(uuid,uuid,text,text)',
                            'magazine_snapshot(uuid,uuid)', 'magazine_trash_version(uuid,uuid,uuid,timestamptz)'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MAG-7400-POST-002: % is callable by members', _f;
    END IF;
  END LOOP;
  FOREACH _f IN ARRAY ARRAY['magazine_save(uuid,jsonb)', 'magazine_start_version(uuid,integer)',
                            'magazine_add_page(uuid,uuid,integer,jsonb)', 'magazine_publish(uuid)',
                            'magazine_unpublish(uuid)', 'magazine_delete_to_trash(uuid)',
                            'magazine_set_page_text(uuid,uuid,integer,text,text,text,boolean)'] LOOP
    IF has_function_privilege('anon', 'public.' || _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MAG-7400-POST-003: % is callable signed out', _f;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.magazine_issues', 'INSERT') OR has_table_privilege('authenticated', 'public.magazine_issues', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.magazine_pages', 'INSERT') OR has_table_privilege('anon', 'public.magazine_trash', 'SELECT') THEN
    RAISE EXCEPTION 'MAG-7400-POST-004: direct write or Trash read is open';
  END IF;
  RAISE NOTICE 'MAG-7400: magazine tables, rules and actions created; switch Off';
END
$post$;

COMMIT;
