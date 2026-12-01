-- ROLLBACK · 20261201_7401 — puts back the 7400 text of magazine_publish (the broken one). For the rule only.
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.magazine_publish(_issue uuid)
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
REVOKE ALL ON FUNCTION public.magazine_publish(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.magazine_publish(uuid) TO authenticated;
COMMIT;
