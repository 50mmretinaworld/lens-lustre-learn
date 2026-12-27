-- 20261227_8131 · ADMIN ALERTS: TWO CORRECTIONS TO 8130 (seen on the staging screens, 27 Dec 2026).
-- Lanes: staging, production.  Needs 20261227_8130.
--   1. "4 people reported a comment" counted the automatic check as a person. The alert now counts members only.
--   2. Alerts from before 8130 name no case of the desk, so a press on them opens no report, and what still waits is
--      on the desk already (8130 brought it over). They are marked read; none is deleted.
-- Rollback: supabase/rollback/20261227_8131_admin_alert_words_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261227_8131_admin_alert_words.sql

BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regclass('public.admin_report_cases') IS NULL THEN RAISE EXCEPTION 'DESK-8131-PRE-001: 20261227_8130 is not applied'; END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.report_case_add(_kind text, _target text, _target_id uuid, _member uuid, _snap jsonb, _source text,
  _source_id text, _reporter uuid, _reason text, _details text, _at timestamptz, _quiet boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  _case    uuid;
  _people  integer;
  _members integer;                                             -- _people without the automatic check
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
  _members := _people - CASE WHEN EXISTS (SELECT 1 FROM public.admin_report_items i WHERE i.case_id = _case AND i.reporter_id IS NULL
                                            AND i.reason = 'Flagged by the automatic check') THEN 1 ELSE 0 END;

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
      CASE WHEN _members <= 1 THEN 'New report: ' || _what ELSE _members || ' people reported a ' || _what END,
      left(initcap(left(_what, 1)) || substr(_what, 2) || CASE WHEN _member IS NOT NULL THEN CASE WHEN _kind = 'member' THEN ': ' ELSE ' by ' END || public.awd_name(_member) ELSE '' END
           || '. ' || initcap(left(_why, 1)) || substr(_why, 2) || '.', 300));
    IF _members IN (3, 10, 25) THEN PERFORM public.admin_alert_push(_alert, _case::text || ':' || _members); END IF;
  END IF;
  RETURN _case;
END
$fn$;
REVOKE ALL ON FUNCTION public.report_case_add(text, text, uuid, uuid, jsonb, text, text, uuid, text, text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;

DO $old$
DECLARE _n integer;
BEGIN
  UPDATE public.admin_notifications n SET is_read = true
   WHERE NOT n.is_read AND n.type IN ('post_report', 'comment_report')
     AND NOT EXISTS (SELECT 1 FROM public.admin_report_cases c WHERE c.id = n.reference_id);
  GET DIAGNOSTICS _n = ROW_COUNT;
  RAISE NOTICE '8131: % old report alert(s) marked read', _n;
END
$old$;

COMMIT;
