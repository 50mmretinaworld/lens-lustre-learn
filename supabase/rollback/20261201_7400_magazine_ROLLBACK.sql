-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261201_7400 Magazine. Lanes: staging, production.
-- NEVER DELETES MAGAZINE DATA (plan §10.7): the four tables are MOVED (with their rows, indexes and rules) into a
-- new schema magazine_kept_<timestamp> that the website cannot reach. The functions (code only) are removed and
-- the switch row and its key are removed (audited). Re-applying 7400 afterwards creates fresh, empty tables;
-- the kept rows can be copied back by hand if ever needed.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION
      'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.magazine_issues') IS NULL AND NOT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine') THEN
    RAISE EXCEPTION 'MAG-7400-RB-PRE-001: nothing to roll back';
  END IF;
END
$pre$;

-- 1. switch off and gone (menus and pages disappear for everyone)
LOCK TABLE public.feature_access IN ACCESS EXCLUSIVE MODE;
DELETE FROM public.feature_access_members WHERE feature = 'magazine';
WITH del AS (
  DELETE FROM public.feature_access WHERE feature = 'magazine' RETURNING feature, mode
)
INSERT INTO public.feature_access_audit (actor, feature, action, old_value, new_value, note)
SELECT NULL, del.feature, 'mode', del.mode, NULL, '20261201_7400 rollback: Magazine switch removed (data kept)' FROM del;

DO $unkey$
DECLARE _def text; _keys text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_constraint c
   WHERE c.conrelid = 'public.feature_access'::regclass AND c.conname = 'feature_access_feature_check';
  IF _def IS NULL OR _def !~ '^CHECK \(\(feature = ANY \(ARRAY\[''[a-z0-9_]+''::text(, ''[a-z0-9_]+''::text)*\]\)\)\)$' THEN
    RAISE EXCEPTION 'MAG-7400-RB-PRE-002: feature_access_feature_check is not a plain key list (read: %)', coalesce(_def, '<none>');
  END IF;
  SELECT array_agg(t.m[1] ORDER BY t.i) INTO _keys
    FROM regexp_matches(_def, '''([a-z0-9_]+)''::text', 'g') WITH ORDINALITY AS t(m, i)
   WHERE t.m[1] <> 'magazine';
  EXECUTE format(
    'ALTER TABLE public.feature_access DROP CONSTRAINT feature_access_feature_check, '
    'ADD CONSTRAINT feature_access_feature_check CHECK (feature IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ' ORDER BY i) FROM unnest(_keys) WITH ORDINALITY AS u(k, i)));
END
$unkey$;

-- 2. rules that call the functions go first, then the functions (code only)
DROP POLICY IF EXISTS magazine_issues_read ON public.magazine_issues;
DROP POLICY IF EXISTS magazine_pages_read ON public.magazine_pages;
DROP POLICY IF EXISTS magazine_trash_admin_read ON public.magazine_trash;
DROP POLICY IF EXISTS magazine_audit_admin_read ON public.magazine_audit;

DROP FUNCTION IF EXISTS public.magazine_save(uuid, jsonb);
DROP FUNCTION IF EXISTS public.magazine_start_version(uuid, integer);
DROP FUNCTION IF EXISTS public.magazine_add_page(uuid, uuid, integer, jsonb);
DROP FUNCTION IF EXISTS public.magazine_set_page_text(uuid, uuid, integer, text, text, text, boolean);
DROP FUNCTION IF EXISTS public.magazine_publish(uuid);
DROP FUNCTION IF EXISTS public.magazine_unpublish(uuid);
DROP FUNCTION IF EXISTS public.magazine_delete_to_trash(uuid);
DROP FUNCTION IF EXISTS public.magazine_mark_pages_verified(uuid, uuid, jsonb);
DROP FUNCTION IF EXISTS public.magazine_mark_verified(uuid, uuid, bigint);
DROP FUNCTION IF EXISTS public.magazine_relocate(uuid, uuid, text, text, uuid, uuid);
DROP FUNCTION IF EXISTS public.magazine_restore(uuid, uuid);
DROP FUNCTION IF EXISTS public.magazine_purge(uuid, uuid, boolean);
DROP FUNCTION IF EXISTS public.magazine_trash_version(uuid, uuid, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.magazine_snapshot(uuid, uuid);
DROP FUNCTION IF EXISTS public.magazine_log(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.magazine_admin_uid();
DROP FUNCTION IF EXISTS public.magazine_open();
DROP FUNCTION IF EXISTS public.magazine_is_admin();

-- 3. tables moved, not dropped
DO $keep$
DECLARE _s text := 'magazine_kept_' || to_char(clock_timestamp(), 'YYYYMMDD_HH24MISS'); _t text;
BEGIN
  EXECUTE format('CREATE SCHEMA %I', _s);
  EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC, anon, authenticated', _s);
  FOREACH _t IN ARRAY ARRAY['magazine_issues', 'magazine_pages', 'magazine_trash', 'magazine_audit'] LOOP
    IF to_regclass('public.' || _t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA %I', _t, _s);
    END IF;
  END LOOP;
  RAISE NOTICE 'MAG-7400 rollback: tables kept in schema %', _s;
END
$keep$;

DO $post$
BEGIN
  IF to_regclass('public.magazine_issues') IS NOT NULL OR to_regprocedure('public.magazine_open()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'magazine') THEN
    RAISE EXCEPTION 'MAG-7400-RB-POST: something was left in public';
  END IF;
END
$post$;

COMMIT;
