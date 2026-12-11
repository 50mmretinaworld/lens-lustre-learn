-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261211_7950 · PEOPLE YOU MAY KNOW — real picking + remembered "Not interested" (Owner 11 Dec 2026: "Fix both").
-- Lanes: staging, production.
--
-- Before: dashboard-init took ANY 50 profiles (no ORDER BY → the same 50 every time), "shuffled per day" on the FIRST
-- CHARACTER of the id only (16 values → nearly the same order daily) and kept 5. The ✕ was forgotten on reload.
--
-- This adds:
--   1. suggestion_dismissals          — the ✕ "Not interested", one row per (member, person). Member reads own rows;
--                                       writes only through dismiss_suggestion().
--   2. dismiss_suggestion(_person)    — the signed-in member hides one person from their suggestions for good.
--   3. get_people_suggestions(_viewer, _limit) — ALL active members are candidates, minus: self, anyone with a
--                                       friendship row with the viewer (any status), people the viewer follows,
--                                       admins and judges, dismissed people, blocks (either way), banned/suspended,
--                                       and profiles without a handle or name. Ranked by:
--                                         mutual friends (×3, up to 5) · shared photography interests (×1.5, up to 3)
--                                         · same city (2) else same country (0.5) · active in 7 days (2) / 30 days (1)
--                                         · has a public photo (2) · has a profile photo (1) · Premium Member (1)
--                                         · a per-member, per-day mix (0–4) so the list changes every day and
--                                           differs between members.
--                                       Service role only (dashboard-init passes the verified viewer id), the
--                                       same pattern as get_todays_birthdays(_viewer).
--
-- ⚠ SECURITY DEFINER on purpose (reads friendships/follows/blocks across members). It returns only what the old
--   dashboard-init list returned (id, name, avatar, handle, mutual count) and is not executable by anon/authenticated.
--
-- Rollback: supabase/rollback/20261211_7950_people_suggestions_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261211_7950_people_suggestions.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

-- 1 · the remembered ✕ ──────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.suggestion_dismissals (
  user_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  dismissed_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dismissed_id),
  CONSTRAINT suggestion_dismissals_not_self CHECK (user_id <> dismissed_id)
);
COMMENT ON TABLE public.suggestion_dismissals IS
  'People You May Know (20261211_7950): the member tapped ✕ "Not interested" on this person. Written only by dismiss_suggestion().';
-- P28: suggestion_dismissals · per-member list (small) · leading index for the dismissed_id foreign key (profile delete cascade).
CREATE INDEX suggestion_dismissals_dismissed_id_idx ON public.suggestion_dismissals (dismissed_id);

ALTER TABLE public.suggestion_dismissals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their own suggestion dismissals" ON public.suggestion_dismissals
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE ALL ON public.suggestion_dismissals FROM anon, authenticated;
GRANT SELECT ON public.suggestion_dismissals TO authenticated;

-- 2 · the member taps ✕ ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.dismiss_suggestion(_person uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'Sign in to hide a suggestion.' USING ERRCODE = '42501';
  END IF;
  IF _person IS NULL OR _person = _uid THEN
    RETURN;
  END IF;
  INSERT INTO public.suggestion_dismissals (user_id, dismissed_id)
  SELECT _uid, _person
   WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _person)
  ON CONFLICT (user_id, dismissed_id) DO NOTHING;
END
$fn$;
REVOKE ALL ON FUNCTION public.dismiss_suggestion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_suggestion(uuid) TO authenticated;

-- 3 · the list ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.get_people_suggestions(_viewer uuid, _limit integer DEFAULT 12)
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

COMMIT;
