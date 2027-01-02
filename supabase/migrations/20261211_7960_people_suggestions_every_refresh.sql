-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261211_7960 · PEOPLE YOU MAY KNOW — new names on EVERY refresh (Owner 11 Dec 2026:
--   "on each refresh new names will come that not in … web both").
-- Lanes: staging, production. Needs 7950 (get_people_suggestions(uuid, integer)).
--
-- Before: the 0–4 mix in 7950 was md5(viewer ‖ person ‖ current_date) — the same order all day — and nothing knew
-- which names the member had just been shown, so a refresh brought back the same people.
--
-- This adds ONE new form of the same function:
--   get_people_suggestions(_viewer uuid, _limit integer, _seed text, _skip uuid[])
--     · _seed  — any text the app sends once per refresh; the 0–4 mix becomes md5(viewer ‖ person ‖ seed), so every
--                refresh deals a new order. Empty/NULL seed = today's date (the 7950 behaviour).
--     · _skip  — the people shown on the member's last few refreshes (the app keeps them, at most ~36). They go to
--                the END of the ranking, not out of it: while enough others are left the member sees new names, and a
--                small lane still never shows an empty list. Only the first 60 ids are read.
--   Ranking, exclusions, columns and the 30-row cap are exactly 7950's. The best matches come back as soon as they
--   drop out of the member's skip window (a few refreshes later).
--
-- The two-argument form keeps its name, columns and grants and now answers through the new one with today's date
-- and an empty skip list — so the dashboard-init build that is live today gives exactly what it gave before, and
-- there is one copy of the scoring, not two. The new form has NO defaults on purpose, so a two-argument call can
-- only ever mean the two-argument form (no overload ambiguity).
--
-- ⚠ SECURITY DEFINER on purpose (reads friendships/follows/blocks across members), service role only — as 7950.
--
-- Rollback: supabase/rollback/20261211_7960_people_suggestions_every_refresh_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261211_7960_people_suggestions_every_refresh.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
  IF to_regprocedure('public.get_people_suggestions(uuid, integer)') IS NULL THEN
    RAISE EXCEPTION 'APPLY REFUSED — 20261211_7950 is not applied on this lane (get_people_suggestions(uuid, integer) missing).'
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

-- 1 · the list, per refresh ─────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.get_people_suggestions(_viewer uuid, _limit integer, _seed text, _skip uuid[])
RETURNS TABLE (
  id           uuid,
  full_name    text,
  avatar_url   text,
  custom_url   text,
  mutual_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  WITH v AS (
    SELECT pr.id,
           coalesce(pr.photography_interests, '{}'::text[]) AS interests,
           nullif(lower(btrim(pr.city)), '')    AS city,
           nullif(lower(btrim(pr.country)), '') AS country
      FROM public.profiles pr
     WHERE pr.id = _viewer
  ),
  mix AS (
    SELECT coalesce(nullif(btrim(left(_seed, 64)), ''), current_date::text) AS seed,
           coalesce((coalesce(_skip, '{}'::uuid[]))[1:60], '{}'::uuid[])  AS skip
  ),
  my_friends AS (
    SELECT CASE WHEN f.requester_id = _viewer THEN f.addressee_id ELSE f.requester_id END AS fid
      FROM public.friendships f
     WHERE (f.requester_id = _viewer OR f.addressee_id = _viewer)
       AND f.status = 'accepted'
  ),
  excluded AS (
    SELECT _viewer AS xid
    UNION
    SELECT CASE WHEN f.requester_id = _viewer THEN f.addressee_id ELSE f.requester_id END
      FROM public.friendships f
     WHERE f.requester_id = _viewer OR f.addressee_id = _viewer
    UNION
    SELECT fo.following_id FROM public.follows fo WHERE fo.follower_id = _viewer
    UNION
    SELECT r.user_id FROM public.user_roles r WHERE r.role::text IN ('admin', 'judge')
    UNION
    SELECT d.dismissed_id FROM public.suggestion_dismissals d WHERE d.user_id = _viewer
    UNION
    SELECT b.blocked_id FROM public.user_blocks b WHERE b.blocker_id = _viewer
    UNION
    SELECT b.blocker_id FROM public.user_blocks b WHERE b.blocked_id = _viewer
  ),
  mutual AS (
    SELECT CASE WHEN f.requester_id = mf.fid THEN f.addressee_id ELSE f.requester_id END AS cid,
           count(*)::integer AS n
      FROM my_friends mf
      JOIN public.friendships f
        ON (f.requester_id = mf.fid OR f.addressee_id = mf.fid)
       AND f.status = 'accepted'
     GROUP BY 1
  ),
  scored AS (
    SELECT p.id,
           p.full_name,
           p.avatar_url,
           p.custom_url,
           coalesce(m.n, 0) AS mutual_count,
           (p.id = ANY (mx.skip)) AS just_seen,
             least(coalesce(m.n, 0), 5) * 3.0
           + least((SELECT count(*) FROM unnest(p.photography_interests) i WHERE i = ANY (v.interests)), 3) * 1.5
           + CASE
               WHEN v.city IS NOT NULL AND lower(btrim(p.city)) = v.city THEN 2.0
               WHEN v.country IS NOT NULL AND lower(btrim(p.country)) = v.country THEN 0.5
               ELSE 0
             END
           + CASE
               WHEN p.last_active_at > now() - interval '7 days'  THEN 2.0
               WHEN p.last_active_at > now() - interval '30 days' THEN 1.0
               ELSE 0
             END
           + CASE WHEN EXISTS (
               SELECT 1 FROM public.posts po
                WHERE po.user_id = p.id
                  AND po.privacy = 'public'
                  AND po.post_kind = 'member'
                  AND coalesce(nullif(po.image_url, ''), po.image_urls[1]) IS NOT NULL
             ) THEN 2.0 ELSE 0 END
           + CASE WHEN nullif(btrim(p.avatar_url), '') IS NOT NULL THEN 1.0 ELSE 0 END
           + CASE WHEN EXISTS (
               SELECT 1 FROM public.user_badges ub WHERE ub.user_id = p.id AND ub.badge_type = 'verified'
             ) THEN 1.0 ELSE 0 END
           -- the mix: 0–4, different per viewer and per refresh (seed)
           + 4.0 * (('x' || substr(md5(_viewer::text || p.id::text || mx.seed), 1, 7))::bit(28)::integer
                    / 268435455.0) AS score
      FROM public.profiles p
     CROSS JOIN v
     CROSS JOIN mix mx
      LEFT JOIN mutual m ON m.cid = p.id
     WHERE NOT EXISTS (SELECT 1 FROM excluded x WHERE x.xid = p.id)
       AND NOT coalesce(p.is_banned, false)
       AND NOT coalesce(p.is_suspended, false)
       AND nullif(btrim(p.custom_url), '') IS NOT NULL
       AND nullif(btrim(p.full_name), '') IS NOT NULL
  )
  SELECT s.id, s.full_name, s.avatar_url, s.custom_url, s.mutual_count
    FROM scored s
   ORDER BY s.just_seen, s.score DESC, s.id
   LIMIT least(greatest(coalesce(_limit, 12), 1), 30);
$fn$;
REVOKE ALL ON FUNCTION public.get_people_suggestions(uuid, integer, text, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_people_suggestions(uuid, integer, text, uuid[]) TO service_role;

-- 2 · the 7950 form answers through the new one (today's date, nothing skipped) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_people_suggestions(_viewer uuid, _limit integer DEFAULT 12)
RETURNS TABLE (
  id           uuid,
  full_name    text,
  avatar_url   text,
  custom_url   text,
  mutual_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT g.id, g.full_name, g.avatar_url, g.custom_url, g.mutual_count
    FROM public.get_people_suggestions(_viewer, _limit, current_date::text, '{}'::uuid[]) g;
$fn$;
REVOKE ALL ON FUNCTION public.get_people_suggestions(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_people_suggestions(uuid, integer) TO service_role;

COMMIT;
