-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261226_8100 · PHOTO MARKETPLACE — the database starts the preview job (Owner 26 Dec 2026, question box:
-- "Our database starts it").
-- Lanes: staging, production.  Needs 8010 (photos), 8070 (theft scan), the job engine (J1/J3b/J3c) and 7710 (cron_tasks).
--
-- WHY: market-preview.yml had only GitHub's own timer. GitHub starts it hours late (measured 25–26 Dec: a job set for
-- every 10 minutes started twice in 8 hours), so a new photo waited hours for its preview and the hourly theft scan,
-- tied to minutes 00–09, was mostly skipped.
--
-- WHAT: one background task 'market-preview-wake' (every 5 minutes, through the job engine — J4) runs
-- public.mp_preview_wake(). When a photo waits, or the hourly theft scan is due and something is on sale, it asks GitHub
-- to start the job. The timer in the workflow stays as the slow fallback.
--
-- THE KEY IS WEAK ON PURPOSE: it creates a GitHub *deployment* of the lane's branch with task 'market-preview'; the
-- workflow listens to that event. It needs a fine-grained GitHub key with ONE permission (Deployments: read and write)
-- on this one repository. A key allowed to dispatch workflows could also start apply-migration.yml or a function deploy,
-- so that kind is never asked for, and classic keys (ghp_…) are refused here.
-- The key is stored in the vault only ('market:preview-wake-key'), is written by an admin and is never read back.
--
-- ALARMS (ops_alarms → e-mail): 'market:preview-wake' GitHub refused or did not answer the last start;
-- 'market:preview-late' a photo has waited over 60 minutes for its preview.
--
-- Without a key nothing is sent (the lane behaves exactly as before).
-- Rollback: supabase/rollback/20261226_8100_marketplace_preview_wake_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261226_8100_marketplace_preview_wake.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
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
BEGIN
  IF to_regprocedure('public.mp_preview_pending()') IS NULL OR to_regprocedure('public.mp_scan_claim(integer)') IS NULL THEN
    RAISE EXCEPTION 'MP-8100-PRE-001: 8010 / 8070 (photos, theft scan) are not applied';
  END IF;
  IF to_regclass('public.cron_tasks') IS NULL OR to_regprocedure('public.cron_run(text)') IS NULL
     OR to_regprocedure('public.job_start(bigint)') IS NULL THEN
    RAISE EXCEPTION 'MP-8100-PRE-002: the job engine (J3c) or cron_tasks (7710) is missing';
  END IF;
  IF (SELECT count(*) FROM public.system_flags WHERE key IN ('job_engine', 'job_engine_cron_http') AND value) <> 2 THEN
    RAISE EXCEPTION 'MP-8100-PRE-003: the job engine switches are not ON on this lane';
  END IF;
  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'MP-8100-PRE-004: net.http_post or the vault is missing';
  END IF;
  IF to_regclass('public.mp_preview_wake_state') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8100-PRE-005: already applied — roll back first';
  END IF;
END
$pre$;

-- 1 · one row of state ───────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_preview_wake_state (
  id              boolean     PRIMARY KEY DEFAULT true CHECK (id),
  branch          text        NOT NULL CHECK (branch IN ('main', 'staging')),
  key_set_at      timestamptz,
  last_wake_at    timestamptz,
  last_scan_at    timestamptz,
  last_reason     text        CHECK (last_reason IS NULL OR last_reason IN ('photo', 'scan', 'admin')),
  last_request_id bigint,
  last_ok_at      timestamptz,
  last_error      text
);
-- P28: mp_preview_wake_state · exactly 1 row · primary key only; reviewed 2026-12-26.
COMMENT ON TABLE public.mp_preview_wake_state IS
  'Photo Marketplace (20261226_8100): when the database last started the GitHub preview job, and what GitHub answered. No client access; admins read it through admin_mp_preview_wake_status().';
ALTER TABLE public.mp_preview_wake_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_preview_wake_state FROM PUBLIC, anon, authenticated;
INSERT INTO public.mp_preview_wake_state (branch)
VALUES (CASE current_setting('p32.lane') WHEN 'production' THEN 'main' ELSE 'staging' END);

-- 2 · decide and send ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_preview_wake_run(_by_admin boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _s      public.mp_preview_wake_state;
  _r      record;
  _key    text;
  _oldest timestamptz;
  _photo  boolean;
  _scan   boolean;
  _why    text;
  _gap    interval;
BEGIN
  SELECT * INTO _s FROM public.mp_preview_wake_state WHERE id FOR UPDATE;

  -- what GitHub answered to the last start
  IF _s.last_request_id IS NOT NULL THEN
    SELECT status_code, timed_out, error_msg INTO _r FROM net._http_response WHERE id = _s.last_request_id;
    IF FOUND THEN
      IF _r.status_code BETWEEN 200 AND 299 THEN
        _s.last_ok_at := _s.last_wake_at; _s.last_error := NULL;
      ELSE
        _s.last_error := CASE WHEN _r.status_code IS NOT NULL THEN 'GitHub answered ' || _r.status_code
                              WHEN _r.timed_out THEN 'GitHub did not answer in time'
                              ELSE 'GitHub could not be reached' END;
      END IF;
      _s.last_request_id := NULL;
    ELSIF _s.last_wake_at < now() - interval '10 minutes' THEN
      _s.last_error := 'no answer from GitHub was recorded'; _s.last_request_id := NULL;
    END IF;
    UPDATE public.mp_preview_wake_state
       SET last_ok_at = _s.last_ok_at, last_error = _s.last_error, last_request_id = _s.last_request_id WHERE id;
  END IF;

  SELECT min(coalesce(p.uploaded_at, p.created_at)) INTO _oldest
    FROM public.mp_photos p WHERE p.status IN ('queued', 'processing');
  PERFORM public.ops_alarm_set('market:preview-late', coalesce(_oldest < now() - interval '60 minutes', false),
    'A marketplace photo has waited over 60 minutes for its preview', jsonb_build_object('waiting_since', _oldest));

  SELECT decrypted_secret INTO _key FROM vault.decrypted_secrets WHERE name = 'market:preview-wake-key';
  PERFORM public.ops_alarm_set('market:preview-wake', _key IS NOT NULL AND _s.last_error IS NOT NULL,
    'The database could not start the marketplace preview job on GitHub', jsonb_build_object('error', _s.last_error));
  IF _key IS NULL THEN RETURN 'no key'; END IF;

  _photo := public.mp_preview_pending();
  -- hourly, and only while something is on sale: with nothing on sale there is nothing to compare with
  _scan := coalesce(_s.last_scan_at < now() - interval '55 minutes', true)
           AND EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.status = 'live');
  IF NOT (_photo OR _scan OR _by_admin) THEN RETURN 'nothing to do'; END IF;

  -- never flood GitHub: 4 minutes between starts; 30 when a photo is stuck for 2 hours (the alarm is out by then)
  _gap := CASE WHEN _by_admin THEN interval '1 minute'
               WHEN _oldest < now() - interval '2 hours' THEN interval '30 minutes'
               ELSE interval '4 minutes' END;
  IF _s.last_wake_at > now() - _gap THEN RETURN 'started a moment ago'; END IF;

  _why := CASE WHEN _by_admin THEN 'admin' WHEN _photo THEN 'photo' ELSE 'scan' END;
  _s.last_request_id := net.http_post(
    url := 'https://api.github.com/repos/50mmretinaworld/lens-lustre-learn/deployments',
    body := jsonb_build_object(
      'ref', _s.branch, 'task', 'market-preview', 'environment', 'market-preview-' || _s.branch,
      'auto_merge', false, 'required_contexts', '[]'::jsonb, 'transient_environment', true,
      'description', 'marketplace previews', 'payload', jsonb_build_object('scan', _scan)),
    params := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || _key, 'Accept', 'application/vnd.github+json',
                                  'Content-Type', 'application/json', 'User-Agent', 'market-preview-wake',
                                  'X-GitHub-Api-Version', '2022-11-28'),
    timeout_milliseconds := 20000);
  UPDATE public.mp_preview_wake_state
     SET last_wake_at = now(), last_reason = _why, last_request_id = _s.last_request_id,
         last_scan_at = CASE WHEN _scan THEN now() ELSE last_scan_at END
   WHERE id;
  RETURN 'started';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_wake_run(boolean) FROM PUBLIC, anon, authenticated;

-- 3 · the job engine's handler ───────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_preview_wake(_payload jsonb)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $fn$ SELECT public.mp_preview_wake_run(false) $fn$;
REVOKE ALL ON FUNCTION public.mp_preview_wake(jsonb) FROM PUBLIC, anon, authenticated;

-- 4 · admin: status, key, start now ──────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_preview_wake_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
            'key_set', EXISTS (SELECT 1 FROM vault.secrets v WHERE v.name = 'market:preview-wake-key'),
            'key_set_at', s.key_set_at, 'last_wake_at', s.last_wake_at, 'last_ok_at', s.last_ok_at,
            'last_scan_at', s.last_scan_at, 'last_error', s.last_error,
            'waiting', (SELECT count(*) FROM public.mp_photos p WHERE p.status IN ('queued', 'processing')))
            FROM public.mp_preview_wake_state s WHERE s.id);
END
$fn$;

CREATE FUNCTION public.admin_mp_preview_key_set(_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _k   text := btrim(coalesce(_key, ''), E' \t\r\n');
  _id  uuid;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _k <> '' AND _k !~ '^github_pat_[A-Za-z0-9_]{40,240}$' THEN
    RAISE EXCEPTION 'MP-WAKE-001: this is not a fine-grained GitHub key (it starts with github_pat_)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM 1 FROM public.mp_preview_wake_state WHERE id FOR UPDATE;
  SELECT id INTO _id FROM vault.secrets WHERE name = 'market:preview-wake-key';
  IF _k = '' THEN
    DELETE FROM vault.secrets WHERE name = 'market:preview-wake-key';
  ELSIF _id IS NULL THEN
    PERFORM vault.create_secret(_k, 'market:preview-wake-key', '20261226_8100 · GitHub key, Deployments only: starts market-preview.yml');
  ELSE
    PERFORM vault.update_secret(_id, _k);
  END IF;
  UPDATE public.mp_preview_wake_state
     SET key_set_at = CASE WHEN _k = '' THEN NULL ELSE now() END, last_error = NULL, last_request_id = NULL WHERE id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _k = '' THEN 'preview_key_removed' ELSE 'preview_key_saved' END, NULL, '{}'::jsonb);
  RETURN public.admin_mp_preview_wake_status();
END
$fn$;

CREATE FUNCTION public.admin_mp_preview_start()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.mp_preview_wake_run(true);
END
$fn$;

REVOKE ALL ON FUNCTION public.admin_mp_preview_wake_status()   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_mp_preview_key_set(text)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_mp_preview_start()         FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_preview_wake_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mp_preview_key_set(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mp_preview_start()       TO authenticated;

-- 5 · every 5 minutes, through the job engine (J4) ───────────────────────────────────────────────────────────────────
INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.market-preview-wake', 'sql:public.mp_preview_wake', 1, ARRAY[60], 30, 1,
        '20261226_8100: start the GitHub preview job when a marketplace photo waits; 1 try, the next run is 5 minutes later');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('market-preview-wake', 10, '3-59/5 * * * *', 'SELECT public.cron_run(''market-preview-wake'');',
        public.cron_next_due('3-59/5 * * * *', now()));

COMMIT;
