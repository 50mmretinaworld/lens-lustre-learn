-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261227_8130 · ADMIN WORK DESK (Owner 27 Dec 2026: "Admin not getting any information … show me all screens 1st …
--                 Then build all").
-- Lanes: staging, production.  Needs the job engine (J1), M10 (message_reports), 8070 (mp_reports), S7-b (takedown).
--
--   1. ONE DESK. Every report (post, comment, chat, shop, member) becomes an item of a CASE. Reports about the same
--      thing share one case. A case has no foreign key to the post or comment, so it stays when that is removed:
--      until now a report went away with its post (ON DELETE CASCADE) and nothing said what had been decided.
--   2. REPORT A MEMBER. member_reports + member_report().
--   3. DECISIONS. admin_report_decide: keep, hide, warn, remove, suspend — in one transaction, with a reason, who and when.
--      Hiding a post sets its privacy to 'private' (the author still sees it) and remembers what it was.
--   4. ALERTS. One alert per case instead of one per report; new alerts for chat and shop reports, sellers, shop photos,
--      withdrawals and members who ask to be deleted. Phone push to admins only, by kind, with quiet hours.
--   5. NUMBERS. admin_work_counts(): what waits, per admin menu, with the oldest one.
--   6. AUTOMATIC HIDING after several reports: OFF until an admin switches it on.
--
-- Rollback: supabase/rollback/20261227_8130_admin_work_desk_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261227_8130_admin_work_desk.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
DECLARE _t text;
BEGIN
  IF to_regclass('public.admin_report_cases') IS NOT NULL THEN
    RAISE EXCEPTION 'DESK-8130-PRE-001: admin_report_cases exists already — not re-applying';
  END IF;
  FOREACH _t IN ARRAY ARRAY['post_reports', 'comment_reports', 'message_reports', 'mp_reports', 'mp_sellers', 'mp_photos',
      'mp_theft_flags', 'withdrawal_requests', 'wallet_transactions', 'account_states', 'support_tickets', 'role_applications',
      'referrals', 'competition_entries', 'messages', 'jobs', 'job_kinds', 'system_flags', 'site_settings', 'post_videos',
      'ad_creative_comments', 'image_comments', 'post_comments', 'admin_notifications', 'user_notifications', 'user_roles',
      'notification_types', 'notification_writer_allowlist'] LOOP
    IF to_regclass('public.' || _t) IS NULL THEN RAISE EXCEPTION 'DESK-8130-PRE-002: public.% is missing', _t; END IF;
  END LOOP;
  IF to_regprocedure('public.video_takedown(uuid, text, uuid)') IS NULL OR to_regprocedure('public.account_can_act(uuid)') IS NULL
     OR to_regprocedure('public.job_enqueue(text, jsonb, text, timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'DESK-8130-PRE-003: video_takedown, account_can_act or job_enqueue is missing';
  END IF;
END
$pre$;

-- ── 1 · tables ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.member_reports (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reported_user_id  uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  reporter_id       uuid        REFERENCES auth.users (id) ON DELETE SET NULL,
  reason            text        NOT NULL CHECK (reason IN ('fake_account', 'stolen_photos', 'abuse', 'spam', 'other')),
  details           text        CHECK (details IS NULL OR char_length(details) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.member_reports IS '20261227_8130: one member reports another. Written only by member_report().';
-- P28: member_reports · a handful per day · one report per member pair a day is checked here; also the 5-a-day limit
CREATE INDEX member_reports_reporter_idx ON public.member_reports (reporter_id, created_at DESC);
-- P28: member_reports · a handful per day · the FK cascade of a deleted member finds its rows
CREATE INDEX member_reports_reported_idx ON public.member_reports (reported_user_id);
ALTER TABLE public.member_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_reports FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.member_reports TO service_role;
CREATE TRIGGER zz_account_state_guard BEFORE INSERT OR UPDATE OR DELETE ON public.member_reports
  FOR EACH ROW EXECUTE FUNCTION public.account_state_guard();

CREATE TABLE public.admin_report_cases (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text        NOT NULL CHECK (kind IN ('post', 'comment', 'chat', 'shop', 'member')),
  target           text        NOT NULL,                                     -- 'post:<id>', 'post_comment:<id>', …
  target_id        uuid        NOT NULL,
  member_id        uuid        REFERENCES auth.users (id) ON DELETE SET NULL, -- whose post / comment / account it is
  snap             jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(snap) = 'object'), -- text, photo, post_id as reported
  photo_url        text        GENERATED ALWAYS AS (snap ->> 'large') STORED, -- named so that detect-orphan-files never calls a
  thumb_url        text        GENERATED ALWAYS AS (snap ->> 'photo') STORED, -- reported photo unused after its post is gone
  people           integer     NOT NULL DEFAULT 1,
  first_at         timestamptz NOT NULL DEFAULT now(),
  last_at          timestamptz NOT NULL DEFAULT now(),
  status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  decision         text        CHECK (decision IN ('keep', 'hide', 'warn', 'remove', 'suspend', 'elsewhere')),
  decision_reason  text        CHECK (decision_reason IS NULL OR char_length(decision_reason) <= 500),
  decided_by       uuid        REFERENCES auth.users (id) ON DELETE SET NULL,
  decided_at       timestamptz,
  CHECK ((status = 'done') = (decision IS NOT NULL AND decided_at IS NOT NULL))
);
COMMENT ON TABLE public.admin_report_cases IS
  '20261227_8130: one row per reported thing. No foreign key to the post or comment on purpose: the case outlives it. '
  'Written only by report_case_add and admin_report_decide.';
-- P28: admin_report_cases · a handful per day · one open case per target; report_case_add ON CONFLICT
CREATE UNIQUE INDEX admin_report_cases_open_idx ON public.admin_report_cases (kind, target) WHERE status = 'open';
-- P28: admin_report_cases · a handful per day · the desk's list (open oldest first, done newest first) and the menu number
CREATE INDEX admin_report_cases_status_idx ON public.admin_report_cases (status, last_at DESC);
-- P28: admin_report_cases · a handful per day · a member's earlier cases and warnings; FK member_id
CREATE INDEX admin_report_cases_member_idx ON public.admin_report_cases (member_id) WHERE member_id IS NOT NULL;
-- P28: admin_report_cases · a handful per day · FK decided_by (a deleted admin)
CREATE INDEX admin_report_cases_decider_idx ON public.admin_report_cases (decided_by) WHERE decided_by IS NOT NULL;
ALTER TABLE public.admin_report_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_report_cases FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_report_cases TO service_role;

CREATE TABLE public.admin_report_items (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id      uuid        NOT NULL REFERENCES public.admin_report_cases (id) ON DELETE CASCADE,
  source       text        NOT NULL CHECK (source IN ('post_reports', 'comment_reports', 'message_reports', 'mp_reports', 'member_reports', 'image_comments')), -- image_comments: held back by the word filter
  source_id    text        NOT NULL,
  reporter_id  uuid        REFERENCES auth.users (id) ON DELETE SET NULL,     -- NULL = the automatic word check, or a deleted member
  reason       text        NOT NULL,
  details      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, source_id)
);
-- P28: admin_report_items · a handful per day · the reports of one case; FK case_id
CREATE INDEX admin_report_items_case_idx ON public.admin_report_items (case_id);
-- P28: admin_report_items · a handful per day · FK reporter_id (deleted member)
CREATE INDEX admin_report_items_reporter_idx ON public.admin_report_items (reporter_id) WHERE reporter_id IS NOT NULL;
ALTER TABLE public.admin_report_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_report_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_report_items TO service_role;

CREATE TABLE public.post_hides (
  post_id         uuid        PRIMARY KEY REFERENCES public.posts (id) ON DELETE CASCADE,
  privacy_before  text        NOT NULL,
  automatic       boolean     NOT NULL DEFAULT false,
  hidden_by       uuid        REFERENCES auth.users (id) ON DELETE SET NULL,
  hidden_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.post_hides IS '20261227_8130: posts hidden after a report; privacy_before is put back when the post is shown again.';
-- P28: post_hides · a few rows · FK hidden_by (a deleted admin)
CREATE INDEX post_hides_hidden_by_idx ON public.post_hides (hidden_by) WHERE hidden_by IS NOT NULL;
ALTER TABLE public.post_hides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.post_hides FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.post_hides TO service_role;

CREATE TABLE public.moderation_settings (
  only_row          boolean     PRIMARY KEY DEFAULT true CHECK (only_row),
  auto_hide         boolean     NOT NULL DEFAULT false,
  auto_hide_people  integer     NOT NULL DEFAULT 5 CHECK (auto_hide_people BETWEEN 3 AND 50),
  updated_by        uuid,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.moderation_settings DEFAULT VALUES;
ALTER TABLE public.moderation_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.moderation_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.moderation_settings TO service_role;

CREATE TABLE public.admin_alert_prefs (
  user_id     uuid        PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  groups      text[]      NOT NULL CHECK (groups <@ ARRAY['reports', 'chat', 'shop', 'money', 'tickets', 'members', 'applications']),
  quiet_on    boolean     NOT NULL DEFAULT true,
  quiet_from  time        NOT NULL DEFAULT '22:30',
  quiet_to    time        NOT NULL DEFAULT '07:00',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.admin_alert_prefs IS '20261227_8130: what may ring this admin''s phone, and the quiet hours (India time). No row = the defaults of admin_alert_push.';
ALTER TABLE public.admin_alert_prefs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_alert_prefs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_alert_prefs TO service_role;

-- ── 2 · small helpers ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.awd_require_admin()
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'DESK-001: admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN _uid;
END
$fn$;
REVOKE ALL ON FUNCTION public.awd_require_admin() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.awd_name(_user uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT coalesce((SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = _user), 'a member');
$fn$;
REVOKE ALL ON FUNCTION public.awd_name(uuid) FROM PUBLIC, anon, authenticated;

-- the group of an alert; NULL = never rings a phone (backup reminder, drift notes, …)
CREATE FUNCTION public.admin_alert_group(_type text)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $fn$
  SELECT CASE
    WHEN _type IN ('post_report', 'comment_report', 'member_report') THEN 'reports'
    WHEN _type = 'chat_report' THEN 'chat'
    WHEN _type IN ('shop_report', 'shop_seller', 'shop_photo') THEN 'shop'
    WHEN _type IN ('withdrawal_request', 'deposit_request') THEN 'money'
    WHEN _type IN ('support_ticket', 'new_ticket') THEN 'tickets'
    WHEN _type = 'deletion_request' THEN 'members'
    WHEN _type = 'role_application' THEN 'applications'
  END;
$fn$;
REVOKE ALL ON FUNCTION public.admin_alert_group(text) FROM PUBLIC, anon, authenticated;

-- ── 3 · the admin's phone ─────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_alert_push(_alert uuid, _key text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _a      public.admin_notifications%ROWTYPE;
  _group  text;
  _r      record;
  _now    timestamp := now() AT TIME ZONE 'Asia/Kolkata';
  _end    timestamp;
  _n      integer := 0;
BEGIN
  SELECT * INTO _a FROM public.admin_notifications WHERE id = _alert;
  _group := public.admin_alert_group(_a.type);
  IF _group IS NULL THEN RETURN 0; END IF;
  IF NOT (coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine'), false)
          AND coalesce((SELECT f.value FROM public.system_flags f WHERE f.key = 'job_engine_push'), false)) THEN
    RETURN 0;
  END IF;
  FOR _r IN
    SELECT DISTINCT ur.user_id,
           coalesce(p.groups, ARRAY['reports', 'chat', 'shop', 'money', 'tickets', 'members']) AS groups,
           coalesce(p.quiet_on, true) AS quiet_on, coalesce(p.quiet_from, '22:30'::time) AS qf, coalesce(p.quiet_to, '07:00'::time) AS qt
      FROM public.user_roles ur LEFT JOIN public.admin_alert_prefs p ON p.user_id = ur.user_id
     WHERE ur.role::text = 'admin'
  LOOP
    IF NOT (_group = ANY (_r.groups)) THEN CONTINUE; END IF;
    IF _r.quiet_on AND _r.qf <> _r.qt
       AND (CASE WHEN _r.qf < _r.qt THEN _now::time >= _r.qf AND _now::time < _r.qt
                 ELSE _now::time >= _r.qf OR _now::time < _r.qt END) THEN
      -- quiet: one push for the whole night, when it ends
      _end := _now::date + _r.qt;
      IF _end <= _now THEN _end := _end + interval '1 day'; END IF;
      PERFORM public.job_enqueue('push.send', jsonb_build_object('user_id', _r.user_id, 'title', 'Admin work is waiting',
        'body', 'New reports or requests came in during your quiet hours.', 'data', jsonb_build_object('type', 'admin_alert', 'reference_id', '')),
        'admin-quiet:' || _r.user_id::text || ':' || to_char(_end, 'YYYY-MM-DD'), _end AT TIME ZONE 'Asia/Kolkata');
    ELSE
      PERFORM public.job_start(public.job_enqueue('push.send', jsonb_build_object('user_id', _r.user_id, 'title', _a.title,
        'body', _a.message, 'data', jsonb_build_object('type', 'admin_alert', 'alert_type', _a.type,
          'reference_id', coalesce(CASE WHEN _group = 'reports' THEN _a.reference_id::text END, ''))),
        'admin-alert:' || _key || ':' || _r.user_id::text));
    END IF;
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_alert_push(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_notifications_push()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.admin_alert_push(NEW.id, NEW.id::text);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'admin_notifications_push: % (%)', SQLERRM, SQLSTATE;       -- a push fault never loses the alert
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_notifications_push() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER admin_notifications_push AFTER INSERT ON public.admin_notifications
  FOR EACH ROW EXECUTE FUNCTION public.admin_notifications_push();

-- one unread alert per (type, reference): a later one renews it instead of adding a row
CREATE FUNCTION public.admin_alert(_type text, _ref uuid, _title text, _message text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _id uuid;
BEGIN
  UPDATE public.admin_notifications SET title = _title, message = _message, created_at = now()
   WHERE id = (SELECT n.id FROM public.admin_notifications n
                WHERE n.type = _type AND n.reference_id IS NOT DISTINCT FROM _ref AND NOT n.is_read
                ORDER BY n.created_at DESC LIMIT 1)
  RETURNING id INTO _id;
  IF _id IS NULL THEN
    INSERT INTO public.admin_notifications (type, title, message, reference_id) VALUES (_type, _title, _message, _ref) RETURNING id INTO _id;
  END IF;
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_alert(text, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- The notification centre knows every kind (its gate, 20261104_0140, decides on each INSERT once a group is switched on).
INSERT INTO public.notification_types
  (type, audience, group_key, wording_key, icon, channels, member_can_disable, pref_in_app, pref_push, pref_email, group_by, dedup_window, rate_per_hour)
SELECT v.type, v.audience, v.grp, 'notif.type.' || v.type, v.icon, v.channels::text[], false, NULL, NULL, NULL, 'none', interval '0', NULL
  FROM (VALUES
    ('chat_report',        'admin',  'admin_alerts', 'flag',     '{in_app}'),
    ('shop_report',        'admin',  'admin_alerts', 'flag',     '{in_app}'),
    ('member_report',      'admin',  'admin_alerts', 'flag',     '{in_app}'),
    ('report_fault',       'admin',  'admin_alerts', 'alert',    '{in_app}'),
    ('shop_seller',        'admin',  'admin_alerts', 'store',    '{in_app}'),
    ('shop_photo',         'admin',  'admin_alerts', 'image',    '{in_app}'),
    ('withdrawal_request', 'admin',  'admin_alerts', 'wallet',   '{in_app}'),
    ('deletion_request',   'admin',  'admin_alerts', 'user',     '{in_app}'),
    ('post_hidden',        'member', 'account',      'alert',    '{in_app,push}'),
    ('post_shown',         'member', 'account',      'image',    '{in_app,push}'),
    ('content_removed',    'member', 'account',      'alert',    '{in_app,push}'),
    ('admin_warning',      'member', 'account',      'alert',    '{in_app,push}'),
    ('report_checked',     'member', 'account',      'shield',   '{in_app}')
  ) AS v(type, audience, grp, icon, channels)
ON CONFLICT (type) DO NOTHING;
INSERT INTO public.notification_writer_allowlist (fn_name, reason) VALUES
  ('admin_alert', '8130: the one writer of the work desk''s admin alerts; it renews an unread alert, which emit cannot do'),
  ('awd_tell',    '8130: the one writer of the work desk''s messages to members; the centre''s gate decides on each row');

-- the desk's one way to tell a member something (never by e-mail)
CREATE FUNCTION public.awd_tell(_user uuid, _type text, _title text, _message text, _ref uuid DEFAULT NULL)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $fn$
  INSERT INTO public.user_notifications (user_id, type, title, message, reference_id, email_sent) VALUES (_user, _type, _title, _message, _ref, true);
$fn$;
REVOKE ALL ON FUNCTION public.awd_tell(uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

-- ── 4 · hide / show a post ────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.post_hide_set(_post uuid, _hide boolean, _auto boolean, _by uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _p record; _h record;
BEGIN
  SELECT id, user_id, privacy INTO _p FROM public.posts WHERE id = _post FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO _h FROM public.post_hides WHERE post_id = _post;
  IF _hide THEN
    IF _h.post_id IS NOT NULL THEN RETURN false; END IF;
    INSERT INTO public.post_hides (post_id, privacy_before, automatic, hidden_by) VALUES (_post, _p.privacy, _auto, _by);
    UPDATE public.posts SET privacy = 'private' WHERE id = _post;
    PERFORM public.awd_tell(_p.user_id, 'post_hidden', CASE WHEN _auto THEN 'Your post is under review' ELSE 'Your post is hidden' END,
            CASE WHEN _auto THEN 'Several members reported it. Only you can see it while we check.'
                 ELSE 'Only you can see it. It may not follow our Community Guidelines.' END, _post);
  ELSE
    IF _h.post_id IS NULL THEN RETURN false; END IF;
    UPDATE public.posts SET privacy = _h.privacy_before WHERE id = _post;
    DELETE FROM public.post_hides WHERE post_id = _post;
    PERFORM public.awd_tell(_p.user_id, 'post_shown', 'Your post is visible again', 'We checked it and it is fine.', _post);
  END IF;
  RETURN true;
END
$fn$;
REVOKE ALL ON FUNCTION public.post_hide_set(uuid, boolean, boolean, uuid) FROM PUBLIC, anon, authenticated;

-- ── 5 · a report comes in ─────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.report_case_add(_kind text, _target text, _target_id uuid, _member uuid, _snap jsonb, _source text,
  _source_id text, _reporter uuid, _reason text, _details text, _at timestamptz, _quiet boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _case    uuid;
  _people  integer;
  _why     text;
  _what    text;
  _alert   uuid;
  _set     record;
BEGIN
  -- the word check reports under an id that is no member, and a member may be gone: NULL then, never a refused report
  _reporter := (SELECT u.id FROM auth.users u WHERE u.id = _reporter);
  _member   := (SELECT u.id FROM auth.users u WHERE u.id = _member);
  IF _reason IN ('ai_flag', 'auto_flagged_keyword') THEN _reason := 'Flagged by the automatic check'; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_report_items i WHERE i.source = _source AND i.source_id = _source_id) THEN RETURN NULL; END IF;
  INSERT INTO public.admin_report_cases AS c (kind, target, target_id, member_id, snap, first_at, last_at)
  VALUES (_kind, _target, _target_id, _member, coalesce(_snap, '{}'::jsonb), _at, _at)
  ON CONFLICT (kind, target) WHERE status = 'open' DO UPDATE SET last_at = greatest(c.last_at, EXCLUDED.last_at)
  RETURNING c.id INTO _case;
  INSERT INTO public.admin_report_items (case_id, source, source_id, reporter_id, reason, details, created_at)
  VALUES (_case, _source, _source_id, _reporter, left(coalesce(nullif(btrim(_reason), ''), 'No reason'), 200), left(nullif(btrim(_details), ''), 1000), _at);
  SELECT count(DISTINCT coalesce(i.reporter_id::text, CASE WHEN i.reason = 'Flagged by the automatic check' THEN 'automatic' ELSE i.source || i.source_id END)),
         string_agg(DISTINCT replace(i.reason, '_', ' '), ', ')
    INTO _people, _why FROM public.admin_report_items i WHERE i.case_id = _case;
  UPDATE public.admin_report_cases SET people = _people WHERE id = _case;

  IF _kind = 'post' THEN
    SELECT s.* INTO _set FROM public.moderation_settings s;
    IF _set.auto_hide AND _set.auto_hide_people <=
       (SELECT count(DISTINCT i.reporter_id) FROM public.admin_report_items i JOIN auth.users u ON u.id = i.reporter_id
         WHERE i.case_id = _case AND u.created_at < now() - interval '7 days') THEN
      PERFORM public.post_hide_set(_target_id, true, true, NULL);
    END IF;
  END IF;

  IF NOT _quiet THEN
    _what := CASE _kind WHEN 'post' THEN CASE WHEN _snap ? 'video' THEN 'video' WHEN _snap ? 'photo' THEN 'photo' ELSE 'post' END
                        WHEN 'shop' THEN 'shop photo' ELSE _kind END;
    _alert := public.admin_alert(_kind || '_report', _case,
      CASE WHEN _people = 1 THEN 'New report: ' || _what ELSE _people || ' people reported a ' || _what END,
      left(initcap(left(_what, 1)) || substr(_what, 2) || CASE WHEN _member IS NOT NULL THEN CASE WHEN _kind = 'member' THEN ': ' ELSE ' by ' END || public.awd_name(_member) ELSE '' END
           || '. ' || initcap(left(_why, 1)) || substr(_why, 2) || '.', 300));
    IF _people IN (3, 10, 25) THEN PERFORM public.admin_alert_push(_alert, _case::text || ':' || _people); END IF;
  END IF;
  RETURN _case;
END
$fn$;
REVOKE ALL ON FUNCTION public.report_case_add(text, text, uuid, uuid, jsonb, text, text, uuid, text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;

-- the thing as it was when reported: whose it is, its words, its photo
CREATE FUNCTION public.report_post_snap(_post uuid)
RETURNS TABLE (member_id uuid, snap jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT p.user_id, jsonb_strip_nulls(jsonb_build_object(
           'text', nullif(left(p.content, 1000), ''),
           'photo', coalesce(nullif(p.thumbnail_url, ''), nullif(p.image_url, ''), nullif(p.image_urls[1], '')),
           'large', coalesce(nullif(p.image_url, ''), nullif(p.image_urls[1], '')),
           'photos', nullif(greatest(coalesce(array_length(p.image_urls, 1), 0), CASE WHEN coalesce(p.image_url, '') <> '' THEN 1 ELSE 0 END), 0),
           'video', CASE WHEN EXISTS (SELECT 1 FROM public.post_videos v WHERE v.post_id = p.id) THEN true END,
           'post_id', p.id, 'posted_at', p.created_at))
    FROM public.posts p WHERE p.id = _post;
$fn$;
REVOKE ALL ON FUNCTION public.report_post_snap(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.report_case_from(_source text, _row jsonb, _quiet boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _m uuid; _s jsonb := '{}'::jsonb; _ps jsonb; _k text; _t text; _id uuid; _post uuid; _text text;
  _at timestamptz := coalesce((_row ->> 'created_at')::timestamptz, now());
BEGIN
  IF _source = 'post_reports' THEN
    _k := 'post'; _id := (_row ->> 'post_id')::uuid; _t := 'post:' || _id;
    SELECT x.member_id, x.snap INTO _m, _s FROM public.report_post_snap(_id) x;
  ELSIF _source = 'comment_reports' THEN
    _k := 'comment';
    IF _row ->> 'post_comment_id' IS NOT NULL THEN
      _id := (_row ->> 'post_comment_id')::uuid; _t := 'post_comment:' || _id;
      SELECT c.user_id, c.content, c.post_id INTO _m, _text, _post FROM public.post_comments c WHERE c.id = _id;
      SELECT x.snap INTO _ps FROM public.report_post_snap(_post) x;
      _s := jsonb_strip_nulls(jsonb_build_object('text', left(_text, 2000), 'post_id', _post, 'photo', _ps -> 'photo'));
    ELSIF _row ->> 'ad_comment_id' IS NOT NULL THEN
      _id := (_row ->> 'ad_comment_id')::uuid; _t := 'ad_comment:' || _id;
      SELECT c.user_id, c.content INTO _m, _text FROM public.ad_creative_comments c WHERE c.id = _id;
      _s := jsonb_strip_nulls(jsonb_build_object('text', left(_text, 2000), 'on', 'an advertisement'));
    ELSIF _row ->> 'comment_id' IS NOT NULL THEN
      _id := (_row ->> 'comment_id')::uuid; _t := 'image_comment:' || _id;
      SELECT c.user_id, c.content, c.image_type INTO _m, _text, _k FROM public.image_comments c WHERE c.id = _id;
      _s := jsonb_strip_nulls(jsonb_build_object('text', left(_text, 2000), 'on', replace(_k, '_', ' '))); _k := 'comment';
    ELSE RETURN NULL; END IF;
  ELSIF _source = 'image_comments' THEN
    -- the word filter holds a photo comment back (is_flagged) without writing a report; one item per round
    _id := (_row ->> 'id')::uuid; _t := 'image_comment:' || _id;
    RETURN public.report_case_add('comment', _t, _id, (_row ->> 'user_id')::uuid,
      jsonb_strip_nulls(jsonb_build_object('text', left(_row ->> 'content', 2000), 'on', replace(_row ->> 'image_type', '_', ' '))), _source,
      _id || ':' || (SELECT count(*) FROM public.admin_report_cases c WHERE c.target = _t AND c.status = 'done'),
      NULL, 'ai_flag', _row ->> 'flag_reason', now(), _quiet);
  ELSIF _source = 'message_reports' THEN
    _k := 'chat'; _id := (_row ->> 'conversation_id')::uuid; _t := 'chat:' || _id; _m := (_row ->> 'reported_user_id')::uuid;
  ELSIF _source = 'mp_reports' THEN
    _k := 'shop'; _id := coalesce((_row ->> 'photo_id')::uuid, (_row ->> 'id')::uuid); _t := 'shop:' || _id;
    SELECT p.seller_id, jsonb_strip_nulls(jsonb_build_object('text', p.title)) INTO _m, _s FROM public.mp_photos p WHERE p.id = _id;
  ELSIF _source = 'member_reports' THEN
    _k := 'member'; _id := (_row ->> 'reported_user_id')::uuid; _t := 'member:' || _id; _m := _id;
    SELECT jsonb_strip_nulls(jsonb_build_object('photo', nullif(p.avatar_url, ''))) INTO _s FROM public.profiles p WHERE p.id = _id;
  ELSE RAISE EXCEPTION 'DESK-009: unknown source %', _source; END IF;
  RETURN public.report_case_add(_k, _t, _id, _m, coalesce(_s, '{}'::jsonb), _source, _row ->> 'id',
    coalesce(_row ->> 'reporter_id', _row ->> 'reporter')::uuid, coalesce(_row ->> 'reason', _row ->> 'kind'),
    coalesce(_row ->> 'details', _row ->> 'note'), _at, _quiet);
END
$fn$;
REVOKE ALL ON FUNCTION public.report_case_from(text, jsonb, boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.report_to_desk()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  BEGIN
    PERFORM public.report_case_from(TG_TABLE_NAME::text, to_jsonb(NEW));
  EXCEPTION WHEN OTHERS THEN
    -- a fault here never refuses the member's report, and the admin still hears of it
    RAISE WARNING 'report_to_desk: % % (%)', TG_TABLE_NAME, SQLERRM, SQLSTATE;
    BEGIN
      PERFORM public.admin_alert('report_fault', NULL, 'A report needs a look', 'A report was saved in ' || TG_TABLE_NAME || ' but did not reach the Reports desk (' || SQLSTATE || ').');
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'report_to_desk: the fault alert failed too (%)', SQLSTATE;
    END;
  END;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.report_to_desk() FROM PUBLIC, anon, authenticated;

-- one alert per case now; the old ones made one row per report
DROP TRIGGER IF EXISTS trg_admin_notify_post_report ON public.post_reports;
DROP TRIGGER IF EXISTS trg_admin_notify_comment_report ON public.comment_reports;
CREATE TRIGGER report_to_desk AFTER INSERT ON public.post_reports    FOR EACH ROW EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk AFTER INSERT ON public.comment_reports FOR EACH ROW EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk AFTER INSERT ON public.message_reports FOR EACH ROW EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk AFTER INSERT ON public.mp_reports      FOR EACH ROW EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk AFTER INSERT ON public.member_reports  FOR EACH ROW EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk_new AFTER INSERT ON public.image_comments
  FOR EACH ROW WHEN (NEW.is_flagged) EXECUTE FUNCTION public.report_to_desk();
CREATE TRIGGER report_to_desk_held AFTER UPDATE OF is_flagged ON public.image_comments
  FOR EACH ROW WHEN (NEW.is_flagged AND NOT OLD.is_flagged) EXECUTE FUNCTION public.report_to_desk();

-- chat and shop reports are decided on their own pages; the case closes with the last of them
CREATE FUNCTION public.report_closed_elsewhere()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _case uuid; _open integer;
BEGIN
  SELECT i.case_id INTO _case FROM public.admin_report_items i JOIN public.admin_report_cases c ON c.id = i.case_id AND c.status = 'open'
   WHERE i.source = TG_TABLE_NAME::text AND i.source_id = NEW.id::text;
  IF _case IS NULL THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'message_reports' THEN
    SELECT count(*) INTO _open FROM public.admin_report_items i JOIN public.message_reports r ON r.id::text = i.source_id
     WHERE i.case_id = _case AND i.source = 'message_reports' AND r.status = 'open';
  ELSE
    SELECT count(*) INTO _open FROM public.admin_report_items i JOIN public.mp_reports r ON r.id::text = i.source_id
     WHERE i.case_id = _case AND i.source = 'mp_reports' AND r.status IN ('new', 'in_review');
  END IF;
  IF _open = 0 THEN
    UPDATE public.admin_report_cases SET status = 'done', decision = 'elsewhere', decided_by = auth.uid(), decided_at = now(),
           decision_reason = CASE WHEN TG_TABLE_NAME = 'message_reports' THEN 'Handled in Messages' ELSE 'Handled in Marketplace' END
     WHERE id = _case;
    UPDATE public.admin_notifications SET is_read = true WHERE reference_id = _case AND NOT is_read;
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.report_closed_elsewhere() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER report_closed_elsewhere AFTER UPDATE OF status ON public.message_reports
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.report_closed_elsewhere();
CREATE TRIGGER report_closed_elsewhere AFTER UPDATE OF status ON public.mp_reports
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.report_closed_elsewhere();

-- ── 6 · other work that was silent ────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_work_alert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _n integer;
BEGIN
  IF TG_TABLE_NAME = 'mp_sellers' THEN
    IF NEW.status = 'pending' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'pending') THEN
      PERFORM public.admin_alert('shop_seller', NEW.user_id, 'New seller waiting', public.awd_name(NEW.user_id) || ' wants to sell photos.');
    END IF;
  ELSIF TG_TABLE_NAME = 'mp_photos' THEN
    IF NEW.status = 'review' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'review') THEN
      SELECT count(*) INTO _n FROM public.mp_photos p WHERE p.status = 'review';
      PERFORM public.admin_alert('shop_photo', NULL, 'Shop photos to check', _n || CASE WHEN _n = 1 THEN ' photo waits' ELSE ' photos wait' END || ' for your check.');
    END IF;
  ELSIF TG_TABLE_NAME = 'withdrawal_requests' THEN
    IF NEW.status = 'pending' THEN
      PERFORM public.admin_alert('withdrawal_request', NEW.id, 'New withdrawal to check', public.awd_name(NEW.user_id) || ' asked for a withdrawal.');
    END IF;
  ELSIF TG_TABLE_NAME = 'account_states' THEN
    IF NEW.state = 'deletion_requested' AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'deletion_requested') THEN
      PERFORM public.admin_alert('deletion_request', NEW.user_id, 'A member asked to be deleted', public.awd_name(NEW.user_id) || ' waits in Account Review.');
    END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'admin_work_alert: % % (%)', TG_TABLE_NAME, SQLERRM, SQLSTATE;   -- never stops the member's own action
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_work_alert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER admin_work_alert AFTER INSERT OR UPDATE OF status ON public.mp_sellers          FOR EACH ROW EXECUTE FUNCTION public.admin_work_alert();
CREATE TRIGGER admin_work_alert AFTER INSERT OR UPDATE OF status ON public.mp_photos           FOR EACH ROW EXECUTE FUNCTION public.admin_work_alert();
CREATE TRIGGER admin_work_alert AFTER INSERT                     ON public.withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.admin_work_alert();
CREATE TRIGGER admin_work_alert AFTER INSERT OR UPDATE OF state  ON public.account_states      FOR EACH ROW EXECUTE FUNCTION public.admin_work_alert();

-- ── 7 · a member reports a member ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.member_report(_member uuid, _reason text, _note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _me uuid := auth.uid();
BEGIN
  IF _me IS NULL THEN RAISE EXCEPTION 'MRP-001: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.account_can_act(_me) THEN RAISE EXCEPTION 'ACCOUNT_UNDER_REVIEW' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF _member IS NULL OR _member = _me OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _member) THEN
    RAISE EXCEPTION 'MRP-002: this member cannot be reported' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _reason IS NULL OR _reason NOT IN ('fake_account', 'stolen_photos', 'abuse', 'spam', 'other') THEN
    RAISE EXCEPTION 'MRP-003: choose a reason' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('member_report:' || _me::text, 0));
  IF EXISTS (SELECT 1 FROM public.member_reports r WHERE r.reporter_id = _me AND r.reported_user_id = _member AND r.created_at > now() - interval '7 days') THEN
    RETURN 'already';
  END IF;
  IF (SELECT count(*) FROM public.member_reports r WHERE r.reporter_id = _me AND r.created_at > now() - interval '1 day') >= 5 THEN
    RAISE EXCEPTION 'MRP-004: five reports a day' USING ERRCODE = 'program_limit_exceeded';
  END IF;
  INSERT INTO public.member_reports (reported_user_id, reporter_id, reason, details) VALUES (_member, _me, _reason, left(nullif(btrim(_note), ''), 500));
  RETURN 'sent';
END
$fn$;
REVOKE ALL ON FUNCTION public.member_report(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_report(uuid, text, text) TO authenticated;

-- ── 8 · the desk ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.awd_case_json(_c public.admin_report_cases)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT jsonb_build_object('id', _c.id, 'kind', _c.kind, 'target', _c.target, 'target_id', _c.target_id, 'snap', _c.snap, 'people', _c.people,
    'first_at', _c.first_at, 'last_at', _c.last_at, 'status', _c.status, 'decision', _c.decision, 'decision_reason', _c.decision_reason,
    'decided_at', _c.decided_at, 'decided_by', CASE WHEN _c.decided_by IS NOT NULL THEN public.awd_name(_c.decided_by) END,
    'member', (SELECT jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'Member'), 'handle', p.custom_url, 'avatar', p.avatar_url)
                 FROM public.profiles p WHERE p.id = _c.member_id),
    'reasons', (SELECT coalesce(jsonb_agg(jsonb_build_object('reason', x.reason, 'n', x.n) ORDER BY x.n DESC, x.reason), '[]'::jsonb)
                  FROM (SELECT i.reason, count(*) AS n FROM public.admin_report_items i WHERE i.case_id = _c.id GROUP BY i.reason) x),
    'exists', CASE split_part(_c.target, ':', 1)
                WHEN 'post' THEN EXISTS (SELECT 1 FROM public.posts t WHERE t.id = _c.target_id)
                WHEN 'post_comment' THEN EXISTS (SELECT 1 FROM public.post_comments t WHERE t.id = _c.target_id)
                WHEN 'image_comment' THEN EXISTS (SELECT 1 FROM public.image_comments t WHERE t.id = _c.target_id)
                WHEN 'ad_comment' THEN EXISTS (SELECT 1 FROM public.ad_creative_comments t WHERE t.id = _c.target_id)
                ELSE _c.member_id IS NOT NULL END,
    'hidden', (SELECT CASE WHEN h.automatic THEN 'auto' ELSE 'admin' END FROM public.post_hides h WHERE _c.kind = 'post' AND h.post_id = _c.target_id));
$fn$;
REVOKE ALL ON FUNCTION public.awd_case_json(public.admin_report_cases) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_report_cases_list(_status text DEFAULT 'open', _kind text DEFAULT NULL, _limit integer DEFAULT 30, _offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _rows jsonb; _counts jsonb; _total bigint;
BEGIN
  PERFORM public.awd_require_admin();
  SELECT count(*) INTO _total FROM public.admin_report_cases c WHERE c.status = _status AND (_kind IS NULL OR c.kind = _kind);
  SELECT coalesce(jsonb_agg(public.awd_case_json(z.c) ORDER BY z.rn), '[]'::jsonb) INTO _rows FROM (
    SELECT c, row_number() OVER (ORDER BY CASE WHEN c.status = 'open' THEN c.first_at END, c.decided_at DESC, c.id) AS rn
      FROM public.admin_report_cases c WHERE c.status = _status AND (_kind IS NULL OR c.kind = _kind)
     ORDER BY rn LIMIT least(greatest(coalesce(_limit, 30), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)) z;
  SELECT coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb) INTO _counts
    FROM (SELECT c.kind, count(*) AS n FROM public.admin_report_cases c WHERE c.status = 'open' GROUP BY c.kind) k;
  RETURN jsonb_build_object('rows', _rows, 'total', _total, 'open', _counts);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_report_cases_list(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_report_cases_list(text, text, integer, integer) TO authenticated;

CREATE FUNCTION public.admin_report_case(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _c public.admin_report_cases%ROWTYPE;
BEGIN
  PERFORM public.awd_require_admin();
  SELECT * INTO _c FROM public.admin_report_cases WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DESK-002: no such report' USING ERRCODE = 'no_data_found'; END IF;
  RETURN public.awd_case_json(_c) || jsonb_build_object(
    'reports', (SELECT coalesce(jsonb_agg(jsonb_build_object('by', CASE WHEN i.reporter_id IS NOT NULL THEN public.awd_name(i.reporter_id) END, 'by_id', i.reporter_id,
                         'reason', i.reason, 'details', i.details, 'at', i.created_at) ORDER BY i.created_at), '[]'::jsonb)
                  FROM (SELECT * FROM public.admin_report_items i0 WHERE i0.case_id = _id ORDER BY i0.created_at LIMIT 100) i),
    'past', jsonb_build_object(
      'warnings', (SELECT count(*) FROM public.admin_report_cases c WHERE c.member_id = _c.member_id AND c.decision = 'warn' AND c.id <> _id),
      'removed',  (SELECT count(*) FROM public.admin_report_cases c WHERE c.member_id = _c.member_id AND c.decision = 'remove' AND c.id <> _id),
      'cases',    (SELECT count(*) FROM public.admin_report_cases c WHERE c.member_id = _c.member_id AND c.id <> _id),
      'suspended', coalesce((SELECT p.is_suspended FROM public.profiles p WHERE p.id = _c.member_id), false)));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_report_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_report_case(uuid) TO authenticated;

CREATE FUNCTION public.admin_report_decide(_id uuid, _decision text, _reason text, _days integer DEFAULT NULL, _also_remove boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _me   uuid := public.awd_require_admin();
  _c    public.admin_report_cases%ROWTYPE;
  _why  text := left(btrim(coalesce(_reason, '')), 500);
  _t    text;
  _n    integer := 0;
  _vid  uuid;
  _gone boolean := false;
BEGIN
  SELECT * INTO _c FROM public.admin_report_cases WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DESK-002: no such report' USING ERRCODE = 'no_data_found'; END IF;
  IF _c.status <> 'open' THEN RAISE EXCEPTION 'DESK-003: already decided' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _c.kind IN ('chat', 'shop') THEN RAISE EXCEPTION 'DESK-004: decided on its own page' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _decision IS NULL OR _decision NOT IN ('keep', 'hide', 'warn', 'remove', 'suspend')
     OR (_decision = 'hide' AND _c.kind <> 'post') OR (_decision = 'remove' AND _c.kind = 'member') THEN
    RAISE EXCEPTION 'DESK-005: this decision does not fit' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_why) < 3 THEN RAISE EXCEPTION 'DESK-006: give a reason' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _decision IN ('warn', 'suspend') AND _c.member_id IS NULL THEN RAISE EXCEPTION 'DESK-007: this member is gone' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _decision = 'suspend' AND (_c.member_id = _me OR public.has_role(_c.member_id, 'admin'::public.app_role)) THEN
    RAISE EXCEPTION 'DESK-008: an admin cannot be suspended here' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _days IS NOT NULL AND _days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'DESK-005: 1 to 365 days' USING ERRCODE = 'invalid_parameter_value'; END IF;
  _t := split_part(_c.target, ':', 1);

  IF _decision = 'remove' OR (_decision = 'suspend' AND _also_remove AND _c.kind IN ('post', 'comment')) THEN
    IF _t = 'post' THEN
      SELECT v.video_id INTO _vid FROM public.post_videos v JOIN public.videos d ON d.id = v.video_id AND d.state = 'ready' WHERE v.post_id = _c.target_id;
      -- a video is taken down (gone for everyone at once, files held 30 days, its owner is told there); a photo post is deleted
      IF _vid IS NOT NULL THEN PERFORM public.video_takedown(_vid, _why, NULL);
      ELSE DELETE FROM public.posts WHERE id = _c.target_id; END IF;
    ELSIF _t = 'post_comment'  THEN DELETE FROM public.post_comments WHERE id = _c.target_id;
    ELSIF _t = 'image_comment' THEN DELETE FROM public.image_comments WHERE id = _c.target_id;
    ELSIF _t = 'ad_comment'    THEN DELETE FROM public.ad_creative_comments WHERE id = _c.target_id;
    END IF;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _vid IS NOT NULL THEN _n := 1; END IF;
    _gone := _n = 0;                                             -- it had been removed already: said, not hidden
    IF _n > 0 AND _vid IS NULL AND _c.member_id IS NOT NULL THEN
      PERFORM public.awd_tell(_c.member_id, 'content_removed', 'Your ' || _c.kind || ' was removed', 'It did not follow our Community Guidelines.');
    END IF;
  ELSIF _decision = 'hide' THEN
    IF NOT EXISTS (SELECT 1 FROM public.posts p WHERE p.id = _c.target_id) THEN RAISE EXCEPTION 'DESK-010: the post is gone' USING ERRCODE = 'no_data_found'; END IF;
    PERFORM public.post_hide_set(_c.target_id, true, false, _me);
    UPDATE public.post_hides SET automatic = false, hidden_by = _me WHERE post_id = _c.target_id;
  ELSIF _c.kind = 'post' THEN
    -- kept, warned or suspended without removing: a post the automatic rule had hidden comes back
    PERFORM public.post_hide_set(_c.target_id, false, false, _me);
  ELSIF _t = 'image_comment' THEN
    -- a photo comment the word filter held back is shown again
    UPDATE public.image_comments SET is_flagged = false, flag_reason = NULL WHERE id = _c.target_id AND is_flagged;
  END IF;

  IF _decision = 'warn' THEN
    PERFORM public.awd_tell(_c.member_id, 'admin_warning', 'A note from 50mm Retina World', _why);
  ELSIF _decision = 'suspend' THEN
    UPDATE public.profiles SET is_suspended = true, suspension_reason = _why,
           suspended_until = CASE WHEN _days IS NULL THEN NULL ELSE now() + make_interval(days => _days) END
     WHERE id = _c.member_id;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _n <> 1 THEN RAISE EXCEPTION 'DESK-007: this member is gone' USING ERRCODE = 'no_data_found'; END IF;
  END IF;

  UPDATE public.post_reports r SET status = 'reviewed', admin_action = _decision, reviewed_by = _me, updated_at = now()
    FROM public.admin_report_items i WHERE i.case_id = _id AND i.source = 'post_reports' AND r.id::text = i.source_id;
  UPDATE public.comment_reports r SET status = 'reviewed', admin_action = _decision, reviewed_by = _me, updated_at = now()
    FROM public.admin_report_items i WHERE i.case_id = _id AND i.source = 'comment_reports' AND r.id::text = i.source_id;
  UPDATE public.admin_notifications SET is_read = true WHERE reference_id = _id AND NOT is_read;
  UPDATE public.admin_report_cases SET status = 'done', decision = _decision, decision_reason = _why, decided_by = _me, decided_at = now() WHERE id = _id;

  PERFORM public.awd_tell(x.reporter_id, 'report_checked', 'Thank you for your report', 'We have checked it.')
    FROM (SELECT DISTINCT i.reporter_id FROM public.admin_report_items i WHERE i.case_id = _id AND i.reporter_id IS NOT NULL AND i.reporter_id <> _me) x;
  RETURN jsonb_build_object('decision', _decision, 'already_gone', _gone);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_report_decide(uuid, text, text, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_report_decide(uuid, text, text, integer, boolean) TO authenticated;

-- a hidden post or a suspension from the desk can be taken back; the history keeps both
CREATE FUNCTION public.admin_report_undo(_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _me uuid := public.awd_require_admin(); _c public.admin_report_cases%ROWTYPE;
BEGIN
  SELECT * INTO _c FROM public.admin_report_cases WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DESK-002: no such report' USING ERRCODE = 'no_data_found'; END IF;
  IF _c.decision = 'hide' THEN
    IF NOT public.post_hide_set(_c.target_id, false, false, _me) THEN RAISE EXCEPTION 'DESK-010: the post is gone or visible already' USING ERRCODE = 'no_data_found'; END IF;
  ELSIF _c.decision = 'suspend' THEN
    UPDATE public.profiles SET is_suspended = false, suspension_reason = NULL, suspended_until = NULL WHERE id = _c.member_id AND is_suspended;
    IF NOT FOUND THEN RAISE EXCEPTION 'DESK-007: this member is not suspended' USING ERRCODE = 'no_data_found'; END IF;
  ELSE RAISE EXCEPTION 'DESK-011: this decision cannot be taken back' USING ERRCODE = 'invalid_parameter_value'; END IF;
  UPDATE public.admin_report_cases SET decision = 'keep', decided_by = _me, decided_at = now(),
         decision_reason = left('Taken back (' || _c.decision || '): ' || coalesce(_c.decision_reason, ''), 500) WHERE id = _id;
  RETURN 'undone';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_report_undo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_report_undo(uuid) TO authenticated;

-- ── 9 · settings ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_alert_settings()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _me uuid := public.awd_require_admin(); _p record; _m record;
BEGIN
  SELECT * INTO _p FROM public.admin_alert_prefs WHERE user_id = _me;
  SELECT * INTO _m FROM public.moderation_settings;
  RETURN jsonb_build_object('groups', to_jsonb(coalesce(_p.groups, ARRAY['reports', 'chat', 'shop', 'money', 'tickets', 'members'])),
    'quiet_on', coalesce(_p.quiet_on, true), 'quiet_from', to_char(coalesce(_p.quiet_from, '22:30'::time), 'HH24:MI'),
    'quiet_to', to_char(coalesce(_p.quiet_to, '07:00'::time), 'HH24:MI'), 'auto_hide', _m.auto_hide, 'auto_hide_people', _m.auto_hide_people);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_alert_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_alert_settings() TO authenticated;

CREATE FUNCTION public.admin_alert_settings_save(_groups text[], _quiet_on boolean, _from time, _to time)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _me uuid := public.awd_require_admin();
BEGIN
  INSERT INTO public.admin_alert_prefs (user_id, groups, quiet_on, quiet_from, quiet_to)
  VALUES (_me, coalesce(_groups, '{}'), coalesce(_quiet_on, true), coalesce(_from, '22:30'), coalesce(_to, '07:00'))
  ON CONFLICT (user_id) DO UPDATE SET groups = EXCLUDED.groups, quiet_on = EXCLUDED.quiet_on, quiet_from = EXCLUDED.quiet_from,
    quiet_to = EXCLUDED.quiet_to, updated_at = now();
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_alert_settings_save(text[], boolean, time, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_alert_settings_save(text[], boolean, time, time) TO authenticated;

CREATE FUNCTION public.admin_auto_hide_save(_on boolean, _people integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _me uuid := public.awd_require_admin();
BEGIN
  UPDATE public.moderation_settings SET auto_hide = coalesce(_on, false), auto_hide_people = coalesce(_people, 5), updated_by = _me, updated_at = now() WHERE only_row;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_auto_hide_save(boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_auto_hide_save(boolean, integer) TO authenticated;

-- ── 10 · the numbers ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_work_counts()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE _out jsonb; _backup timestamptz;
BEGIN
  PERFORM public.awd_require_admin();
  SELECT nullif(s.value ->> 'timestamp', '')::timestamptz INTO _backup FROM public.site_settings s WHERE s.key = 'last_db_backup';
  -- tab = the admin menu it belongs to; warn = something is wrong, not a thing to decide
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', q.k, 'tab', q.tab, 'n', q.n, 'oldest', q.oldest, 'warn', q.warn) ORDER BY q.o), '[]'::jsonb) INTO _out FROM (
    SELECT 1 AS o, 'reports' AS k, 'reports' AS tab, count(*) AS n, min(first_at) AS oldest, false AS warn FROM public.admin_report_cases WHERE status = 'open'
    UNION ALL SELECT 2, 'tickets', 'support_tickets', count(*), min(updated_at), false FROM public.support_tickets WHERE status = 'open'
    UNION ALL SELECT 3, 'withdrawals', 'wallet', count(*), min(created_at), false FROM public.withdrawal_requests WHERE status = 'pending'
    UNION ALL SELECT 4, 'deposits', 'transactions', count(*), min(created_at), false FROM public.wallet_transactions WHERE type = 'deposit' AND status = 'pending'
    UNION ALL SELECT 5, 'sellers', 'marketplace', count(*), min(applied_at), false FROM public.mp_sellers WHERE status = 'pending'
    UNION ALL SELECT 6, 'shop_photos', 'marketplace', count(*), min(uploaded_at), false FROM public.mp_photos WHERE status = 'review'
    UNION ALL SELECT 7, 'copied_photos', 'marketplace', count(*), min(created_at), false FROM public.mp_theft_flags WHERE status = 'open'
    UNION ALL SELECT 8, 'entries', 'entries', count(*), min(created_at), false FROM public.competition_entries WHERE status = 'submitted'
    UNION ALL SELECT 9, 'applications', 'applications', count(*), min(created_at), false FROM public.role_applications WHERE status = 'pending'
    UNION ALL SELECT 10, 'deletions', 'account_reviews', count(*), min(deletion_requested_at), false FROM public.account_states WHERE state = 'deletion_requested'
    UNION ALL SELECT 11, 'account_reviews', 'account_reviews', count(*), min(set_at), false FROM public.account_states WHERE state = 'under_review'
    UNION ALL SELECT 12, 'held_messages', 'messages', count(*), min(created_at), false FROM public.messages WHERE status = 'held'
    UNION ALL SELECT 13, 'referrals', 'referrals', count(*), min(created_at), false FROM public.referrals WHERE status = 'pending'
    UNION ALL SELECT 14, 'jobs', 'jobs', count(*), min(finished_at), true FROM public.jobs WHERE status = 'failed' AND finished_at > now() - interval '7 days'
    UNION ALL SELECT 15, 'backup', 'database', CASE WHEN _backup IS NULL OR _backup < now() - interval '30 days' THEN 1 ELSE 0 END, _backup, true
    UNION ALL SELECT 16, 'alerts', 'admin_notifications', count(*), min(created_at), false FROM public.admin_notifications WHERE NOT is_read
  ) q WHERE q.n > 0;
  RETURN _out;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_work_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_work_counts() TO authenticated;

-- ── 11 · numbers move by themselves; reports that wait today come along ───────────────────────────────────────
DO $live$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_notifications;    -- its row rule lets only admins read
  END IF;
END
$live$;

DO $fill$
DECLARE _r record; _n integer := 0;
BEGIN
  FOR _r IN SELECT 'post_reports' AS s, to_jsonb(r) AS j, r.created_at FROM public.post_reports r WHERE r.status = 'pending'
      UNION ALL SELECT 'comment_reports', to_jsonb(r), r.created_at FROM public.comment_reports r WHERE r.status = 'pending'
      UNION ALL SELECT 'message_reports', to_jsonb(r), r.created_at FROM public.message_reports r WHERE r.status = 'open'
      UNION ALL SELECT 'mp_reports', to_jsonb(r), r.created_at FROM public.mp_reports r WHERE r.status IN ('new', 'in_review')
      UNION ALL SELECT 'image_comments', to_jsonb(r), r.created_at FROM public.image_comments r WHERE r.is_flagged
      ORDER BY 3 LOOP
    PERFORM public.report_case_from(_r.s, _r.j, true);
    _n := _n + 1;
  END LOOP;
  RAISE NOTICE '8130: % waiting report(s) brought to the desk', _n;
END
$fill$;

COMMIT;
