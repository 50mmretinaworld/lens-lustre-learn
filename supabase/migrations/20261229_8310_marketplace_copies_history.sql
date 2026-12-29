-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8310 · Photo Marketplace: Admin → Copies and reports, Admin → History (Owner, 29 Dec 2026, items 18, 30,
-- 35, 56, 71)
--
-- WHAT WAS WRONG
--   18  A story row is deleted about two days after it was posted (story_cleanup), and with it the only address of the
--       picture that was found. The scan now keeps the address of a story picture beside its hash (mp_scans.url).
--   56  One photo copied six times by one member = six rows and six decisions. Now one group, one decision.
--   71  Two accounts with one name looked like the same person. Every name now comes with its @name.
--   35  Reports: arrived when, how much time is left, search, oldest first.
--   30  History: which photo, which order, search, person, action, month.
--
-- WHAT IT ADDS (nothing is dropped: the site that is live now goes on with the older three lists)
--   admin_mp_copies(status)                       groups: one photo + one member, with every place it was found
--   admin_mp_copies_decide(ids, status, note)     one decision for a whole group (or some of it), at most 300
--   admin_mp_reports_list(status, q, sort, …)     reports with search, sort and counts
--   admin_mp_history(q, actions, month, …)        what was done, with the photo and the order it was done to
--   mp_scans.url + trigger mp_scans_story_url     the address of a story picture, written when it is scanned
--
-- LOCKS: ALTER TABLE mp_scans ADD COLUMN (nullable, no default) = an instant catalog change.
-- ROLLBACK: supabase/rollback/20261229_8310_marketplace_copies_history_ROLLBACK.sql
-- ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.mp_scans') IS NULL OR to_regclass('public.mp_theft_flags') IS NULL THEN
    RAISE EXCEPTION 'MP-8310-PRE-001: 20261224_8070 must be applied first';
  END IF;
  IF to_regprocedure('public.mp_photo_no(text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8310-PRE-002: 20261229_8220 must be applied first';
  END IF;
  IF to_regprocedure('public.admin_mp_copies(text)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8310-PRE-003: already applied';
  END IF;
END
$pre$;

-- ── 1 · the picture of a story stays findable ─────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_scans ADD COLUMN url text;
COMMENT ON COLUMN public.mp_scans.url IS
  'Stories only (20261229_8310): the public address of the scanned picture. The story row itself is deleted after about two days.';

CREATE FUNCTION public.tg_mp_scans_story_url()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NEW.kind = 'story' AND NEW.url IS NULL THEN
    SELECT s.image_url INTO NEW.url FROM public.stories s WHERE s.id = NEW.item_id;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_scans_story_url() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_scans_story_url BEFORE INSERT ON public.mp_scans
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_scans_story_url();

-- the stories that are still there
UPDATE public.mp_scans c SET url = s.image_url
  FROM public.stories s
 WHERE c.kind = 'story' AND c.url IS NULL AND s.id = c.item_id;

-- A text that is a uuid, as uuid; anything else = NULL (the log keeps ids as text inside jsonb).
CREATE FUNCTION public.mp_uuid(_t text)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE WHEN _t ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN _t::uuid END
$fn$;
REVOKE ALL ON FUNCTION public.mp_uuid(text) FROM PUBLIC, anon, authenticated;

-- ── 2 · look-alikes, grouped ──────────────────────────────────────────────────────────────────────────────────
-- _status NULL = all. Newest group first; at most 1000 places are read.
CREATE FUNCTION public.admin_mp_copies(_status text DEFAULT 'open')
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _res jsonb;
BEGIN
  PERFORM public.mp_require_admin();
  IF _status IS NOT NULL AND _status NOT IN ('open', 'dismissed', 'confirmed') THEN
    RAISE EXCEPTION 'MP-THEFT-001: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  WITH f AS (
    SELECT t.* FROM public.mp_theft_flags t
     WHERE _status IS NULL OR t.status = _status
     ORDER BY t.created_at DESC, t.id LIMIT 1000
  ), found AS (
    SELECT f.*,
           CASE f.kind
             WHEN 'post' THEN (SELECT coalesce(x.thumbnail_urls[f.idx + 1], x.image_urls[f.idx + 1], x.thumbnail_url, x.image_url)
                                 FROM public.posts x WHERE x.id = f.item_id)
             WHEN 'story' THEN coalesce((SELECT x.image_url FROM public.stories x WHERE x.id = f.item_id),
                                        (SELECT c.url FROM public.mp_scans c WHERE c.kind = 'story' AND c.item_id = f.item_id AND c.idx = f.idx))
             WHEN 'entry' THEN (SELECT coalesce(x.photo_thumbnails[f.idx + 1], x.photos[f.idx + 1])
                                  FROM public.competition_entries x WHERE x.id = f.item_id)
             ELSE (SELECT coalesce(x.thumbnail_url, x.image_url) FROM public.portfolio_images x WHERE x.id = f.item_id) END AS url,
           (f.kind = 'post' AND EXISTS (SELECT 1 FROM public.posts x WHERE x.id = f.item_id)) AS there
      FROM f
  ), g AS (
    SELECT n.photo_id, n.uploader, max(n.created_at) AS at, bool_or(n.licensed) AS licensed,
           jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'item_id', n.item_id, 'idx', n.idx, 'distance', n.distance,
                                        'status', n.status, 'note', n.note, 'created_at', n.created_at, 'decided_at', n.decided_at,
                                        'url', n.url, 'there', n.there)
                     ORDER BY n.kind, n.created_at DESC, n.id) AS items
      FROM found n GROUP BY n.photo_id, n.uploader
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'photo_id', p.id, 'title', p.title, 'preview_key', p.preview_key, 'photo_status', p.status,
           'seller_id', p.seller_id, 'seller_name', ps.full_name, 'seller_handle', ps.custom_url,
           'uploader', g.uploader, 'uploader_name', pu.full_name, 'uploader_handle', pu.custom_url,
           'licensed', g.licensed, 'at', g.at, 'items', g.items) ORDER BY g.at DESC, p.id, g.uploader), '[]'::jsonb)
    INTO _res
    FROM g JOIN public.mp_photos p ON p.id = g.photo_id
    LEFT JOIN public.profiles ps ON ps.id = p.seller_id
    LEFT JOIN public.profiles pu ON pu.id = g.uploader;
  RETURN _res;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_copies(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_copies(text) TO authenticated;

-- One decision for all the places given. Every place is written to the log by admin_mp_theft_decide, as before.
CREATE FUNCTION public.admin_mp_copies_decide(_ids uuid[], _status text, _note text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _i uuid; _n integer := 0;
BEGIN
  PERFORM public.mp_require_admin();
  IF coalesce(cardinality(_ids), 0) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'MP-THEFT-005: choose 1 to 300 pictures' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR _i IN SELECT DISTINCT u.x FROM unnest(_ids) AS u(x) ORDER BY u.x LOOP
    PERFORM public.admin_mp_theft_decide(_i, _status, _note);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_copies_decide(uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_copies_decide(uuid[], text, text) TO authenticated;

-- ── 3 · reports: search, oldest first, counts ─────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_reports_list(_status text DEFAULT NULL, _q text DEFAULT NULL, _sort text DEFAULT 'old',
                                             _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 120), '\s+', ' ', 'g')));
  _no text;
  _lim integer := least(greatest(coalesce(_limit, 50), 1), 200);
  _off integer := greatest(coalesce(_offset, 0), 0);
  _res jsonb;
BEGIN
  PERFORM public.mp_require_admin();
  IF _status IS NOT NULL AND _status NOT IN ('new', 'in_review', 'actioned', 'rejected') THEN
    RAISE EXCEPTION 'MP-REPORT-010: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(_sort, 'old') NOT IN ('old', 'new') THEN
    RAISE EXCEPTION 'MP-REPORT-012: unknown order of the list' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _no := public.mp_photo_no(_w);
  WITH base AS (
    SELECT r.*, p.title AS photo_title, p.preview_key, p.seller_id, ps.full_name AS seller_name, ps.custom_url AS seller_handle,
           pr.full_name AS reporter_name, pr.custom_url AS reporter_handle
      FROM public.mp_reports r
      LEFT JOIN public.mp_photos p ON p.id = r.photo_id
      LEFT JOIN public.profiles ps ON ps.id = p.seller_id
      LEFT JOIN public.profiles pr ON pr.id = r.reporter
     WHERE _w = ''
        OR (_no IS NOT NULL AND starts_with(coalesce(r.photo_id::text, ''), _no))
        OR position(_w IN lower(concat_ws(' ', p.title, r.licence_no, r.contact_email, pr.full_name, '@' || pr.custom_url))) > 0
        OR (position('@' IN _w) > 1 AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = r.reporter
                                                   AND position(_w IN lower(coalesce(u.email, ''))) > 0))
  ), shown AS (
    SELECT * FROM base b WHERE _status IS NULL OR b.status = _status
  ), page AS (
    SELECT s.*, row_number() OVER (ORDER BY CASE WHEN coalesce(_sort, 'old') = 'old' THEN s.created_at END ASC, s.created_at DESC, s.id) AS o
      FROM shown s ORDER BY o LIMIT _lim OFFSET _off
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM shown),
    'counts', (SELECT jsonb_build_object('all', count(*), 'new', count(*) FILTER (WHERE b.status = 'new'),
                        'in_review', count(*) FILTER (WHERE b.status = 'in_review'),
                        'actioned', count(*) FILTER (WHERE b.status = 'actioned'),
                        'rejected', count(*) FILTER (WHERE b.status = 'rejected')) FROM base b),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', r.id, 'created_at', r.created_at, 'kind', r.kind, 'status', r.status, 'photo_id', r.photo_id,
                'photo_title', r.photo_title, 'preview_key', r.preview_key, 'licence_no', r.licence_no, 'where_url', r.where_url,
                'details', r.details, 'contact_email', r.contact_email, 'admin_note', r.admin_note, 'decided_at', r.decided_at,
                'reporter', r.reporter, 'reporter_name', r.reporter_name, 'reporter_handle', r.reporter_handle,
                'seller_id', r.seller_id, 'seller_name', r.seller_name, 'seller_handle', r.seller_handle) ORDER BY r.o), '[]'::jsonb) FROM page r))
    INTO _res;
  RETURN _res;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_reports_list(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_reports_list(text, text, text, integer, integer) TO authenticated;

-- ── 4 · history: what was done, to which photo or order ───────────────────────────────────────────────────────
-- _month 'YYYY-MM' in India time. _before = the id of the last line already shown (older lines follow).
CREATE FUNCTION public.admin_mp_history(_q text DEFAULT NULL, _actions text[] DEFAULT NULL, _month text DEFAULT NULL,
                                        _before bigint DEFAULT NULL, _limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _w text := lower(btrim(regexp_replace(left(coalesce(_q, ''), 120), '\s+', ' ', 'g')));
  _no text;
  _short text;
  _from timestamptz;
  _to timestamptz;
  _lim integer := least(greatest(coalesce(_limit, 50), 1), 1000);
  _res jsonb;
BEGIN
  PERFORM public.mp_require_admin();
  IF _month IS NOT NULL THEN
    IF _month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' THEN
      RAISE EXCEPTION 'MP-HIST-001: unknown month' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _from := (_month || '-01')::timestamp AT TIME ZONE 'Asia/Kolkata';
    _to := ((_month || '-01')::timestamp + interval '1 month') AT TIME ZONE 'Asia/Kolkata';
  END IF;
  _no := public.mp_photo_no(_w);                                                                          -- #27df5dbc
  _short := CASE WHEN _w ~ '^#?[0-9a-f]{4}-?[0-9a-f]{0,4}$' THEN replace(ltrim(_w, '#'), '-', '') END;      -- 8c1f-27aa

  WITH line AS (
    SELECT a.id, a.at, a.actor, a.action, a.target_user, a.detail,
           pa.full_name AS actor_name, pa.custom_url AS actor_handle, pt.full_name AS target_name, pt.custom_url AS target_handle,
           o.id AS order_id, o.licence_no, coalesce(k.code, a.detail ->> 'code') AS code,
           ph.id AS photo_id, coalesce(ph.title, o.title, a.detail ->> 'title') AS photo_title, ph.preview_key,
           a.detail ->> 'name' AS thing
      FROM public.mp_audit a
      LEFT JOIN public.profiles pa ON pa.id = a.actor
      LEFT JOIN public.profiles pt ON pt.id = a.target_user
      LEFT JOIN public.mp_orders o ON o.id = public.mp_uuid(a.detail ->> 'order')
      LEFT JOIN public.mp_reports r ON r.id = public.mp_uuid(a.detail ->> 'report')
      LEFT JOIN public.mp_coupons k ON k.id = public.mp_uuid(a.detail ->> 'coupon')
      LEFT JOIN public.mp_photos ph ON ph.id = coalesce(public.mp_uuid(a.detail ->> 'photo'), o.photo_id, r.photo_id)
     WHERE (_actions IS NULL OR a.action = ANY (_actions))
       AND (_from IS NULL OR (a.at >= _from AND a.at < _to))
       AND (_before IS NULL OR a.id < _before)
       AND (_w = ''
            OR (_no IS NOT NULL AND starts_with(coalesce(ph.id::text, a.detail ->> 'photo', ''), _no))
            OR (_short IS NOT NULL AND starts_with(coalesce(o.id::text, ''), _short))
            OR o.id::text = ltrim(_w, '#')
            OR position(_w IN lower(concat_ws(' ', coalesce(ph.title, o.title, a.detail ->> 'title'), o.licence_no, pa.full_name, '@' || pa.custom_url,
                                              pt.full_name, '@' || pt.custom_url, coalesce(k.code, a.detail ->> 'code'), a.detail ->> 'name'))) > 0)
     ORDER BY a.id DESC
     LIMIT _lim + 1
  ), page AS (SELECT * FROM line ORDER BY id DESC LIMIT _lim)
  SELECT jsonb_build_object(
    'more', (SELECT count(*) FROM line) > _lim,
    'first', (SELECT min(a.at) FROM public.mp_audit a),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', l.id, 'at', l.at, 'actor', l.actor, 'actor_name', l.actor_name, 'actor_handle', l.actor_handle, 'action', l.action,
                'target_user', l.target_user, 'target_name', l.target_name, 'target_handle', l.target_handle,
                'photo_id', coalesce(l.photo_id, public.mp_uuid(l.detail ->> 'photo')), 'photo_title', l.photo_title, 'photo_there', l.photo_id IS NOT NULL,
                'preview_key', l.preview_key, 'order_id', l.order_id, 'licence_no', l.licence_no, 'code', l.code, 'thing', l.thing,
                'note', coalesce(nullif(l.detail ->> 'note', ''), nullif(l.detail ->> 'reason', ''))) ORDER BY l.id DESC), '[]'::jsonb) FROM page l))
    INTO _res;
  RETURN _res;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_history(text, text[], text, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_history(text, text[], text, bigint, integer) TO authenticated;

-- ── POST ──────────────────────────────────────────────────────────────────────────────────────────────────────
DO $post$
DECLARE _f text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.admin_mp_copies(text)', 'public.admin_mp_copies_decide(uuid[],text,text)',
    'public.admin_mp_reports_list(text,text,text,integer,integer)', 'public.admin_mp_history(text,text[],text,bigint,integer)'] LOOP
    IF has_function_privilege('anon', _f, 'EXECUTE') OR NOT has_function_privilege('authenticated', _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8310-POST-001: wrong rights on %', _f;
    END IF;
  END LOOP;
  FOREACH _f IN ARRAY ARRAY['public.tg_mp_scans_story_url()', 'public.mp_uuid(text)'] LOOP
    IF has_function_privilege('anon', _f, 'EXECUTE') OR has_function_privilege('authenticated', _f, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8310-POST-002: % is open to members', _f;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.mp_scans', 'SELECT') OR has_table_privilege('anon', 'public.mp_scans', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8310-POST-003: mp_scans is readable by members';
  END IF;
  RAISE NOTICE 'MP-8310: copies, reports and history applied';
END
$post$;

COMMIT;
