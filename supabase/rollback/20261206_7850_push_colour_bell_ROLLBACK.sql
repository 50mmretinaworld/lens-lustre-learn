-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK 20261206_7850 · push colours + admin push in the bell → back to 7840.
-- Every splice is undone by the exact reverse replace (each must occur once, or nothing is applied).
-- Bell rows already written (type 'admin_push') stay: they read as ordinary bell rows without colour.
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

DO $rb$
DECLARE
  _def text;
  _cmt text;
  _new_save1 constant text := 'sticky_hours, title_color, body_color, created_by, updated_by)';
  _new_save2 constant text := 'public.push_sticky_check(_fields->''sticky_hours''), public.push_colour_check(_fields->''title_color''), public.push_colour_check(_fields->''body_color''), _me, _me)';
  _new_save3 constant text := 'sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840
           title_color = public.push_colour_check(_fields->''title_color''),
           body_color = public.push_colour_check(_fields->''body_color''),  -- 7850';
  _new_push constant text := '
  -- 7850: an admin push''s bell row. Its phone push is already sent by send-broadcast-push.
  IF NEW.type = ''admin_push'' THEN RETURN NEW; END IF;';
  _new_claim constant text := '  -- 7850 (Owner 6 Dec 2026): the push also lands in every eligible member''s bell, in its colours.
  -- email_sent = true: send_notification_email returns on its first line, nobody is mailed.
  INSERT INTO public.user_notifications (user_id, type, title, message, broadcast_id, email_sent)
  SELECT a.member_id, ''admin_push'', b.title, coalesce(b.body, ''''), _id, true
    FROM public.push_audience_members(_aud) a
    JOIN public.push_broadcasts b ON b.id = _id
   WHERE a.eligible;
';
  _a text;
BEGIN
  -- save
  _def := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
  FOREACH _a IN ARRAY ARRAY[_new_save1, _new_save2, _new_save3] LOOP
    IF (length(_def) - length(replace(_def, _a, ''))) / length(_a) <> 1 THEN
      RAISE EXCEPTION '7850-RB-001: save splice not found exactly once: %', left(_a, 60);
    END IF;
  END LOOP;
  _def := replace(_def, _new_save1, 'sticky_hours, created_by, updated_by)');
  _def := replace(_def, _new_save2, 'public.push_sticky_check(_fields->''sticky_hours''), _me, _me)');
  _def := replace(_def, _new_save3, 'sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840');
  EXECUTE _def;

  -- push trigger
  _def := pg_get_functiondef('public.push_on_notification()'::regprocedure);
  IF (length(_def) - length(replace(_def, _new_push, ''))) / length(_new_push) <> 1 THEN
    RAISE EXCEPTION '7850-RB-002: admin_push line not found exactly once in push_on_notification';
  END IF;
  EXECUTE replace(_def, _new_push, '');

  -- claim
  _def := pg_get_functiondef('public.push_broadcast_claim(bigint)'::regprocedure);
  IF (length(_def) - length(replace(_def, _new_claim, ''))) / length(_new_claim) <> 1 THEN
    RAISE EXCEPTION '7850-RB-003: bell insert not found exactly once in push_broadcast_claim';
  END IF;
  EXECUTE replace(_def, _new_claim, '');

  -- bell
  _def := pg_get_functiondef('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure);
  _cmt := obj_description('public.get_my_unread_notifications_grouped(integer,text[])'::regprocedure, 'pg_proc');
  _def := replace(_def, 'total_unread integer, title_color text, body_color text, link text)', 'total_unread integer)');
  _def := replace(_def, 'n.created_at, n.broadcast_id,', 'n.created_at,');
  _def := replace(_def, 'm.reference_id, m.broadcast_id', 'm.reference_id');
  _def := replace(_def, 'AS total_unread,
       pb.title_color, pb.body_color, pb.link  -- 7850', 'AS total_unread');
  _def := replace(_def, '
  LEFT JOIN public.push_broadcasts pb ON pb.id = l.broadcast_id', '');
  IF _def LIKE '%broadcast_id%' OR _def LIKE '%title_color%' THEN
    RAISE EXCEPTION '7850-RB-004: bell still mentions 7850 after the reverse splice — nothing applied';
  END IF;
  DROP FUNCTION public.get_my_unread_notifications_grouped(integer, text[]);
  EXECUTE _def;
  IF _cmt IS NOT NULL THEN
    EXECUTE format('COMMENT ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) IS %L', _cmt);
  END IF;
END
$rb$;

-- the history list (grants and comment given back exactly, as on the way in)
DO $rb$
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
  _def := replace(_def, 'latest_at timestamp with time zone, title_color text, body_color text, link text)',
                        'latest_at timestamp with time zone)');
  _def := replace(_def, 'n.created_at, n.broadcast_id,', 'n.created_at,');
  _def := replace(_def, 'm.reference_id, m.broadcast_id', 'm.reference_id');
  _def := replace(_def, 'g.latest_at,
       pb.title_color, pb.body_color, pb.link  -- 7850', 'g.latest_at');
  _def := replace(_def, '
  LEFT JOIN public.push_broadcasts pb ON pb.id = l.broadcast_id', '');
  IF _def LIKE '%broadcast_id%' OR _def LIKE '%title_color%' THEN
    RAISE EXCEPTION '7850-RB-005: history list still mentions 7850 after the reverse splice — nothing applied';
  END IF;
  DROP FUNCTION public.get_my_notifications_grouped(integer, timestamp with time zone);
  EXECUTE _def;
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', _sig);
  FOREACH _g IN ARRAY coalesce(_who, '{}') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', _sig, _g);
  END LOOP;
  IF _cmt IS NOT NULL THEN
    EXECUTE format('COMMENT ON FUNCTION %s IS %L', _sig, _cmt);
  END IF;
END
$rb$;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.push_on_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_broadcast_claim(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_broadcast_claim(bigint) TO service_role;
REVOKE ALL ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_unread_notifications_grouped(integer, text[]) TO authenticated;

-- the 7840 list
DROP FUNCTION public.admin_push_broadcasts(text, integer, integer);
CREATE FUNCTION public.admin_push_broadcasts(_view text, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (
id bigint, kind text, status text, stuck boolean, name text, title text, body text, image_url text, images text[],
link text, countdown_until timestamptz, actions jsonb, audience jsonb, scheduled_at timestamptz, updated_at timestamptz,
started_at timestamptz, created_by_name text, sent_by_name text, audience_members integer, reached_members integer,
devices integer, delivered integer, failed integer, removed integer, opened integer, fail_reasons jsonb,
reminder jsonb, reminder_of bigint, auto_key text, sticky_hours smallint, total_count bigint)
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
         b.fail_reasons, b.reminder, b.reminder_of, b.auto_key, b.sticky_hours,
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

DROP FUNCTION public.push_colour_check(jsonb);
ALTER TABLE public.user_notifications DROP COLUMN broadcast_id;
ALTER TABLE public.push_broadcasts DROP COLUMN title_color, DROP COLUMN body_color;

DO $post$ BEGIN RAISE NOTICE '7850 rolled back on %', current_setting('p32.lane', true); END $post$;
COMMIT;
