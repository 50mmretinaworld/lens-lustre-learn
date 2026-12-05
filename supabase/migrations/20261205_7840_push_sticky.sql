-- ═══════════════════════════════════════════════════════════════════════════
-- 20261205_7840 · STICKY admin push: survives "Clear all" on Android. Lanes: staging, production.
--
-- Owner 5 Dec 2026 ~19:00 IST "build": in the admin push composer a "Sticky" tick; such a push
-- stays when the member presses "Clear all" (like the phone company's own notices). A tap on it
-- opens the page and removes it. It leaves by itself after the hours the admin picks (1–168),
-- so it can never stay forever.
--   push_broadcasts.sticky_hours  NULL = normal push; 1–168 = sticky, removed after that time.
--   push_sticky_check(jsonb)      the one rule for the value (empty / 0 / false → NULL).
--   admin_push_broadcast_save     stores it (spliced into the live body, 3 anchors, each must
--                                 occur exactly once or nothing is applied).
--   admin_push_broadcasts         returns it (same list as 7500 + sticky_hours).
-- Delivery: send-broadcast-push adds data sticky=1 + sticky_until (ms) for app builds that draw
-- their own notifications; PushRichNotifier (next Android build) sets ongoing + timeout.
-- iPhone: Apple has no sticky notifications — the admin screen says "Android only".
-- Older Android builds simply show a normal push.
--
-- Rollback: supabase/rollback/20261205_7840_push_sticky_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261205_7840_push_sticky.sql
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
  _def text := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
  _a text;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_broadcasts' AND column_name = 'sticky_hours') THEN
    RAISE EXCEPTION '7840-PRE-001: push_broadcasts.sticky_hours already exists — not re-applying';
  END IF;
  IF to_regprocedure('public.push_reminder_check(jsonb)') IS NULL THEN
    RAISE EXCEPTION '7840-PRE-002: 7500 (push reminders) is not on this lane';
  END IF;
  FOREACH _a IN ARRAY ARRAY['actions, audience, reminder, created_by, updated_by)', '_rem, _me, _me)', 'reminder = _rem,'] LOOP
    IF (length(_def) - length(replace(_def, _a, ''))) / length(_a) <> 1 THEN
      RAISE EXCEPTION '7840-PRE-003: anchor "%" is not exactly once in admin_push_broadcast_save', _a;
    END IF;
  END LOOP;
END
$pre$;

-- 1. the column
ALTER TABLE public.push_broadcasts
  ADD COLUMN sticky_hours smallint CHECK (sticky_hours BETWEEN 1 AND 168);
COMMENT ON COLUMN public.push_broadcasts.sticky_hours IS
  '7840: NULL = normal push; 1–168 = sticky on Android (survives Clear all; tap removes it), leaves after this many hours';

-- 2. the one rule for the value
CREATE FUNCTION public.push_sticky_check(_v jsonb)
RETURNS smallint
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $fn$
DECLARE _n numeric;
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v) = 'null' OR _v = 'false'::jsonb OR _v = '""'::jsonb OR _v = '0'::jsonb THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(_v) = 'number' THEN
    _n := (_v #>> '{}')::numeric;
  ELSIF jsonb_typeof(_v) = 'string' AND (_v #>> '{}') ~ '^[0-9]{1,3}$' THEN
    _n := (_v #>> '{}')::numeric;
  END IF;
  IF _n IS NULL OR _n <> trunc(_n) OR _n NOT BETWEEN 1 AND 168 THEN
    RAISE EXCEPTION 'sticky must stay 1 to 168 hours' USING ERRCODE = '22023';
  END IF;
  RETURN _n::smallint;
END
$fn$;
REVOKE ALL ON FUNCTION public.push_sticky_check(jsonb) FROM PUBLIC, anon, authenticated;

-- 3. save stores it (spliced into the live body)
DO $patch$
DECLARE _def text := pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure);
BEGIN
  _def := replace(_def, 'actions, audience, reminder, created_by, updated_by)',
                        'actions, audience, reminder, sticky_hours, created_by, updated_by)');
  _def := replace(_def, '_rem, _me, _me)',
                        '_rem, public.push_sticky_check(_fields->''sticky_hours''), _me, _me)');
  _def := replace(_def, 'reminder = _rem,',
                        'reminder = _rem,
           sticky_hours = public.push_sticky_check(_fields->''sticky_hours''),  -- 7840');
  EXECUTE _def;
END
$patch$;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;

-- 4. the lists return it (7500's list + sticky_hours)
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

DO $post$
BEGIN
  IF pg_get_functiondef('public.admin_push_broadcast_save(bigint,jsonb)'::regprocedure) NOT LIKE '%sticky_hours = public.push_sticky_check%' THEN
    RAISE EXCEPTION '7840-POST-001: save did not take the sticky splice';
  END IF;
  RAISE NOTICE '7840 % applied: sticky push column + save + list', current_setting('p32.lane', true);
END
$post$;

COMMIT;
