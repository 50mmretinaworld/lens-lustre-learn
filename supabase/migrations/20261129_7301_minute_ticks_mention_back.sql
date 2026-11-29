-- ═══════════════════════════════════════════════════════════════════════════
-- 20261129_7301 · PUT THE @MENTION-GROUPS TICK BACK (fix of 20261129_7300).
--
-- WHAT WENT WRONG: 7300 looked for public.mention_groups_tick() with NO
-- argument. The real function is mention_groups_tick(_batch integer DEFAULT
-- 1000) — `SELECT public.mention_groups_tick();` works through the default —
-- so 7300 wrongly called the job "dead" and removed it, on staging and on
-- production (production apply run 46283389287). Since then the @all /
-- @followers fan-out has waited in public.mention_group_jobs; nothing is lost,
-- this tick works the queue off (1000 per run).
--
-- WHAT THIS DOES: rewrites public.minute_ticks() with the ticks it already runs
-- on this lane (read from its own "Ticks:" line) PLUS the mention tick, called
-- exactly as the old job called it, placed before the post drain. The function
-- check now uses the real signature, mention_groups_tick(integer).
-- No cron change: process-post-jobs already runs minute_ticks() once a minute.
--
-- Rollback: supabase/rollback/20261129_7301_minute_ticks_mention_back_ROLLBACK.sql
--           (minute_ticks() without the mention tick; 7300's own rollback then
--           restores mention-groups-tick as a job, because the Ticks line names it).
-- PROBE:    supabase/migrations/PROBE_20261129_7301_minute_ticks_mention_back.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $build$
DECLARE
  _merged text;
  _ticks text[] := ARRAY[]::text[];
  _calls text := '';
  t record;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  IF to_regprocedure('public.minute_ticks()') IS NULL THEN
    RAISE EXCEPTION 'MT-7301-PRE-001: 20261129_7300 is not applied on this lane (no minute_ticks())';
  END IF;
  IF to_regprocedure('public.mention_groups_tick(integer)') IS NULL THEN
    RAISE EXCEPTION 'MT-7301-PRE-002: public.mention_groups_tick(integer) is missing on this lane — nothing to put back';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mention-groups-tick') THEN
    RAISE EXCEPTION 'MT-7301-PRE-003: mention-groups-tick is scheduled again already — would run twice';
  END IF;
  _merged := coalesce(substring(pg_get_functiondef('public.minute_ticks()'::regprocedure) FROM 'Ticks: ([^\n]*)'), '');
  IF _merged !~ '\mprocess-post-jobs\M' THEN
    RAISE EXCEPTION 'MT-7301-PRE-004: minute_ticks() does not read as 7300 wrote it (Ticks: %)', _merged;
  END IF;

  FOR t IN SELECT * FROM (VALUES
      (1, 'process-email-queue',     'PERFORM public.email_queue_tick();'),
      (2, 'publish-scheduled-posts', 'PERFORM public.publish_scheduled_posts_tick();'),
      (3, 'mention-groups-tick',     'PERFORM public.mention_groups_tick();'),
      (4, 'process-post-jobs',       'PERFORM public.drain_post_jobs(100, interval ''20 seconds'');')
    ) AS v(ord, job, call) ORDER BY ord
  LOOP
    IF t.job = 'mention-groups-tick' OR _merged ~ ('\m' || t.job || '\M') THEN
      _ticks := _ticks || t.job;
      _calls := _calls || format(E'  BEGIN\n    %s\n  EXCEPTION WHEN OTHERS THEN\n    _failed := _failed || jsonb_build_object(%L, SQLSTATE || '' '' || left(SQLERRM, 200));\n  END;\n',
                                 t.call, t.job);
    END IF;
  END LOOP;

  EXECUTE format($f$
CREATE OR REPLACE FUNCTION public.minute_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
-- Written by 20261129_7300, mention tick put back by 20261129_7301, for this lane. Ticks: %s
DECLARE
  _t0 timestamptz := clock_timestamp();
  _failed jsonb := '{}'::jsonb;
BEGIN
%s
  BEGIN
    PERFORM public.ops_alarm_set('cron:minute-ticks', _failed <> '{}'::jsonb,
      format('%%s of the every-minute background ticks failed', (SELECT count(*) FROM jsonb_object_keys(_failed))),
      _failed);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'minute_ticks: alarm could not be written: %%', SQLERRM;
  END;
  RETURN jsonb_build_object('failed', _failed, 'ms', round(extract(epoch FROM clock_timestamp() - _t0) * 1000));
END
$fn$;$f$, array_to_string(_ticks, ', '), _calls);

  RAISE NOTICE 'MT-7301: minute_ticks() on lane % now runs: %', current_setting('p32.lane'), array_to_string(_ticks, ', ');
END
$build$;

REVOKE ALL ON FUNCTION public.minute_ticks() FROM PUBLIC, anon, authenticated;

DO $post$
DECLARE _def text := pg_get_functiondef('public.minute_ticks()'::regprocedure);
BEGIN
  IF _def !~ 'mention_groups_tick\(\)' THEN
    RAISE EXCEPTION 'MT-7301-POST-001: minute_ticks() does not call the mention tick';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND command = 'SELECT public.minute_ticks();') <> 1 THEN
    RAISE EXCEPTION 'MT-7301-POST-002: process-post-jobs no longer runs minute_ticks()';
  END IF;
  IF has_function_privilege('anon', 'public.minute_ticks()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.minute_ticks()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MT-7301-POST-003: minute_ticks must not be callable by anon/authenticated';
  END IF;
  RAISE NOTICE 'MT-7301-POST: rows in public.mention_group_jobs right now: %',
    (SELECT count(*) FROM public.mention_group_jobs);
END
$post$;

COMMIT;
