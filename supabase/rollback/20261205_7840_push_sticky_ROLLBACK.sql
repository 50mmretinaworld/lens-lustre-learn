-- ROLLBACK · 20261205_7840 sticky push. Lanes: staging, production.
-- Takes the splice out of admin_push_broadcast_save (body back byte for byte), restores 7500's
-- admin_push_broadcasts (without sticky_hours), drops push_sticky_check and the column.
-- Quicker, no SQL: just do not tick "Sticky" — an unticked push is a normal push.
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DO $undo$
DECLARE _def text := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
BEGIN
  _def := replace(_def, 'reminder = _rem,
           sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840', 'reminder = _rem,');
  _def := replace(_def, '_rem, public.push_sticky_check(_fields->''sticky_hours''), _me, _me)', '_rem, _me, _me)');
  _def := replace(_def, 'actions, audience, reminder, sticky_hours, created_by, updated_by)',
                        'actions, audience, reminder, created_by, updated_by)');
  IF _def LIKE '%sticky%' THEN
    RAISE EXCEPTION '7840-RB-001: admin_push_broadcast_save still mentions sticky after the undo — stop, inspect';
  END IF;
  EXECUTE _def;
END
$undo$;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;

DROP FUNCTION public.admin_push_broadcasts(text, integer, integer);
CREATE FUNCTION public.admin_push_broadcasts(_view text, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (
id bigint, kind text, status text, stuck boolean, name text, title text, body text, image_url text, images text[],
link text, countdown_until timestamptz, actions jsonb, audience jsonb, scheduled_at timestamptz, updated_at timestamptz,
started_at timestamptz, created_by_name text, sent_by_name text, audience_members integer, reached_members integer,
devices integer, delivered integer, failed integer, removed integer, opened integer, fail_reasons jsonb,
reminder jsonb, reminder_of bigint, auto_key text, total_count bigint)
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
         b.fail_reasons, b.reminder, b.reminder_of, b.auto_key,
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

DROP FUNCTION public.push_sticky_check(jsonb);
ALTER TABLE public.push_broadcasts DROP COLUMN sticky_hours;

COMMIT;
