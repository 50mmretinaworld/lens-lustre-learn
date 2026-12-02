-- ═══════════════════════════════════════════════════════════════════════════
-- 20261202_7500 · PUSH CENTRE — reminder, new audiences, automatic messages.
-- Owner 2 Dec 2026: "go 1 3 4" (after {name}, #1407).
--
--   1 REMINDER   A message may carry a reminder (after 6 / 12 / 24 / 48 h, its
--                own title + message). When the message has been sent, a
--                scheduled reminder is created at once (Admin → Scheduled, can be
--                cancelled). It goes ONLY to members whose phone got the first
--                push, who did not tap it AND have not opened the app or site
--                since it was sent (audience "not_opened").
--   3 AUDIENCES  new members (joined 7 / 30 days) · not seen for 30 / 60 / 90
--                days · entered / did not enter a competition · a country
--                (optionally one city).
--   4 AUTOMATIC  three messages, each Off until an admin switches it on:
--                welcome_1  members who joined 1–3 days ago (once each)
--                welcome_3  members who joined 3–5 days ago (once each)
--                closing    each open competition about a day before it closes,
--                           to members who have NOT entered (once per
--                           competition), with the live countdown.
--                One daily job (push.auto_daily, 05:30 UTC = 11:00 IST, schedules
--                itself) creates ordinary messages: History shows them, opens are
--                counted, {name} works, {competition} = the competition's name.
--
-- EXPAND ONLY: existing messages, audiences and sends behave exactly as before.
-- Replaced (same signature): push_audience_check, push_audience_members,
--   admin_push_broadcast_save. Re-created with three more columns:
--   admin_push_broadcasts (reminder, reminder_of, auto_key).
-- Rollback: supabase/rollback/20261202_7500_push_reminder_audiences_auto_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261202_7500_push_reminder_audiences_auto.sql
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
BEGIN
  IF to_regclass('public.push_broadcasts') IS NULL OR to_regprocedure('public.push_audience_check(jsonb)') IS NULL
     OR to_regprocedure('public.admin_push_broadcasts(text, integer, integer)') IS NULL THEN
    RAISE EXCEPTION 'PUSH-7500-PRE-001: push centre 20261116_1500 is not on this lane';
  END IF;
  IF to_regprocedure('public.job_enqueue(text,jsonb,text,timestamp with time zone)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'push.broadcast') THEN
    RAISE EXCEPTION 'PUSH-7500-PRE-002: job engine / job kind push.broadcast missing';
  END IF;
  IF to_regclass('public.competition_entries') IS NULL OR to_regclass('public.competitions') IS NULL THEN
    RAISE EXCEPTION 'PUSH-7500-PRE-003: competitions / competition_entries missing';
  END IF;
  IF to_regclass('public.push_automations') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                 AND table_name = 'push_broadcasts' AND column_name = 'reminder') THEN
    RAISE EXCEPTION 'PUSH-7500-PRE-004: 7500 already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1. columns on a message ───────────────────────────────────────────────
-- reminder     {"after_hours": 6|12|24|48, "title": "…", "body": "…"} or NULL
-- reminder_of  the message a reminder follows (a reminder never has its own)
-- auto_key     which automatic message created it (welcome_1 / welcome_3 / closing)
ALTER TABLE public.push_broadcasts
  ADD COLUMN reminder    jsonb CHECK (reminder IS NULL OR jsonb_typeof(reminder) = 'object'),
  ADD COLUMN reminder_of bigint REFERENCES public.push_broadcasts (id) ON DELETE SET NULL,
  ADD COLUMN auto_key    text CHECK (auto_key IS NULL OR auto_key IN ('welcome_1', 'welcome_3', 'closing'));
-- P28: push_broadcasts · a few rows a week · the reminder trigger and the reminder list look up by parent
CREATE INDEX push_broadcasts_reminder_of_idx ON public.push_broadcasts (reminder_of) WHERE reminder_of IS NOT NULL;

-- the reminder a draft carries: NULL (none) or the cleaned object
CREATE FUNCTION public.push_reminder_check(_r jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $fn$
BEGIN
  IF _r IS NULL OR jsonb_typeof(_r) = 'null' OR _r = '{}'::jsonb THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(_r) <> 'object' THEN
    RAISE EXCEPTION 'reminder must be an object' USING ERRCODE = '22023';
  END IF;
  IF coalesce(_r->>'after_hours', '') NOT IN ('6', '12', '24', '48') THEN
    RAISE EXCEPTION 'the reminder goes 6, 12, 24 or 48 hours later' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(coalesce(_r->>'title', ''))) NOT BETWEEN 1 AND 80 OR length(coalesce(_r->>'body', '')) > 240 THEN
    RAISE EXCEPTION 'the reminder needs a title (1–80 letters) and a message up to 240' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('after_hours', (_r->>'after_hours')::int, 'title', btrim(_r->>'title'),
                            'body', coalesce(_r->>'body', ''));
END
$fn$;
REVOKE ALL ON FUNCTION public.push_reminder_check(jsonb) FROM PUBLIC, anon, authenticated;

-- ── 2. audiences ──────────────────────────────────────────────────────────
-- {"kind":"all"} · {"kind":"active","days":7|30} · {"kind":"role","role":"…"}
-- {"kind":"badge","badge":"…"} · {"kind":"members","ids":[uuid, … ≤ 500]}
-- NEW {"kind":"new","days":7|30} · {"kind":"inactive","days":30|60|90}
--     {"kind":"entered","competition":uuid} · {"kind":"not_entered","competition":uuid}
--     {"kind":"place","country":"…"[,"city":"…"]}
--     {"kind":"not_opened","broadcast":id}   (reminders only; the page never offers it)
CREATE OR REPLACE FUNCTION public.push_audience_check(_aud jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $fn$
DECLARE
  k text := _aud->>'kind';
  _uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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
                WHERE jsonb_typeof(e) <> 'string' OR NOT (e #>> '{}') ~* _uuid) THEN
      RAISE EXCEPTION 'audience ids must be member ids' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('kind', 'members',
      'ids', (SELECT jsonb_agg(DISTINCT lower(e #>> '{}')) FROM jsonb_array_elements(_aud->'ids') e));
  ELSIF k = 'new' AND (_aud->>'days') IN ('7', '30') THEN
    RETURN jsonb_build_object('kind', 'new', 'days', (_aud->>'days')::int);
  ELSIF k = 'inactive' AND (_aud->>'days') IN ('30', '60', '90') THEN
    RETURN jsonb_build_object('kind', 'inactive', 'days', (_aud->>'days')::int);
  ELSIF k = 'entered' AND coalesce(_aud->>'competition', '') ~* _uuid THEN
    RETURN jsonb_build_object('kind', 'entered', 'competition', lower(_aud->>'competition'));
  ELSIF k = 'not_entered' AND coalesce(_aud->>'competition', '') ~* _uuid THEN
    RETURN jsonb_build_object('kind', 'not_entered', 'competition', lower(_aud->>'competition'));
  ELSIF k = 'place' AND length(btrim(coalesce(_aud->>'country', ''))) BETWEEN 1 AND 60
        AND length(btrim(coalesce(_aud->>'city', ''))) <= 60 THEN
    RETURN jsonb_build_object('kind', 'place', 'country', btrim(_aud->>'country'))
        || CASE WHEN btrim(coalesce(_aud->>'city', '')) <> ''
                THEN jsonb_build_object('city', btrim(_aud->>'city')) ELSE '{}'::jsonb END;
  ELSIF k = 'not_opened' AND coalesce(_aud->>'broadcast', '') ~ '^[1-9][0-9]{0,17}$' THEN
    RETURN jsonb_build_object('kind', 'not_opened', 'broadcast', (_aud->>'broadcast')::bigint);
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
           WHEN 'new'     THEN p.created_at >= now() - make_interval(days => (_aud->>'days')::int)
           WHEN 'inactive' THEN p.last_active_at IS NULL
                                OR p.last_active_at < now() - make_interval(days => (_aud->>'days')::int)
           WHEN 'entered' THEN EXISTS (SELECT 1 FROM public.competition_entries ce
                                        WHERE ce.user_id = p.id AND ce.competition_id::text = _aud->>'competition')
           WHEN 'not_entered' THEN NOT EXISTS (SELECT 1 FROM public.competition_entries ce
                                        WHERE ce.user_id = p.id AND ce.competition_id::text = _aud->>'competition')
           WHEN 'place'   THEN lower(btrim(coalesce(p.country, ''))) = lower(_aud->>'country')
                               AND (_aud->>'city' IS NULL
                                    OR lower(btrim(coalesce(p.current_city, ''))) = lower(_aud->>'city')
                                    OR lower(btrim(coalesce(p.city, ''))) = lower(_aud->>'city'))
           WHEN 'not_opened' THEN EXISTS (
                                SELECT 1 FROM public.notification_deliveries d
                                  JOIN public.push_broadcasts pb ON pb.id = d.broadcast_id
                                 WHERE d.broadcast_id = (_aud->>'broadcast')::bigint AND d.user_id = p.id
                                   AND d.status = 'sent' AND d.opened_at IS NULL
                                   AND (p.last_active_at IS NULL OR p.last_active_at < pb.started_at))
           ELSE false
         END
$fn$;

-- the countries and cities members wrote on their profile (Admin → audience "A place")
CREATE FUNCTION public.admin_push_places()
RETURNS TABLE (country text, city text, members bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN QUERY
  SELECT initcap(lower(btrim(p.country))),
         nullif(initcap(lower(btrim(coalesce(nullif(btrim(p.current_city), ''), p.city, '')))), ''),
         count(*)
    FROM public.profiles p
   WHERE btrim(coalesce(p.country, '')) <> ''
   GROUP BY 1, 2
   ORDER BY 3 DESC, 1, 2
   LIMIT 500;
END
$fn$;

-- ── 3. save: + reminder ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.admin_push_broadcast_save(_id bigint, _fields jsonb)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _me      uuid := auth.uid();
  _kind    text := coalesce(_fields->>'kind', 'message');
  _images  text[];
  _actions jsonb := coalesce(_fields->'actions', '[]'::jsonb);
  _rem     jsonb;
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
  _rem := public.push_reminder_check(_fields->'reminder');

  IF _id IS NULL THEN
    INSERT INTO public.push_broadcasts (kind, name, title, body, image_url, images, link, countdown_until,
                                        actions, audience, reminder, created_by, updated_by)
    VALUES (_kind, nullif(btrim(_fields->>'name'), ''), btrim(coalesce(_fields->>'title', '')),
            coalesce(_fields->>'body', ''), nullif(btrim(_fields->>'image_url'), ''), _images,
            nullif(btrim(_fields->>'link'), ''), (nullif(_fields->>'countdown_until', ''))::timestamptz,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('label', btrim(a->>'label'), 'link', a->>'link')), '[]'::jsonb)
               FROM jsonb_array_elements(_actions) a),
            public.push_audience_check(coalesce(_fields->'audience', '{"kind":"all"}'::jsonb)), _rem, _me, _me)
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
           reminder = _rem,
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

-- ── 4. lists: + reminder, reminder_of, auto_key ───────────────────────────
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

-- ── 5. the reminder is created the moment its message has been sent ───────
CREATE FUNCTION public.push_broadcast_spawn_reminder()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _at    timestamptz := coalesce(NEW.started_at, now()) + make_interval(hours => (NEW.reminder->>'after_hours')::int);
  _child bigint;
BEGIN
  IF NEW.delivered = 0 OR NOT coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false) THEN
    RETURN NULL;                                    -- nobody got it, or scheduling is off: no reminder
  END IF;
  INSERT INTO public.push_broadcasts (kind, status, name, title, body, image_url, images, link, countdown_until,
                                      actions, audience, scheduled_at, created_by, updated_by, sent_by, reminder_of)
  VALUES ('message', 'scheduled', left('Reminder · ' || coalesce(NEW.name, NEW.title), 80),
          NEW.reminder->>'title', coalesce(NEW.reminder->>'body', ''), NEW.image_url, NEW.images, NEW.link,
          CASE WHEN NEW.countdown_until > _at + interval '5 minutes' THEN NEW.countdown_until END,
          NEW.actions, jsonb_build_object('kind', 'not_opened', 'broadcast', NEW.id), _at,
          NEW.created_by, NEW.sent_by, NEW.sent_by, NEW.id)
  RETURNING id INTO _child;
  UPDATE public.push_broadcasts
     SET job_id = public.job_enqueue('push.broadcast', jsonb_build_object('broadcast_id', _child), 'broadcast:' || _child, _at)
   WHERE id = _child;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.push_broadcast_spawn_reminder() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_push_broadcast_spawn_reminder
  AFTER UPDATE OF status ON public.push_broadcasts
  FOR EACH ROW
  WHEN (OLD.status = 'sending' AND NEW.status = 'sent' AND NEW.reminder IS NOT NULL AND NEW.reminder_of IS NULL)
  EXECUTE FUNCTION public.push_broadcast_spawn_reminder();

-- ── 6. automatic messages ─────────────────────────────────────────────────
CREATE TABLE public.push_automations (
  key          text PRIMARY KEY CHECK (key IN ('welcome_1', 'welcome_3', 'closing')),
  enabled      boolean NOT NULL DEFAULT false,
  title        text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  body         text NOT NULL DEFAULT '' CHECK (length(body) <= 240),
  link         text CHECK (link ~ '^/([A-Za-z0-9_-][A-Za-z0-9/_.?=&%#-]*)?$' AND length(link) <= 300),
  image_url    text CHECK (image_url ~ '^https://' AND length(image_url) <= 600),
  updated_by   uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  last_run_at  timestamptz,
  last_note    text CHECK (length(last_note) <= 300)
);
ALTER TABLE public.push_automations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_automations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_automations TO service_role;

INSERT INTO public.push_automations (key, title, body, link) VALUES
  ('welcome_1', 'Welcome to 50mm Retina World, {name}!',
   'Share your first photo today — the community is waiting to see how you see the world.', '/feed'),
  ('welcome_3', '{name}, enter your first competition',
   'Open competitions are waiting: real judges, certificates and a worldwide audience.', '/competitions'),
  ('closing', '{name}, {competition} closes tomorrow',
   'You have not entered yet — there is still time to send your best photo.', NULL);

-- who already got which automatic message (never twice): welcome = one row per member,
-- closing = one row per competition (member = the zero id)
CREATE TABLE public.push_automation_log (
  auto_key     text NOT NULL REFERENCES public.push_automations (key),
  ref          text NOT NULL DEFAULT '',
  member_id    uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  broadcast_id bigint,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (auto_key, ref, member_id)
);
-- P28: push_automation_log · ≤ new members per day × 2 + 1 per competition · read by PK in the daily run; welcome rows pruned after 120 days
ALTER TABLE public.push_automation_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_automation_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_automation_log TO service_role;

-- members (welcome) / competitions (closing) an automatic message would go to now
CREATE FUNCTION public.push_auto_candidates(_key text)
RETURNS TABLE (ref text, member_id uuid, title text, ends_at timestamptz, cover text)
LANGUAGE sql STABLE SET search_path = ''
AS $fn$
  SELECT '', p.id, NULL::text, NULL::timestamptz, NULL::text
    FROM public.profiles p
    LEFT JOIN public.account_states s ON s.user_id = p.id
   WHERE _key IN ('welcome_1', 'welcome_3')
     AND p.created_at >  now() - CASE _key WHEN 'welcome_1' THEN interval '3 days' ELSE interval '5 days' END
     AND p.created_at <= now() - CASE _key WHEN 'welcome_1' THEN interval '1 day'  ELSE interval '3 days' END
     AND public.member_status_of(coalesce(p.is_banned, false), coalesce(p.is_suspended, false), s.state::text)
           IN ('active', 'under_review')
     AND EXISTS (SELECT 1 FROM public.push_tokens t WHERE t.user_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.push_automation_log l
                      WHERE l.auto_key = _key AND l.ref = '' AND l.member_id = p.id)
  UNION ALL
  SELECT c.id::text, '00000000-0000-0000-0000-000000000000'::uuid, c.title, c.ends_at,
         CASE WHEN c.cover_image_url ~ '^https://' AND length(c.cover_image_url) <= 600 THEN c.cover_image_url END
    FROM public.competitions c
   WHERE _key = 'closing'
     AND coalesce(c.status, '') NOT IN ('draft', 'archived')
     AND c.starts_at <= now()
     AND c.ends_at >  now() + interval '12 hours'
     AND c.ends_at <= now() + interval '36 hours'
     AND NOT EXISTS (SELECT 1 FROM public.push_automation_log l
                      WHERE l.auto_key = 'closing' AND l.ref = c.id::text)
$fn$;
REVOKE ALL ON FUNCTION public.push_auto_candidates(text) FROM PUBLIC, anon, authenticated;

-- one automatic message, once: creates ordinary scheduled messages (sent within a minute by the engine)
CREATE FUNCTION public.push_auto_run(_key text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  a     public.push_automations%ROWTYPE;
  _ids  uuid[];
  _b    bigint;
  _note text;
  _n    integer := 0;
  c     record;
  _comp text;
BEGIN
  SELECT * INTO a FROM public.push_automations WHERE key = _key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown automatic message %', coalesce(_key, '<null>') USING ERRCODE = '22023';
  END IF;
  IF NOT a.enabled OR a.updated_by IS NULL THEN
    _note := 'Off — nothing sent';
  ELSIF _key IN ('welcome_1', 'welcome_3') THEN
    SELECT coalesce(array_agg(x.member_id), '{}'::uuid[]) INTO _ids
      FROM (SELECT member_id FROM public.push_auto_candidates(_key) LIMIT 500) x;
    IF cardinality(_ids) = 0 THEN
      _note := 'No new members waiting';
    ELSE
      INSERT INTO public.push_broadcasts (kind, status, name, title, body, image_url, link, audience,
                                          scheduled_at, created_by, updated_by, sent_by, auto_key)
      VALUES ('message', 'scheduled',
              CASE _key WHEN 'welcome_1' THEN 'Automatic · Welcome (day 1)' ELSE 'Automatic · Welcome (day 3)' END,
              a.title, a.body, a.image_url, a.link,
              jsonb_build_object('kind', 'members', 'ids', to_jsonb(_ids::text[])),
              now(), a.updated_by, a.updated_by, a.updated_by, _key)
      RETURNING id INTO _b;
      UPDATE public.push_broadcasts
         SET job_id = public.job_enqueue('push.broadcast', jsonb_build_object('broadcast_id', _b), 'broadcast:' || _b, now())
       WHERE id = _b;
      INSERT INTO public.push_automation_log (auto_key, ref, member_id, broadcast_id)
      SELECT _key, '', u, _b FROM unnest(_ids) u;
      _note := 'Sent to ' || cardinality(_ids) || ' new member' || CASE WHEN cardinality(_ids) = 1 THEN '' ELSE 's' END;
    END IF;
  ELSE
    FOR c IN SELECT * FROM public.push_auto_candidates('closing') ORDER BY ends_at LIMIT 5 LOOP
      _comp := replace(c.title, '\', '\\');
      INSERT INTO public.push_broadcasts (kind, status, name, title, body, image_url, link, countdown_until, audience,
                                          scheduled_at, created_by, updated_by, sent_by, auto_key)
      VALUES ('message', 'scheduled', left('Automatic · Closes tomorrow · ' || c.title, 80),
              left(regexp_replace(a.title, '\{\s*competition\s*\}', _comp, 'gi'), 80),
              left(regexp_replace(a.body, '\{\s*competition\s*\}', _comp, 'gi'), 240),
              coalesce(a.image_url, c.cover), '/competitions/' || c.ref, c.ends_at,
              jsonb_build_object('kind', 'not_entered', 'competition', c.ref),
              now(), a.updated_by, a.updated_by, a.updated_by, 'closing')
      RETURNING id INTO _b;
      UPDATE public.push_broadcasts
         SET job_id = public.job_enqueue('push.broadcast', jsonb_build_object('broadcast_id', _b), 'broadcast:' || _b, now())
       WHERE id = _b;
      INSERT INTO public.push_automation_log (auto_key, ref, broadcast_id) VALUES ('closing', c.ref, _b);
      _n := _n + 1;
      _note := coalesce(_note || ' · ', '') || left(c.title, 60);
    END LOOP;
    _note := CASE WHEN _n = 0 THEN 'No competition closes tomorrow' ELSE 'Sent for ' || _note END;
  END IF;
  UPDATE public.push_automations SET last_run_at = now(), last_note = left(_note, 300) WHERE key = _key;
  RETURN _note;
END
$fn$;
REVOKE ALL ON FUNCTION public.push_auto_run(text) FROM PUBLIC, anon, authenticated;

-- the daily job: books tomorrow FIRST (a failure never breaks the chain), then each message on its own
CREATE FUNCTION public.push_auto_daily(_p jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _next timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '5 hours 30 minutes';
  k text;
BEGIN
  IF _next <= now() + interval '1 hour' THEN
    _next := _next + interval '1 day';
  END IF;
  PERFORM public.job_enqueue('push.auto_daily', '{}'::jsonb,
                             'pushauto:' || to_char(_next AT TIME ZONE 'UTC', 'YYYY-MM-DD'), _next);
  FOREACH k IN ARRAY ARRAY['welcome_1', 'welcome_3', 'closing'] LOOP
    BEGIN
      PERFORM public.push_auto_run(k);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.push_automations SET last_run_at = now(), last_note = left('Error: ' || SQLERRM, 300) WHERE key = k;
    END;
  END LOOP;
  DELETE FROM public.push_automation_log
   WHERE auto_key IN ('welcome_1', 'welcome_3') AND created_at < now() - interval '120 days';
END
$fn$;
REVOKE ALL ON FUNCTION public.push_auto_daily(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_auto_daily(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note) VALUES
  ('push.auto_daily', 'sql:public.push_auto_daily', 3, ARRAY[60, 300], 120, 1,
   '7500: daily 05:30 UTC (11:00 IST), schedules itself; automatic pushes welcome day 1 / day 3 / competition closes tomorrow');
SELECT public.job_enqueue('push.auto_daily', '{}'::jsonb,
         'pushauto:' || to_char(x.at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), x.at)
  FROM (SELECT CASE WHEN t > now() + interval '1 hour' THEN t ELSE t + interval '1 day' END AS at
          FROM (SELECT date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + interval '5 hours 30 minutes' AS t) y) x;

-- admin: the three automatic messages with their numbers
CREATE FUNCTION public.admin_push_automations()
RETURNS TABLE (
  key text, enabled boolean, title text, body text, link text, image_url text,
  updated_at timestamptz, updated_by_name text, last_run_at timestamptz, last_note text, next_run_at timestamptz,
  waiting bigint, sends_30d bigint, reached_30d bigint, opened_30d bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN QUERY
  SELECT a.key, a.enabled, a.title, a.body, a.link, a.image_url, a.updated_at,
         (SELECT p.full_name::text FROM public.profiles p WHERE p.id = a.updated_by),
         a.last_run_at, a.last_note,
         (SELECT min(j.run_at) FROM public.jobs j WHERE j.kind = 'push.auto_daily' AND j.status = 'queued'),
         (SELECT count(*) FROM public.push_auto_candidates(a.key)),
         (SELECT count(*) FROM public.push_broadcasts b WHERE b.auto_key = a.key AND b.created_at > now() - interval '30 days'),
         (SELECT coalesce(sum(b.reached_members), 0)::bigint FROM public.push_broadcasts b
           WHERE b.auto_key = a.key AND b.created_at > now() - interval '30 days'),
         (SELECT coalesce(sum(b.opened), 0)::bigint FROM public.push_broadcasts b
           WHERE b.auto_key = a.key AND b.created_at > now() - interval '30 days')
    FROM public.push_automations a
   ORDER BY CASE a.key WHEN 'welcome_1' THEN 1 WHEN 'welcome_3' THEN 2 ELSE 3 END;
END
$fn$;

CREATE FUNCTION public.admin_push_automation_save(_key text, _fields jsonb)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF _fields IS NULL OR jsonb_typeof(_fields) <> 'object' THEN
    RAISE EXCEPTION 'fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(coalesce(_fields->>'title', ''))) NOT BETWEEN 1 AND 80 OR length(coalesce(_fields->>'body', '')) > 240 THEN
    RAISE EXCEPTION 'a title (1–80 letters) and a message up to 240 letters' USING ERRCODE = '22023';
  END IF;
  IF btrim(coalesce(_fields->>'link', '')) <> '' AND btrim(_fields->>'link') !~ '^/([A-Za-z0-9_-][A-Za-z0-9/_.?=&%#-]*)?$' THEN
    RAISE EXCEPTION 'the link must start with /' USING ERRCODE = '22023';
  END IF;
  IF btrim(coalesce(_fields->>'image_url', '')) <> '' AND btrim(_fields->>'image_url') !~ '^https://' THEN
    RAISE EXCEPTION 'the picture must be an https address' USING ERRCODE = '22023';
  END IF;
  UPDATE public.push_automations
     SET enabled = coalesce((_fields->>'enabled')::boolean, enabled),
         title = btrim(_fields->>'title'),
         body = coalesce(_fields->>'body', ''),
         link = CASE WHEN key = 'closing' THEN NULL ELSE nullif(btrim(coalesce(_fields->>'link', '')), '') END,
         image_url = nullif(btrim(coalesce(_fields->>'image_url', '')), ''),
         updated_by = auth.uid(),
         updated_at = now()
   WHERE key = _key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown automatic message' USING ERRCODE = '22023';
  END IF;
  RETURN true;
END
$fn$;

-- admin: run one automatic message now (only members / competitions still waiting; never twice)
CREATE FUNCTION public.admin_push_automation_run_now(_key text)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN public.push_auto_run(_key);
END
$fn$;

-- ── 7. grants ─────────────────────────────────────────────────────────────
-- replaced functions keep the same rights as 1500 (named here so every file states them)
REVOKE ALL ON FUNCTION public.push_audience_check(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_audience_members(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcast_save(bigint, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_push_broadcasts(text, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_push_places() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_push_automations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_push_automation_save(text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_push_automation_run_now(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_push_broadcasts(text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_places() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_automations() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_automation_save(text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_push_automation_run_now(text) TO authenticated;

-- ── 8. post checks ────────────────────────────────────────────────────────
DO $post$
DECLARE
  n text;
  f oid;
BEGIN
  FOREACH n IN ARRAY ARRAY[
    'public.admin_push_broadcasts(text, integer, integer)', 'public.admin_push_broadcast_save(bigint, jsonb)',
    'public.admin_push_places()', 'public.admin_push_automations()', 'public.admin_push_automation_save(text, jsonb)',
    'public.admin_push_automation_run_now(text)'] LOOP
    f := to_regprocedure(n);
    IF f IS NULL OR NOT (SELECT prosecdef AND proconfig = ARRAY['search_path=""'] FROM pg_proc WHERE oid = f) THEN
      RAISE EXCEPTION 'PUSH-7500-POST-001: % missing or not SECURITY DEFINER with search_path=""', n;
    END IF;
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PUSH-7500-POST-002: % EXECUTE must be authenticated only', n;
    END IF;
    IF position('has_role(' IN pg_get_functiondef(f)) = 0 OR position('Not authorized' IN pg_get_functiondef(f)) = 0 THEN
      RAISE EXCEPTION 'PUSH-7500-POST-003: % has no admin gate', n;
    END IF;
  END LOOP;
  FOREACH n IN ARRAY ARRAY['public.push_auto_run(text)', 'public.push_auto_daily(jsonb)', 'public.push_auto_candidates(text)',
                           'public.push_reminder_check(jsonb)', 'public.push_audience_members(jsonb)',
                           'public.push_audience_check(jsonb)', 'public.push_broadcast_spawn_reminder()'] LOOP
    f := to_regprocedure(n);
    IF f IS NULL OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'PUSH-7500-POST-004: % missing or callable by a client role', n;
    END IF;
  END LOOP;
  IF public.push_audience_check('{"kind":"new","days":"7"}') <> '{"kind":"new","days":7}'::jsonb
     OR public.push_audience_check('{"kind":"place","country":" India ","city":""}') <> '{"kind":"place","country":"India"}'::jsonb
     OR public.push_audience_check('{"kind":"all"}') <> '{"kind":"all"}'::jsonb THEN
    RAISE EXCEPTION 'PUSH-7500-POST-005: audience check does not normalise';
  END IF;
  IF (SELECT count(*) FROM public.push_automations WHERE NOT enabled) <> 3 THEN
    RAISE EXCEPTION 'PUSH-7500-POST-006: the three automatic messages must start Off';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.jobs WHERE kind = 'push.auto_daily' AND status = 'queued') THEN
    RAISE EXCEPTION 'PUSH-7500-POST-007: the daily job is not booked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_push_broadcast_spawn_reminder' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'PUSH-7500-POST-008: reminder trigger missing';
  END IF;
END
$post$;

COMMIT;
