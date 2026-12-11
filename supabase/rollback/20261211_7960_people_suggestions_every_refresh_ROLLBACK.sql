-- ROLLBACK · 20261211_7960 people suggestions on every refresh.
-- Puts the two-argument get_people_suggestions back to its exact 7950 body (daily mix, nothing skipped) and drops the
-- four-argument form. dashboard-init falls back to the two-argument call when the four-argument one is missing, so
-- this is safe to run while the new function code is deployed: the list just goes back to changing once a day.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

-- copied verbatim from supabase/migrations/20261211_7950_people_suggestions.sql (section 3)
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
  WITH v AS (
    SELECT pr.id,
           coalesce(pr.photography_interests, '{}'::text[]) AS interests,
           nullif(lower(btrim(pr.city)), '')    AS city,
           nullif(lower(btrim(pr.country)), '') AS country
      FROM public.profiles pr
     WHERE pr.id = _viewer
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
           -- the daily mix: 0–4, different per viewer and per day
           + 4.0 * (('x' || substr(md5(_viewer::text || p.id::text || current_date::text), 1, 7))::bit(28)::integer
                    / 268435455.0) AS score
      FROM public.profiles p
     CROSS JOIN v
      LEFT JOIN mutual m ON m.cid = p.id
     WHERE NOT EXISTS (SELECT 1 FROM excluded x WHERE x.xid = p.id)
       AND NOT coalesce(p.is_banned, false)
       AND NOT coalesce(p.is_suspended, false)
       AND nullif(btrim(p.custom_url), '') IS NOT NULL
       AND nullif(btrim(p.full_name), '') IS NOT NULL
  )
  SELECT s.id, s.full_name, s.avatar_url, s.custom_url, s.mutual_count
    FROM scored s
   ORDER BY s.score DESC, s.id
   LIMIT least(greatest(coalesce(_limit, 12), 1), 30);
$fn$;
REVOKE ALL ON FUNCTION public.get_people_suggestions(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_people_suggestions(uuid, integer) TO service_role;

DROP FUNCTION IF EXISTS public.get_people_suggestions(uuid, integer, text, uuid[]);

COMMIT;
