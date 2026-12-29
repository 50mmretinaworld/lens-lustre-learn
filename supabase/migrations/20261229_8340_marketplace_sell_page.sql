-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8340 · PHOTO MARKETPLACE — "Sell your photos": numbers per photo, messages from the team, category on sale
-- (Owner, 29 Dec 2026, drawing s-sell, items 23 42 43 44 57 81).   Lanes: staging, production.   Needs 8170, 8200, 8230.
--
--   1  VIEWS. Nothing counted how often a photo was seen. mp_photo_view_days keeps ONE row per photo per day with a
--      number (no row per visitor, no visitor kept). mp_photo_seen(photo) adds 1: called by the photo page only (never
--      by a card in a list, so no write per scroll), at most once a day per browser and photo (the page remembers it),
--      and never for the photographer or an admin (checked here). Only photos on sale are counted.
--   2  mp_my_photo_stats(): the photographer's OWN photos: views, hearts, licences sold and the share earned (₹ and $
--      apart, never added), and the views of the last 5 weeks. Real numbers: only this page shows them, the shop never.
--   3  mp_my_team_news(): what our team did, newest first, from what is already kept: another price asked (and the
--      answer), turned down and removed (with the reason, mp_audit), taken out of the shop (mp_audit), and every new
--      seller agreement with whether it was accepted. All of it was stored before; nothing new needs storing.
--   4  mp_photo_category(): the photographer may choose the category also when the photo is on sale or hidden. As
--      drawn (item 81), only the title, text, tags or releases send a photo back to the team; the category does not.
--      Each change is written to mp_audit (Admin → History shows it).
--   mp_photo_update is NOT changed: its text (8080) already keeps a price-only change on sale; that is what the page says.
--
-- Rollback: supabase/rollback/20261229_8340_marketplace_sell_page_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8340_marketplace_sell_page.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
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

DO $pre$
BEGIN
  IF to_regclass('public.mp_price_asks') IS NULL OR to_regclass('public.mp_agreements') IS NULL
     OR to_regprocedure('public.mp_photo_card(uuid, jsonb, jsonb, boolean)') IS NULL THEN
    RAISE EXCEPTION 'MP-8340-PRE-001: 8170, 8200 or 8230 is not applied';
  END IF;
  IF to_regclass('public.mp_photo_view_days') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8340-PRE-002: already applied — roll back first';
  END IF;
  -- mp_photo_category is made again below from its 8170 text: refuse when somebody changed it since
  IF position('MP-PHOTO-051: the category of a photo on sale is changed by our team' IN pg_get_functiondef('public.mp_photo_category(uuid, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'MP-8340-PRE-003: mp_photo_category is not the 8170 text any more — merge by hand';
  END IF;
END
$pre$;

-- ── 1 · views: one number per photo per day ──────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_photo_view_days (
  photo_id uuid    NOT NULL REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  day      date    NOT NULL,
  views    integer NOT NULL DEFAULT 0 CHECK (views >= 0),
  PRIMARY KEY (photo_id, day)
);
COMMENT ON TABLE public.mp_photo_view_days IS
  'Photo Marketplace (20261229_8340): how often the photo page was opened, per photo and day. Never who. Written only by mp_photo_seen().';
ALTER TABLE public.mp_photo_view_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photo_view_days FROM PUBLIC, anon, authenticated;

-- writes: VOLATILE (PostgREST runs STABLE functions read-only)
CREATE FUNCTION public.mp_photo_seen(_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _seller uuid;
BEGIN
  SELECT p.seller_id INTO _seller FROM public.mp_photos p WHERE p.id = _id AND p.status = 'live';
  IF _seller IS NULL THEN RETURN false; END IF;
  IF _uid IS NOT NULL AND (_uid = _seller OR public.has_role(_uid, 'admin'::public.app_role)) THEN RETURN false; END IF;
  INSERT INTO public.mp_photo_view_days AS v (photo_id, day, views)
  VALUES (_id, (now() AT TIME ZONE 'Asia/Kolkata')::date, 1)
  ON CONFLICT (photo_id, day) DO UPDATE SET views = v.views + 1;
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_seen(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_photo_seen(uuid) TO anon, authenticated;

-- ── 2 · the photographer's own numbers ───────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_my_photo_stats()
RETURNS TABLE (photo_id uuid, views bigint, hearts bigint, sold bigint, earned_inr bigint, earned_usd bigint, weeks integer[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT p.id,
           coalesce((SELECT sum(v.views) FROM public.mp_photo_view_days v WHERE v.photo_id = p.id), 0)::bigint,
           (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.seller_id = _uid AND o.status IN ('paid', 'released')),
           coalesce((SELECT sum(o.photographer_minor) FROM public.mp_orders o
                      WHERE o.photo_id = p.id AND o.seller_id = _uid AND o.status IN ('paid', 'released') AND o.currency = 'inr'), 0)::bigint,
           coalesce((SELECT sum(o.photographer_minor) FROM public.mp_orders o
                      WHERE o.photo_id = p.id AND o.seller_id = _uid AND o.status IN ('paid', 'released') AND o.currency = 'usd'), 0)::bigint,
           -- the views of each of the last 5 weeks, oldest first (this week last)
           ARRAY(SELECT coalesce((SELECT sum(v.views) FROM public.mp_photo_view_days v
                                   WHERE v.photo_id = p.id AND v.day > _today - (w * 7) AND v.day <= _today - ((w - 1) * 7)), 0)::integer
                   FROM generate_series(5, 1, -1) w)
      FROM public.mp_photos p
     WHERE p.seller_id = _uid AND p.status <> 'removed'
     LIMIT 1000;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_photo_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photo_stats() TO authenticated;

-- ── 3 · messages from the team ───────────────────────────────────────────────────────────────────────────────────
-- kind: price_asked (state open | yes | no | replaced; ask = {asked: [₹ std, ₹ ext, $ std, $ ext], was: [the same]}),
--       turned_down, removed, hidden (note = the reason), agreement (state accepted | open | old; title = version).
CREATE FUNCTION public.mp_my_team_news()
RETURNS TABLE (at timestamptz, kind text, photo_id uuid, title text, note text, state text, ask_id uuid, ask jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _since timestamptz; _cur text;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT s.applied_at INTO _since FROM public.mp_sellers s WHERE s.user_id = _uid;
  IF _since IS NULL THEN RETURN; END IF;
  SELECT t.agreement_version INTO _cur FROM public.mp_settings t WHERE t.id;
  RETURN QUERY
    SELECT x.at, x.kind, x.photo_id, x.title, x.note, x.state, x.ask_id, x.ask FROM (
      -- another price asked, and what the photographer answered
      SELECT a.asked_at AS at, 'price_asked'::text AS kind, p.id AS photo_id, p.title, a.note, a.status AS state, a.id AS ask_id,
             jsonb_build_object('asked', jsonb_build_array(a.price_std, a.price_ext, a.price_std_usd, a.price_ext_usd),
                                'was', coalesce(
                                  (SELECT d.detail -> 'old' FROM public.mp_audit d
                                    WHERE d.target_user = _uid AND d.action IN ('price_ask_yes', 'price_ask_no')
                                      AND d.detail ->> 'photo' = p.id::text AND d.at >= a.asked_at
                                    ORDER BY d.at LIMIT 1),
                                  jsonb_build_array(p.price_std, p.price_ext, p.price_std_usd, p.price_ext_usd))) AS ask
        FROM public.mp_price_asks a JOIN public.mp_photos p ON p.id = a.photo_id
       WHERE p.seller_id = _uid
      UNION ALL
      -- turned down, removed or taken out of the shop by our team (the photographer's own actions are not news)
      SELECT d.at, CASE d.action WHEN 'photo_reject' THEN 'turned_down' WHEN 'photo_remove' THEN 'removed' ELSE 'hidden' END,
             p.id, coalesce(p.title, d.detail ->> 'title'), d.detail ->> 'note', NULL, NULL, NULL
        FROM public.mp_audit d LEFT JOIN public.mp_photos p ON p.id::text = d.detail ->> 'photo'
       WHERE d.target_user = _uid AND d.actor IS DISTINCT FROM _uid
         AND (d.action IN ('photo_reject', 'photo_remove')
              OR (d.action = 'photo_admin_edit' AND d.detail #>> '{new,hidden}' = 'true'))
      UNION ALL
      -- every seller agreement an admin saved after the photographer applied (the first texts, put in by 8200, have no author)
      SELECT g.created_at, 'agreement', NULL, g.version, NULL,
             CASE WHEN EXISTS (SELECT 1 FROM public.mp_audit d WHERE d.target_user = _uid AND d.action = 'seller_accept'
                                  AND d.detail ->> 'agreement_version' = g.version)
                       OR EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _uid AND s.agreement_version = g.version)
                  THEN 'accepted' WHEN g.version = _cur THEN 'open' ELSE 'old' END,
             NULL, NULL
        FROM public.mp_agreements g
       WHERE g.created_at > _since AND g.created_by IS NOT NULL
    ) x
    ORDER BY x.at DESC
    LIMIT 50;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_team_news() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_team_news() TO authenticated;

-- ── 4 · the category, also of a photo on sale (no new review) ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_photo_category(_id uuid, _category text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _was text;
BEGIN
  IF NOT public.mp_category_ok(_category) THEN
    RAISE EXCEPTION 'MP-PHOTO-050: choose a category from the list' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT p.category INTO _was FROM public.mp_photos p
   WHERE p.id = _id AND p.seller_id = _uid
     AND p.status IN ('uploading', 'queued', 'processing', 'review', 'rejected', 'live', 'hidden')   -- 8340: also on sale
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-051: this photo cannot be changed now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _was IS NOT DISTINCT FROM _category THEN RETURN; END IF;
  UPDATE public.mp_photos SET category = _category, updated_at = now() WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_category', _uid, jsonb_build_object('photo', _id, 'from', _was, 'to', _category));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_category(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_category(uuid, text) TO authenticated;

DO $post$
BEGIN
  IF NOT has_function_privilege('anon', 'public.mp_photo_seen(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_my_photo_stats()', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_my_team_news()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_photo_category(uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_my_photo_stats()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.mp_my_team_news()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.mp_photo_view_days', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_photo_view_days', 'INSERT') THEN
    RAISE EXCEPTION 'MP-8340-POST-001: somebody can call or read what they should not';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_photo_seen(uuid)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'MP-8340-POST-002: mp_photo_seen must be VOLATILE';
  END IF;
END
$post$;

COMMIT;
