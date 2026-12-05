-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · C4 "moments worth a message" facts (staging and production). READ ONLY, ROLLBACK.
-- Owner push plan v2 (5 Dec 2026), C4: a friend's birthday, competition win or featured photo
-- → a push to their friends "Send congratulations", at most 1 a day. Before building, count:
--   A  the honour rows each source writes, last 30 / 180 days
--   B  competition_winner: reference_id = a competition? placements used; competitions running
--   C  birthday rows (written to friends): UTC hour they are written; birth dates known
--   D  how many friends an honoured member has (who a moment would reach)
--   E  members a moment could reach at all (>=1 friend AND a push device)
--   F  the registry rows of these types (push on today?)
-- Counts only, never who. Changes nothing. FAILS only if a needed table is missing.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;

DO $p$
DECLARE r record; line text := '';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.user_notifications') IS NULL OR to_regclass('public.friendships') IS NULL
     OR to_regclass('public.push_tokens') IS NULL OR to_regclass('public.notification_types') IS NULL
     OR to_regclass('public.competitions') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: a needed table is missing';
  END IF;

  -- A ─ honour rows per type
  FOR r IN
    SELECT n.type,
           count(*) FILTER (WHERE n.created_at >= now() - interval '30 days')  AS d30,
           count(*) FILTER (WHERE n.created_at >= now() - interval '180 days') AS d180,
           count(DISTINCT n.user_id) FILTER (WHERE n.created_at >= now() - interval '180 days') AS members180,
           max(n.created_at) AS last_at
      FROM public.user_notifications n
     WHERE n.type IN ('competition_winner', 'potd_featured', 'featured_artist', 'birthday', 'badge_awarded')
     GROUP BY n.type ORDER BY n.type
  LOOP
    line := line || format(E'\n  %-20s 30d %5s  180d %6s  members(180d) %5s  last %s',
                           r.type, r.d30, r.d180, r.members180, to_char(r.last_at, 'YYYY-MM-DD HH24:MI'));
  END LOOP;
  RAISE NOTICE 'A HONOUR ROWS (lane %):%', current_setting('p32.lane'), coalesce(nullif(line, ''), ' none');

  -- B ─ competition_winner shape
  line := '';
  FOR r IN
    SELECT (n.reference_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.competitions c WHERE c.id = n.reference_id)) AS ref_is_comp,
           (n.actor_id IS NOT NULL) AS has_actor,
           substring(n.message FROM 'received: ([a-z_0-9]+)') AS placement,
           count(*) AS n
      FROM public.user_notifications n
     WHERE n.type = 'competition_winner' AND n.created_at >= now() - interval '365 days'
     GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 12
  LOOP
    line := line || format(E'\n  ref=competition %-5s actor %-5s placement %-20s rows %s',
                           r.ref_is_comp, r.has_actor, coalesce(r.placement, '<other text>'), r.n);
  END LOOP;
  RAISE NOTICE 'B COMPETITION_WINNER rows, 365 days:%', coalesce(nullif(line, ''), ' none');
  line := '';
  FOR r IN SELECT c.status, count(*) AS n, to_char(max(c.ends_at), 'YYYY-MM-DD') AS last_end
             FROM public.competitions c GROUP BY c.status ORDER BY c.status
  LOOP
    line := line || format(E'\n  %-12s %4s  latest end %s', r.status, r.n, r.last_end);
  END LOOP;
  RAISE NOTICE 'B COMPETITIONS by status:%', coalesce(nullif(line, ''), ' none');

  -- C ─ birthday rows: UTC hour written
  line := '';
  FOR r IN
    SELECT extract(hour FROM n.created_at AT TIME ZONE 'UTC')::int AS h, count(*) AS n,
           count(DISTINCT (n.created_at AT TIME ZONE 'UTC')::date) AS days
      FROM public.user_notifications n
     WHERE n.type = 'birthday' AND n.created_at >= now() - interval '60 days'
     GROUP BY 1 ORDER BY 1
  LOOP
    line := line || format(E'\n  %s:00 UTC rows %5s on %3s days', lpad(r.h::text, 2, '0'), r.n, r.days);
  END LOOP;
  RAISE NOTICE 'C BIRTHDAY rows (to friends) by UTC hour, 60 days:%', coalesce(nullif(line, ''), ' none');
  RAISE NOTICE 'C members with a birth date: %, of them day/month hidden (only_me): %',
    (SELECT count(*) FROM public.profiles WHERE date_of_birth IS NOT NULL),
    (SELECT count(*) FROM public.profiles WHERE date_of_birth IS NOT NULL AND privacy_settings->>'dob_day_month' = 'only_me');

  -- D ─ friends per honoured member (180 days, winners + featured)
  SELECT count(*) AS members, round(avg(x.c), 1) AS avg_f, max(x.c) AS max_f INTO r
    FROM (SELECT (SELECT count(*) FROM public.friendships f
                   WHERE f.status = 'accepted' AND h.user_id IN (f.requester_id, f.addressee_id)) AS c
            FROM (SELECT DISTINCT user_id FROM public.user_notifications
                   WHERE type IN ('competition_winner', 'potd_featured', 'featured_artist')
                     AND created_at >= now() - interval '180 days') h) x;
  RAISE NOTICE 'D honoured members (180 d): %, their friends: avg %, max %', r.members, r.avg_f, r.max_f;

  -- E ─ reach
  RAISE NOTICE 'E members with >=1 friend: %, of them with a push device: %',
    (SELECT count(*) FROM public.profiles p
      WHERE EXISTS (SELECT 1 FROM public.friendships f WHERE f.status = 'accepted' AND p.id IN (f.requester_id, f.addressee_id))),
    (SELECT count(*) FROM public.profiles p
      WHERE EXISTS (SELECT 1 FROM public.friendships f WHERE f.status = 'accepted' AND p.id IN (f.requester_id, f.addressee_id))
        AND EXISTS (SELECT 1 FROM public.push_tokens t WHERE t.user_id = p.id));

  -- F ─ registry
  line := '';
  FOR r IN SELECT type, channels::text AS ch, default_on FROM public.notification_types
            WHERE type IN ('competition_winner', 'potd_featured', 'featured_artist', 'birthday', 'friend_accepted') ORDER BY type
  LOOP
    line := line || format(E'\n  %-20s channels %-22s default_on %s', r.type, r.ch, r.default_on);
  END LOOP;
  RAISE NOTICE 'F REGISTRY:%', coalesce(nullif(line, ''), ' none');
  RAISE NOTICE 'PROBE PASS: moments facts read (nothing changed)';
END
$p$;

ROLLBACK;
