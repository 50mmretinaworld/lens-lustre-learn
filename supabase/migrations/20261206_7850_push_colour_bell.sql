-- ═══════════════════════════════════════════════════════════════════════════
-- 20261206_7850 · ADMIN PUSH: headline / message COLOURS, and every admin push in the BELL.
-- Lanes: staging, production.
--
-- Owner 6 Dec 2026 (question box): "Colour + push into bell". The admin picks a colour for the
-- headline and for the message in Admin → Push; every admin push now ALSO lands in each
-- receiver's bell (web + app), drawn in those colours. Before this, an admin push reached only
-- the phone's notification shade and never the bell.
--
--   push_broadcasts.title_color / body_color   NULL = normal colours; '#rrggbb' otherwise.
--   push_colour_check(jsonb)                   the one rule for a colour ('' / null → NULL).
--   admin_push_broadcast_save                  stores them (spliced, 3 anchors, each exactly once).
--   admin_push_broadcasts                      returns them (7840's list + title_color, body_color).
--   user_notifications.broadcast_id            bell row ↔ broadcast.
--   push_broadcast_claim                       when sending starts, one bell row per eligible
--                                              audience member (type 'admin_push'), email_sent = true
--                                              so the e-mail trigger never mails it (its first line).
--                                              {name} stays in the text; the bell fills in the
--                                              reader's own first name (same rule as the push).
--   push_on_notification                       returns at once for 'admin_push' — the phone push is
--                                              sent by send-broadcast-push; without this line the
--                                              old rules' ELSE true would push it a SECOND time.
--   get_my_unread_notifications_grouped        + title_color, body_color, link (from the broadcast).
--   get_my_notifications_grouped               the same three (the HISTORY list: with notif_centre_ui
--                                              on — live is "on" for everyone, read 6 Dec — the bell
--                                              panel AND /notifications draw from this one).
--                                              Its EXECUTE grants are read before the DROP and given
--                                              back exactly, so who may call it does not change.
-- 'admin_push' is deliberately NOT in notification_types: the centre gate passes it unchanged.
-- Test pushes (admin's own phone) never claim, so they never reach any bell.
--
-- Rollback: supabase/rollback/20261206_7850_push_colour_bell_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261206_7850_push_colour_bell.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted as staging or production. Dispatch apply-migration.yml.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE
  _save  text := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
  _claim text := pg_get_functiondef('public.push_broadcast_claim(bigint)'::regprocedure);
  _push  text := pg_get_functiondef('public.push_on_notification()'::regprocedure);
  _bell  text := pg_get_functiondef('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure);
  _hist  text := pg_get_functiondef('public.get_my_notifications_grouped(integer,timestamp with time zone)'::regprocedure);
  _a     text;
  _bad   text[] := '{}';
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_broadcasts' AND column_name = 'title_color') THEN
    RAISE EXCEPTION '7850-PRE-001: push_broadcasts.title_color already exists — not re-applying';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_broadcasts' AND column_name = 'sticky_hours') THEN
    RAISE EXCEPTION '7850-PRE-002: 7840 (sticky push) is not on this lane';
  END IF;
  IF EXISTS (SELECT 1 FROM public.notification_types WHERE type = 'admin_push') THEN
    RAISE EXCEPTION '7850-PRE-003: admin_push is registered in notification_types — the centre gate would judge it';
  END IF;
  -- the only triggers on the bell table we know and have checked
  SELECT array_agg(t.tgname ORDER BY t.tgname) INTO _bad
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.user_notifications'::regclass AND NOT t.tgisinternal
     AND t.tgname NOT IN ('aaa_notification_centre_gate', 'trg_send_notification_email', 'trg_push_on_notification');
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION '7850-PRE-004: unchecked trigger(s) on user_notifications: % — read them before sending bell rows to thousands', _bad;
  END IF;
  FOREACH _a IN ARRAY ARRAY['sticky_hours, created_by, updated_by)',
                            'public.push_sticky_check(_fields->''sticky_hours''), _me, _me)',
                            'sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840'] LOOP
    IF (length(_save) - length(replace(_save, _a, ''))) / length(_a) <> 1 THEN
      RAISE EXCEPTION '7850-PRE-005: anchor "%" is not exactly once in admin_push_broadcast_save', _a;
    END IF;
  END LOOP;
  _a := '  RETURN true;';
  IF (length(_claim) - length(replace(_claim, _a, ''))) / length(_a) <> 1 THEN
    RAISE EXCEPTION '7850-PRE-006: "RETURN true;" is not exactly once in push_broadcast_claim';
  END IF;
  _a := 'IF _cfg.function_url IS NULL THEN RETURN NEW; END IF;';
  IF (length(_push) - length(replace(_push, _a, ''))) / length(_a) <> 1 THEN
    RAISE EXCEPTION '7850-PRE-007: push config line is not exactly once in push_on_notification';
  END IF;
  FOREACH _a IN ARRAY ARRAY['total_unread integer)',
                            'SELECT n.id, n.type, n.title, n.message, n.reference_id, n.actor_id, n.created_at,',
                            'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id',
                            'AS total_unread',
                            'LEFT JOIN public.posts p ON p.id = l.reference_id'] LOOP
    IF (length(_bell) - length(replace(_bell, _a, ''))) / length(_a) <> 1 THEN
      RAISE EXCEPTION '7850-PRE-008: anchor "%" is not exactly once in get_my_unread_notifications_grouped', _a;
    END IF;
  END LOOP;
  FOREACH _a IN ARRAY ARRAY['latest_at timestamp with time zone)',
                            'n.is_read, n.created_at,',
                            'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id',
                            'l.title, l.message, g.latest_at',
                            'LEFT JOIN public.posts p ON p.id = l.reference_id'] LOOP
    IF (length(_hist) - length(replace(_hist, _a, ''))) / length(_a) <> 1 THEN
      RAISE EXCEPTION '7850-PRE-009: anchor "%" is not exactly once in get_my_notifications_grouped', _a;
    END IF;
  END LOOP;
END
$pre$;

-- 1. the colour columns + the one rule
ALTER TABLE public.push_broadcasts
  ADD COLUMN title_color text CHECK (title_color ~ '^#[0-9a-f]{6}$'),
  ADD COLUMN body_color  text CHECK (body_color  ~ '^#[0-9a-f]{6}$');
COMMENT ON COLUMN public.push_broadcasts.title_color IS '7850: headline colour (#rrggbb, lower case); NULL = normal';
COMMENT ON COLUMN public.push_broadcasts.body_color  IS '7850: message colour (#rrggbb, lower case); NULL = normal';

CREATE FUNCTION public.push_colour_check(_v jsonb)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $fn$
DECLARE _s text;
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v) = 'null' OR _v = '""'::jsonb OR _v = 'false'::jsonb THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(_v) = 'string' THEN
    _s := lower(btrim(_v #>> '{}'));
  END IF;
  IF _s IS NULL OR _s !~ '^#[0-9a-f]{6}$' THEN
    RAISE EXCEPTION 'a colour must look like #22c55e' USING ERRCODE = '22023';
  END IF;
  RETURN _s;
END
$fn$;
REVOKE ALL ON FUNCTION public.push_colour_check(jsonb) FROM PUBLIC, anon, authenticated;

-- 2. save stores them (spliced into the live body, after 7840's sticky_hours)
DO $patch$
DECLARE _def text := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
BEGIN
  _def := replace(_def, 'sticky_hours, created_by, updated_by)',
                        'sticky_hours, title_color, body_color, created_by, updated_by)');
  _def := replace(_def, 'public.push_sticky_check(_fields->''sticky_hours''), _me, _me)',
                        'public.push_sticky_check(_fields->''sticky_hours''), public.push_colour_check(_fields->''title_color''), public.push_colour_check(_fields->''body_color''), _me, _me)');
  _def := replace(_def, 'sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840',
                        'sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840
           title_color = public.push_colour_check(_fields->''title_color''),
           body_color = public.push_colour_check(_fields->''body_color''),  -- 7850');
  EXECUTE _def;
END
$patch$;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;

-- 3. the lists return them (7840's list + title_color, body_color)
DROP FUNCTION public.admin_push_broadcasts(text, integer, integer);
CREATE FUNCTION public.admin_push_broadcasts(_view text, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (
id bigint, kind text, status text, stuck boolean, name text, title text, body text, image_url text, images text[],
link text, countdown_until timestamptz, actions jsonb, audience jsonb, scheduled_at timestamptz, updated_at timestamptz,
started_at timestamptz, created_by_name text, sent_by_name text, audience_members integer, reached_members integer,
devices integer, delivered integer, failed integer, removed integer, opened integer, fail_reasons jsonb,
reminder jsonb, reminder_of bigint, auto_key text, sticky_hours smallint, title_color text, body_color text,
total_count bigint)
SET search_path = '' LANGUAGE plpgsql STABLE SECURITY DEFINER  -- search_path first: scripts/security-audit.mjs reads 700 characters
AS $fn$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _view NOT IN ('history', 'scheduled', 'drafts', 'templates') THEN
    RAISE EXCEPTION 'view must be history, scheduled, drafts or templates' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT b.id, b.kind, b.status,
         (b.status = 'sending' AND b.started_at < now() - interval '15 minutes'),
         b.name, b.title, b.body, b.image_url, b.images, b.link, b.countdown_until, b.actions, b.audience,
         b.scheduled_at, b.updated_at, b.started_at,
         (SELECT p.full_name::text FROM public.profiles p WHERE p.id = b.created_by),
         (SELECT p.full_name::text FROM public.profiles p WHERE p.id = b.sent_by),
         b.audience_members, b.reached_members, b.devices, b.delivered, b.failed, b.removed, b.opened,
         b.fail_reasons, b.reminder, b.reminder_of, b.auto_key, b.sticky_hours, b.title_color, b.body_color,
         count(*) OVER ()
    FROM public.push_broadcasts b
   WHERE CASE _view
           WHEN 'history'   THEN b.kind = 'message' AND b.status IN ('sending', 'sent', 'failed', 'cancelled')
           WHEN 'scheduled' THEN b.kind = 'message' AND b.status = 'scheduled'
           WHEN 'drafts'    THEN b.kind = 'message' AND b.status = 'draft'
           ELSE                  b.kind = 'template'
         END
   ORDER BY CASE WHEN _view = 'scheduled' THEN b.scheduled_at END ASC NULLS LAST,
            coalesce(b.started_at, b.updated_at) DESC, b.id DESC
   LIMIT least(greatest(coalesce(_limit, 50), 1), 200) OFFSET greatest(coalesce(_offset, 0), 0);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_push_broadcasts(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcasts(text, integer, integer) TO authenticated;

-- 4. bell row ↔ broadcast (nullable, no default: catalogue-only change on a big table)
ALTER TABLE public.user_notifications ADD COLUMN broadcast_id bigint;
COMMENT ON COLUMN public.user_notifications.broadcast_id IS
  '7850: the admin push (push_broadcasts.id) this bell row came from; NULL for every other row';

-- 5. the second push must never happen: the phone push is send-broadcast-push's job
DO $patch$
DECLARE _def text := pg_get_functiondef('public.push_on_notification()'::regprocedure);
BEGIN
  EXECUTE replace(_def, 'IF _cfg.function_url IS NULL THEN RETURN NEW; END IF;',
                        'IF _cfg.function_url IS NULL THEN RETURN NEW; END IF;
  -- 7850: an admin push''s bell row. Its phone push is already sent by send-broadcast-push.
  IF NEW.type = ''admin_push'' THEN RETURN NEW; END IF;');
END
$patch$;
REVOKE ALL ON FUNCTION public.push_on_notification() FROM PUBLIC, anon, authenticated;

-- 6. claim writes the bell rows (one statement, same audience rule as the receipts)
DO $patch$
DECLARE _def text := pg_get_functiondef('public.push_broadcast_claim(bigint)'::regprocedure);
BEGIN
  EXECUTE replace(_def, '  RETURN true;',
'  -- 7850 (Owner 6 Dec 2026): the push also lands in every eligible member''s bell, in its colours.
  -- email_sent = true: send_notification_email returns on its first line, nobody is mailed.
  INSERT INTO public.user_notifications (user_id, type, title, message, broadcast_id, email_sent)
  SELECT a.member_id, ''admin_push'', b.title, coalesce(b.body, ''''), _id, true
    FROM public.push_audience_members(_aud) a
    JOIN public.push_broadcasts b ON b.id = _id
   WHERE a.eligible;
  RETURN true;');
END
$patch$;
REVOKE ALL ON FUNCTION public.push_broadcast_claim(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_broadcast_claim(bigint) TO service_role;

-- 7. the bell returns the colours and the link (DROP + CREATE: the column list grows)
DO $patch$
DECLARE
  _def text := pg_get_functiondef('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure);
  _cmt text := obj_description('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure, 'pg_proc');
BEGIN
  _def := replace(_def, 'total_unread integer)', 'total_unread integer, title_color text, body_color text, link text)');
  _def := replace(_def, 'SELECT n.id, n.type, n.title, n.message, n.reference_id, n.actor_id, n.created_at,',
                        'SELECT n.id, n.type, n.title, n.message, n.reference_id, n.actor_id, n.created_at, n.broadcast_id,');
  _def := replace(_def, 'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id',
                        'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id, m.broadcast_id');
  _def := replace(_def, 'AS total_unread', 'AS total_unread,
       pb.title_color, pb.body_color, pb.link  -- 7850');
  _def := replace(_def, 'LEFT JOIN public.posts p ON p.id = l.reference_id',
                        'LEFT JOIN public.posts p ON p.id = l.reference_id
  LEFT JOIN public.push_broadcasts pb ON pb.id = l.broadcast_id');
  DROP FUNCTION public.get_my_unread_notifications_grouped(integer, text[]);
  EXECUTE _def;
  IF _cmt IS NOT NULL THEN
    EXECUTE format('COMMENT ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) IS %L', _cmt);
  END IF;
END
$patch$;
REVOKE ALL ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) TO authenticated;

-- 8. the history list returns them too (DROP + CREATE; grants and comment given back exactly)
DO $patch$
DECLARE
  _sig constant text := 'public.get_my_notifications_grouped(integer, timestamp with time zone)';
  _def  text := pg_get_functiondef('public.get_my_notifications_grouped(integer,timestamp with time zone)'::regprocedure);
  _cmt  text := obj_description('public.get_my_notifications_grouped(integer,timestamp with time zone)'::regprocedure, 'pg_proc');
  _who  text[];
  _g    text;
BEGIN
  SELECT array_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END)
    INTO _who
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    LEFT JOIN pg_roles r ON r.oid = a.grantee
   WHERE p.oid = 'public.get_my_notifications_grouped(integer,timestamp with time zone)'::regprocedure
     AND a.privilege_type = 'EXECUTE';
  _def := replace(_def, 'latest_at timestamp with time zone)',
                        'latest_at timestamp with time zone, title_color text, body_color text, link text)');
  _def := replace(_def, 'n.is_read, n.created_at,', 'n.is_read, n.created_at, n.broadcast_id,');
  _def := replace(_def, 'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id',
                        'SELECT DISTINCT ON (m.gkey) m.gkey, m.title, m.message, m.reference_id, m.broadcast_id');
  _def := replace(_def, 'l.title, l.message, g.latest_at',
                        'l.title, l.message, g.latest_at,
       pb.title_color, pb.body_color, pb.link  -- 7850');
  _def := replace(_def, 'LEFT JOIN public.posts p ON p.id = l.reference_id',
                        'LEFT JOIN public.posts p ON p.id = l.reference_id
  LEFT JOIN public.push_broadcasts pb ON pb.id = l.broadcast_id');
  DROP FUNCTION public.get_my_notifications_grouped(integer, timestamp with time zone);
  EXECUTE _def;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', _sig);
  FOREACH _g IN ARRAY coalesce(_who, '{}') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', _sig, _g);
  END LOOP;
  IF _cmt IS NOT NULL THEN
    EXECUTE format('COMMENT ON FUNCTION %s IS %L', _sig, _cmt);
  END IF;
  RAISE NOTICE '7850 history list: EXECUTE given back to %', _who;
END
$patch$;

DO $post$
BEGIN
  IF pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure) NOT LIKE '%body_color = public.push_colour_check%' THEN
    RAISE EXCEPTION '7850-POST-001: save did not take the colour splice';
  END IF;
  IF pg_get_functiondef('public.push_on_notification()'::regprocedure) NOT LIKE '%NEW.type = ''admin_push'' THEN RETURN NEW%' THEN
    RAISE EXCEPTION '7850-POST-002: push trigger did not take the admin_push line';
  END IF;
  IF pg_get_functiondef('public.push_broadcast_claim(bigint)'::regprocedure) NOT LIKE '%''admin_push''%' THEN
    RAISE EXCEPTION '7850-POST-003: claim did not take the bell rows';
  END IF;
  IF pg_get_functiondef('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure) NOT LIKE '%pb.title_color%' THEN
    RAISE EXCEPTION '7850-POST-004: bell did not take the colours';
  END IF;
  IF pg_get_functiondef('public.get_my_notifications_grouped(integer,timestamp with time zone)'::regprocedure) NOT LIKE '%pb.title_color%' THEN
    RAISE EXCEPTION '7850-POST-005: history list did not take the colours';
  END IF;
  RAISE NOTICE '7850 % applied: push colours + admin push in the bell', current_setting('p32.lane', true);
END
$post$;

COMMIT;
