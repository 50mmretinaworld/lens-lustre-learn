-- ═══════════════════════════════════════════════════════════════════════════
-- PROBE · 20261205_7800 push friends only. One transaction, ROLLBACK: nothing is kept, no push leaves.
-- FAILS before apply. PASS = "X shared a post": a friend gets a push job, a non-friend follower
-- does not (the in-app row stays); a push about yourself (post_comment) from a non-friend still
-- pushes; master switch OFF = the non-friend gets the push again (today's behaviour).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

DO $p$
DECLARE
  _fail text[] := '{}';
  _a uuid; _friend uuid; _stranger uuid; _nid uuid;
  _has_job boolean;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.system_flags WHERE key = 'push_friends_only') THEN
    RAISE EXCEPTION 'PROBE FAIL: switch push_friends_only missing (7800 not applied)';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.push_on_notification()'::regprocedure) NOT LIKE '%push_friends_only%' THEN
    RAISE EXCEPTION 'PROBE FAIL: push_on_notification has no friends-only rule';
  END IF;
  IF NOT (SELECT push_friends_only FROM public.notification_types WHERE type = 'new_post_from_following') THEN
    _fail := array_append(_fail, 'new_post_from_following not marked friends-only');
  END IF;
  IF EXISTS (SELECT 1 FROM public.notification_types WHERE push_friends_only AND type <> 'new_post_from_following') THEN
    _fail := array_append(_fail, 'another type is marked friends-only');
  END IF;

  -- three ordinary members: poster, friend, stranger
  SELECT p.id INTO _a FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT p.is_suspended AND NOT coalesce(p.is_banned, false) ORDER BY p.created_at LIMIT 1;
  SELECT p.id INTO _friend FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT p.is_suspended AND NOT coalesce(p.is_banned, false) AND p.id <> _a ORDER BY p.created_at LIMIT 1;
  SELECT p.id INTO _stranger FROM public.profiles p JOIN auth.users u ON u.id = p.id
   WHERE NOT p.is_suspended AND NOT coalesce(p.is_banned, false) AND p.id NOT IN (_a, _friend) ORDER BY p.created_at LIMIT 1;
  IF _stranger IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: need three members to test with'; END IF;

  -- inside this transaction only: engine on, plain preferences, exact friendships
  UPDATE public.system_flags SET value = true WHERE key IN ('job_engine', 'job_engine_push', 'push_friends_only');
  DELETE FROM public.notification_preferences WHERE user_id IN (_friend, _stranger);
  DELETE FROM public.notification_quiet_hours WHERE user_id IN (_friend, _stranger);
  DELETE FROM public.friendships WHERE (requester_id = _a AND addressee_id IN (_friend, _stranger))
                                    OR (addressee_id = _a AND requester_id IN (_friend, _stranger))
                                    OR (requester_id = _friend AND addressee_id = _stranger)
                                    OR (requester_id = _stranger AND addressee_id = _friend);
  INSERT INTO public.friendships (requester_id, addressee_id, status) VALUES (_a, _friend, 'accepted');

  -- F1 friend gets the push
  INSERT INTO public.user_notifications (user_id, type, title, message, actor_id, email_sent)
  VALUES (_friend, 'new_post_from_following', 'PROBE 7800', 'shared a post', _a, true) RETURNING id INTO _nid;
  SELECT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'notification:' || _nid) INTO _has_job;
  IF NOT _has_job THEN _fail := array_append(_fail, 'F1 friend got no push'); END IF;

  -- F2 non-friend follower: no push, in-app row kept
  INSERT INTO public.user_notifications (user_id, type, title, message, actor_id, email_sent)
  VALUES (_stranger, 'new_post_from_following', 'PROBE 7800', 'shared a post', _a, true) RETURNING id INTO _nid;
  SELECT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'notification:' || _nid) INTO _has_job;
  IF _has_job THEN _fail := array_append(_fail, 'F2 non-friend still got a push'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_notifications WHERE id = _nid) THEN
    _fail := array_append(_fail, 'F2 in-app row lost');
  END IF;

  -- F3 about yourself (a comment on your post) from a non-friend: still pushes
  INSERT INTO public.user_notifications (user_id, type, title, message, actor_id, email_sent)
  VALUES (_stranger, 'post_comment', 'PROBE 7800', 'commented', _a, true) RETURNING id INTO _nid;
  SELECT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'notification:' || _nid) INTO _has_job;
  IF NOT _has_job THEN _fail := array_append(_fail, 'F3 comment push from a non-friend was dropped'); END IF;

  -- F4 master switch OFF: a non-friend gets it again (today's behaviour). Another poster
  -- (_friend, not a friend of _stranger) so the 60 s same-actor dedup cannot hide the row.
  UPDATE public.system_flags SET value = false WHERE key = 'push_friends_only';
  _nid := NULL;
  INSERT INTO public.user_notifications (user_id, type, title, message, actor_id, email_sent)
  VALUES (_stranger, 'new_post_from_following', 'PROBE 7800', 'shared a post', _friend, true) RETURNING id INTO _nid;
  IF _nid IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: F4 test row was not written'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.send' AND idempotency_key = 'notification:' || _nid) INTO _has_job;
  IF NOT _has_job THEN _fail := array_append(_fail, 'F4 switch OFF did not restore the push'); END IF;

  IF array_length(_fail, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL (% problem(s)): %', array_length(_fail, 1), array_to_string(_fail, ' | ');
  END IF;
  RAISE NOTICE 'PROBE PASS: 7800 push friends only — friend pushed, non-friend not (bell kept), own-post push kept, switch works';
END
$p$;

ROLLBACK;
