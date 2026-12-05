-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · push audience + chat use (staging and production). READ ONLY, ROLLBACK.
-- Owner 5 Dec 2026: "a push about someone's photo goes to friends only" and
-- "people are not opening chat". Before building either, count on live:
--   A  pushes per type, last 7 days (sent / opened / distinct members)
--   B  new_post_from_following in-app rows + pushes, last 7 days, split by:
--      recipient is a friend of the poster, has a preferences row,
--      push_new_posts value, notification-centre group live for them
--   C  the registry row for new_post_from_following
--   D  chat: switch mode, welcome message, conversations, messages, message pushes
--   E  members, push permission by platform, friendships
-- Counts only, never who. Changes nothing. FAILS only if a needed table is missing.
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN READ ONLY;

DO $p$
DECLARE r record; line text := ''; _since timestamptz := now() - interval '7 days';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regclass('public.notification_deliveries') IS NULL OR to_regclass('public.user_notifications') IS NULL
     OR to_regclass('public.friendships') IS NULL OR to_regclass('public.messages') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: a needed table is missing';
  END IF;

  -- A ─ pushes per type, 7 days
  FOR r IN
    SELECT d.type, count(*) AS n,
           count(*) FILTER (WHERE d.status = 'sent') AS sent,
           count(*) FILTER (WHERE d.status = 'no_device') AS no_dev,
           count(*) FILTER (WHERE d.opened_at IS NOT NULL) AS opened,
           count(DISTINCT d.user_id) AS members
      FROM public.notification_deliveries d
     WHERE d.channel = 'push' AND d.created_at >= _since
     GROUP BY d.type ORDER BY count(*) DESC
  LOOP
    line := line || format(E'\n  %-28s rows %6s  sent %6s  no_device %5s  opened %5s  members %5s',
                           r.type, r.n, r.sent, r.no_dev, r.opened, r.members);
  END LOOP;
  RAISE NOTICE 'A PUSH PER TYPE, 7 days (lane %):%', current_setting('p32.lane'), line;

  -- B ─ who gets "X shared a post"
  line := '';
  FOR r IN
    WITH n AS (
      SELECT un.id, un.user_id, un.actor_id
        FROM public.user_notifications un
       WHERE un.type = 'new_post_from_following' AND un.created_at >= _since
    ), x AS (
      SELECT n.id,
             EXISTS (SELECT 1 FROM public.friendships f
                      WHERE f.status = 'accepted'
                        AND ((f.requester_id = n.user_id AND f.addressee_id = n.actor_id)
                          OR (f.addressee_id = n.user_id AND f.requester_id = n.actor_id))) AS friend,
             (np.user_id IS NOT NULL) AS has_prefs,
             np.push_new_posts AS pnp,
             EXISTS (SELECT 1 FROM public.notification_deliveries d
                      WHERE d.notification_id = n.id AND d.channel = 'push') AS pushed
        FROM n LEFT JOIN public.notification_preferences np ON np.user_id = n.user_id
    )
    SELECT friend, has_prefs, pnp, count(*) AS rows, count(*) FILTER (WHERE pushed) AS pushed
      FROM x GROUP BY 1, 2, 3 ORDER BY 1, 2, 3
  LOOP
    line := line || format(E'\n  friend=%-5s prefs_row=%-5s push_new_posts=%-5s  bell rows %6s  pushed %6s',
                           r.friend, r.has_prefs, coalesce(r.pnp::text, '-'), r.rows, r.pushed);
  END LOOP;
  BEGIN
    SELECT count(*) AS members,
           count(*) FILTER (WHERE public.notification_centre_live(nt.group_key, p.id)) AS centre_live
      INTO r
      FROM public.profiles p
      CROSS JOIN (SELECT group_key FROM public.notification_types WHERE type = 'new_post_from_following') nt;
    line := line || format(E'\n  members %s, notification-centre group live for %s of them', r.members, r.centre_live);
  EXCEPTION WHEN OTHERS THEN
    line := line || format(E'\n  centre-live count failed: %s', SQLSTATE);
  END;
  RAISE NOTICE 'B "SHARED A POST", 7 days:%', line;

  -- C ─ registry row
  line := '';
  FOR r IN
    SELECT type, group_key, channels::text AS ch, default_on, pref_push, enabled
      FROM public.notification_types
     WHERE type IN ('new_post_from_following', 'post_tag', 'new_follower', 'new_message')
  LOOP
    line := line || format(E'\n  %-26s group %-16s channels %-18s default_on %s pref_push %s enabled %s',
                           r.type, r.group_key, r.ch, r.default_on, coalesce(r.pref_push, '-'), r.enabled);
  END LOOP;
  RAISE NOTICE 'C REGISTRY:%', line;

  -- D ─ chat
  line := '';
  SELECT c.mode, c.groups_enabled,
         (SELECT count(*) FROM public.message_control_members) AS listed
    INTO r FROM public.message_control c;
  line := line || format(E'\n  chat switch mode %s, members on its list %s', coalesce(r.mode, '(no row)'), coalesce(r.listed, 0));
  IF to_regclass('public.message_welcome') IS NOT NULL THEN
    SELECT w.enabled, w.push, (w.body <> '') AS has_body INTO r FROM public.message_welcome w;
    line := line || format(E'\n  welcome message enabled %s, push %s, has text %s', r.enabled, r.push, r.has_body);
  END IF;
  SELECT (SELECT count(*) FROM public.conversations) AS convs,
         (SELECT count(DISTINCT user_id) FROM public.conversation_members) AS members_with_box,
         (SELECT count(*) FROM public.messages WHERE status = 'sent' AND created_at >= _since) AS msgs7,
         (SELECT count(*) FROM public.messages WHERE status = 'sent' AND created_at >= now() - interval '30 days') AS msgs30,
         (SELECT count(DISTINCT sender_id) FROM public.messages WHERE status = 'sent' AND created_at >= now() - interval '30 days') AS senders30,
         (SELECT count(DISTINCT cm.conversation_id) FROM public.conversation_members cm
           WHERE EXISTS (SELECT 1 FROM public.messages m WHERE m.conversation_id = cm.conversation_id
                           AND m.status = 'sent' AND m.sender_id <> cm.user_id
                           AND m.created_at > coalesce(cm.last_read_at, '-infinity'))) AS convs_unread
    INTO r;
  line := line || format(E'\n  conversations %s, members with a chat box %s, messages 7d %s, 30d %s, senders 30d %s, chats with unread %s',
                         r.convs, r.members_with_box, r.msgs7, r.msgs30, r.senders30, r.convs_unread);
  RAISE NOTICE 'D CHAT:%', line;

  -- E ─ members, permission, friends
  line := '';
  SELECT (SELECT count(*) FROM public.profiles) AS members,
         (SELECT count(DISTINCT user_id) FROM public.push_tokens) AS with_token,
         (SELECT count(*) FROM public.friendships WHERE status = 'accepted') AS friendships,
         (SELECT count(*) FROM (SELECT requester_id u FROM public.friendships WHERE status = 'accepted'
                                UNION SELECT addressee_id FROM public.friendships WHERE status = 'accepted') s) AS with_friend
    INTO r;
  line := line || format(E'\n  members %s, with a push device %s, accepted friendships %s, members with >=1 friend %s',
                         r.members, r.with_token, r.friendships, r.with_friend);
  IF to_regclass('public.push_permission_state') IS NOT NULL THEN
    FOR r IN SELECT platform, permission, count(*) AS n FROM public.push_permission_state GROUP BY 1, 2 ORDER BY 1, 2 LOOP
      line := line || format(E'\n  permission %-8s %-8s %s', r.platform, r.permission, r.n);
    END LOOP;
  END IF;
  RAISE NOTICE 'E MEMBERS:%', line;
END
$p$;

ROLLBACK;
