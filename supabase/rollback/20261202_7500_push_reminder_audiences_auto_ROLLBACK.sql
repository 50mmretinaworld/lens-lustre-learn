-- ═══════════════════════════════════════════════════════════════════════════
-- ROLLBACK · 20261202_7500 push reminder / new audiences / automatic messages.
-- Cancels every not-yet-sent reminder, automatic message and message that uses
-- a new audience; removes the daily job, the automatic-message tables and the
-- three columns; puts back the 20261116_1500 definitions word for word.
-- Sent history stays (its audience text may name a kind the page no longer offers).
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.push_automations') IS NULL THEN
    RAISE EXCEPTION 'PUSH-7500-RB-PRE-001: 7500 is not applied — nothing to roll back';
  END IF;
END
$pre$;

-- 1. nothing new may still go out
WITH gone AS (
  UPDATE public.push_broadcasts SET status = 'cancelled', updated_at = now()
   WHERE status IN ('draft', 'scheduled')
     AND (reminder_of IS NOT NULL OR auto_key IS NOT NULL
          OR audience->>'kind' IN ('new', 'inactive', 'entered', 'not_entered', 'place', 'not_opened'))
  RETURNING job_id
)
UPDATE public.jobs SET status = 'cancelled', finished_at = now(), updated_at = now()
 WHERE id IN (SELECT job_id FROM gone) AND status = 'queued';
UPDATE public.push_broadcasts SET audience = '{"kind":"all"}'::jsonb
 WHERE kind = 'template' AND audience->>'kind' IN ('new', 'inactive', 'entered', 'not_entered', 'place', 'not_opened');
UPDATE public.jobs SET status = 'cancelled', finished_at = now(), updated_at = now()
 WHERE kind = 'push.auto_daily' AND status IN ('queued', 'running');
DELETE FROM public.jobs WHERE kind = 'push.auto_daily';
DELETE FROM public.job_kinds WHERE kind = 'push.auto_daily';

-- 2. the reminder trigger and the automatic messages
DROP TRIGGER trg_push_broadcast_spawn_reminder ON public.push_broadcasts;
DROP FUNCTION public.push_broadcast_spawn_reminder();
DROP FUNCTION public.admin_push_automation_run_now(text);
DROP FUNCTION public.admin_push_automation_save(text, jsonb);
DROP FUNCTION public.admin_push_automations();
DROP FUNCTION public.push_auto_daily(jsonb);
DROP FUNCTION public.push_auto_run(text);
DROP FUNCTION public.push_auto_candidates(text);
DROP TABLE public.push_automation_log;
DROP TABLE public.push_automations;
DROP FUNCTION public.admin_push_places();

-- 3. the 1500 definitions, word for word
CREATE OR REPLACE FUNCTION public.push_audience_check(_aud jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $fn$
DECLARE
  k text := _aud->>'kind';
BEGIN
  IF _aud IS NULL OR jsonb_typeof(_aud) <> 'object' THEN
    RAISE EXCEPTION 'audience must be an object' USING ERRCODE = '22023';
  END IF;
  IF k = 'all' THEN
    RETURN jsonb_build_object('kind', 'all');
  ELSIF k = 'active' AND (_aud->>'days') IN ('7', '30') THEN
    RETURN jsonb_build_object('kind', 'active', 'days', (_aud->>'days')::int);
  ELSIF k = 'role' AND (_aud->>'role') ~ '^[a-z_]{1,40}$' THEN
    RETURN jsonb_build_object('kind', 'role', 'role', _aud->>'role');
  ELSIF k = 'badge' AND (_aud->>'badge') ~ '^[a-z0-9_]{1,40}$' THEN
    RETURN jsonb_build_object('kind', 'badge', 'badge', _aud->>'badge');
  ELSIF k = 'members' AND jsonb_typeof(_aud->'ids') = 'array'
        AND jsonb_array_length(_aud->'ids') BETWEEN 1 AND 500 THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_aud->'ids') e
                WHERE jsonb_typeof(e) <> 'string'
                   OR NOT (e #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'audience ids must be member ids' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('kind', 'members',
      'ids', (SELECT jsonb_agg(DISTINCT lower(e #>> '{}')) FROM jsonb_array_elements(_aud->'ids') e));
  END IF;
  RAISE EXCEPTION 'unknown audience %', left(_aud::text, 120) USING ERRCODE = '22023';
END
$fn$;

CREATE OR REPLACE FUNCTION public.push_audience_members(_aud jsonb)
RETURNS TABLE (member_id uuid, eligible boolean, last_platform text, last_active_at timestamptz)
LANGUAGE sql STABLE SET search_path = ''
AS $fn$
  SELECT p.id,
         public.member_status_of(coalesce(p.is_banned, false), coalesce(p.is_suspended, false), s.state::text)
           IN ('active', 'under_review'),
         p.last_platform::text,
         p.last_active_at
    FROM public.profiles p
    LEFT JOIN public.account_states s ON s.user_id = p.id
   WHERE CASE _aud->>'kind'
           WHEN 'all'     THEN true
           WHEN 'active'  THEN p.last_active_at >= now() - make_interval(days => (_aud->>'days')::int)
           WHEN 'role'    THEN EXISTS (SELECT 1 FROM public.user_roles ur
                                        WHERE ur.user_id = p.id AND ur.role::text = _aud->>'role')
           WHEN 'badge'   THEN EXISTS (SELECT 1 FROM public.user_badges ub
                                        WHERE ub.user_id = p.id AND ub.badge_type::text = _aud->>'badge')
           WHEN 'members' THEN p.id::text IN (SELECT jsonb_array_elements_text(_aud->'ids'))
           ELSE false
         END
$fn$;

CREATE OR REPLACE FUNCTION public.admin_push_broadcast_save(_id bigint, _fields jsonb)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _me      uuid := auth.uid();
  _kind    text := coalesce(_fields->>'kind', 'message');
  _images  text[];
  _actions jsonb := coalesce(_fields->'actions', '[]'::jsonb);
  _out     bigint;
BEGIN
  IF NOT public.has_role(_me, 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _fields IS NULL OR jsonb_typeof(_fields) <> 'object' THEN
    RAISE EXCEPTION 'fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF _kind NOT IN ('message', 'template') THEN
    RAISE EXCEPTION 'kind must be message or template' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(coalesce(_fields->'images', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'images must be a list' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(array_agg(x), '{}'::text[]) INTO _images
    FROM jsonb_array_elements_text(coalesce(_fields->'images', '[]'::jsonb)) x;
  IF EXISTS (SELECT 1 FROM unnest(_images) u WHERE u !~ '^https://' OR length(u) > 600) THEN
    RAISE EXCEPTION 'every picture must be an https address' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(_actions) <> 'array' THEN
    RAISE EXCEPTION 'buttons must be a list' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
       SELECT 1 FROM jsonb_array_elements(_actions) a
        WHERE jsonb_typeof(a) <> 'object'
           OR length(btrim(coalesce(a->>'label', ''))) NOT BETWEEN 1 AND 20
           OR coalesce(a->>'link', '') !~ '^/([A-Za-z0-9_-][A-Za-z0-9/_.?=&%#-]*)?$'
           OR length(a->>'link') > 300) THEN
    RAISE EXCEPTION 'each button needs a label (1–20 letters) and a link starting with /' USING ERRCODE = '22023';
  END IF;

  IF _id IS NULL THEN
    INSERT INTO public.push_broadcasts (kind, name, title, body, image_url, images, link, countdown_until,
                                        actions, audience, created_by, updated_by)
    VALUES (_kind, nullif(btrim(_fields->>'name'), ''), btrim(coalesce(_fields->>'title', '')),
            coalesce(_fields->>'body', ''), nullif(btrim(_fields->>'image_url'), ''), _images,
            nullif(btrim(_fields->>'link'), ''), (nullif(_fields->>'countdown_until', ''))::timestamptz,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('label', btrim(a->>'label'), 'link', a->>'link')), '[]'::jsonb)
               FROM jsonb_array_elements(_actions) a),
            public.push_audience_check(coalesce(_fields->'audience', '{"kind":"all"}'::jsonb)), _me, _me)
    RETURNING id INTO _out;
  ELSE
    UPDATE public.push_broadcasts b
       SET name = nullif(btrim(_fields->>'name'), ''),
           title = btrim(coalesce(_fields->>'title', '')),
           body = coalesce(_fields->>'body', ''),
           image_url = nullif(btrim(_fields->>'image_url'), ''),
           images = _images,
           link = nullif(btrim(_fields->>'link'), ''),
           countdown_until = (nullif(_fields->>'countdown_until', ''))::timestamptz,
           actions = (SELECT coalesce(jsonb_agg(jsonb_build_object('label', btrim(a->>'label'), 'link', a->>'link')), '[]'::jsonb)
                        FROM jsonb_array_elements(_actions) a),
           audience = public.push_audience_check(coalesce(_fields->'audience', '{"kind":"all"}'::jsonb)),
           updated_by = _me,
           updated_at = now()
     WHERE b.id = _id AND b.status = 'draft'
    RETURNING b.id INTO _out;
    IF _out IS NULL THEN
      RAISE EXCEPTION 'only a draft or template can be edited' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN _out;
END
$fn$;

DROP FUNCTION public.admin_push_broadcasts(text, integer, integer);
CREATE FUNCTION public.admin_push_broadcasts(_view text, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (
  id bigint, kind text, status text, stuck boolean, name text, title text, body text, image_url text,
  images text[], link text, countdown_until timestamptz, actions jsonb, audience jsonb,
  scheduled_at timestamptz, updated_at timestamptz, started_at timestamptz,
  created_by_name text, sent_by_name text,
  audience_members integer, reached_members integer, devices integer, delivered integer, failed integer,
  removed integer, opened integer, fail_reasons jsonb, total_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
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
         b.fail_reasons,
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

-- replaced functions keep the same rights as 1500 (named here so every file states them)
REVOKE ALL ON FUNCTION public.push_audience_check(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_audience_members(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_push_broadcasts(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcasts(text, integer, integer) TO authenticated;

-- 4. the columns
DROP FUNCTION public.push_reminder_check(jsonb);
ALTER TABLE public.push_broadcasts DROP COLUMN reminder, DROP COLUMN reminder_of, DROP COLUMN auto_key;

DO $post$
BEGIN
  IF to_regclass('public.push_automations') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                 AND table_name = 'push_broadcasts' AND column_name IN ('reminder', 'reminder_of', 'auto_key'))
     OR position('not_opened' IN pg_get_functiondef('public.push_audience_members(jsonb)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'PUSH-7500-RB-POST-001: rollback incomplete';
  END IF;
  IF has_function_privilege('anon', 'public.admin_push_broadcasts(text, integer, integer)'::regprocedure, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_push_broadcasts(text, integer, integer)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'PUSH-7500-RB-POST-002: admin_push_broadcasts grants wrong';
  END IF;
END
$post$;

COMMIT;
