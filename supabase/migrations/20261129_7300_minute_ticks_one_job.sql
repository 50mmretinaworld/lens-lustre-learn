-- ═══════════════════════════════════════════════════════════════════════════
-- 20261129_7300 · FOUR EVERY-MINUTE JOBS BECOME ONE (item 25, speed step 6;
-- Owner "go" 29 Nov 2026).
--
-- MEASURED (production, read-only): five cron jobs start every minute, each in
-- its own database process: process-email-queue, publish-scheduled-posts,
-- process-post-jobs, mention-groups-tick and the job engine. On 27 Nov 12:12
-- IST the database ran out of room and each of them failed to START 7 times
-- ("job startup timeout"); the database memory is full today (Supabase Reports,
-- swap ~0.55 GB, memory commitment SEVERE). Their start/finish lines are ~60%
-- of the database's own log (log data is over the free 1 GB).
--
-- WHAT CHANGES: one function, public.minute_ticks(), runs the same four ticks
-- one after another, each in its own sub-transaction, so one failing never
-- stops the others. It runs under the existing allow-listed job name
-- 'process-post-jobs' (J4 ratchet: no new job name; the list only shrinks).
-- The other three jobs are removed. The job engine (job-engine-tick) is not
-- touched. 5 process starts a minute become 2.
-- The order puts the time-bounded post drain (≤ 20 s) last, so mail, scheduled
-- posts and @mention groups go out first, exactly as often as before.
-- A tick that fails raises the ops alarm 'cron:minute-ticks' (admin alarms),
-- because the cron run itself now reports success.
--
-- Rollback: supabase/rollback/20261129_7300_minute_ticks_one_job_ROLLBACK.sql
--           (the four original jobs, exactly as they were).
-- PROBE:    supabase/migrations/PROBE_20261129_7300_minute_ticks_one_job.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $pre$
DECLARE
  _missing text := '';
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  IF to_regprocedure('public.email_queue_tick()') IS NULL THEN _missing := _missing || ' email_queue_tick()'; END IF;
  IF to_regprocedure('public.publish_scheduled_posts_tick()') IS NULL THEN _missing := _missing || ' publish_scheduled_posts_tick()'; END IF;
  IF to_regprocedure('public.mention_groups_tick()') IS NULL THEN _missing := _missing || ' mention_groups_tick()'; END IF;
  IF to_regprocedure('public.drain_post_jobs(integer, interval)') IS NULL THEN _missing := _missing || ' drain_post_jobs(integer, interval)'; END IF;
  IF to_regprocedure('public.ops_alarm_set(text, boolean, text, jsonb)') IS NULL THEN _missing := _missing || ' ops_alarm_set'; END IF;
  IF _missing <> '' THEN
    RAISE EXCEPTION 'MT-7300-PRE-001: function(s) missing on this lane:%', _missing;
  END IF;
  -- The four jobs must be exactly what git says, active, once a minute — otherwise this lane runs something
  -- else and merging would change what it does (e.g. start sending mail where it never ran).
  IF (SELECT count(*) FROM cron.job WHERE active AND schedule = '* * * * *' AND (
        (jobname = 'process-email-queue'     AND command ~* 'email_queue_tick\(\)')
     OR (jobname = 'publish-scheduled-posts' AND command ~* 'publish_scheduled_posts_tick\(\)')
     OR (jobname = 'mention-groups-tick'     AND command ~* 'mention_groups_tick\(\)')
     OR (jobname = 'process-post-jobs'       AND command ~* 'drain_post_jobs\(100, *interval ''20 seconds''\)'))) <> 4 THEN
    RAISE EXCEPTION 'MT-7300-PRE-002: the four every-minute jobs are not as expected on this lane: %',
      (SELECT string_agg(jobname || ' [' || schedule || ', active=' || active || '] ' || left(regexp_replace(command, '\s+', ' ', 'g'), 80), '; ')
         FROM cron.job WHERE jobname IN ('process-email-queue', 'publish-scheduled-posts', 'mention-groups-tick', 'process-post-jobs'));
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.minute_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
  _t0 timestamptz := clock_timestamp();
  _failed jsonb := '{}'::jsonb;
BEGIN
  BEGIN
    PERFORM public.email_queue_tick();
  EXCEPTION WHEN OTHERS THEN
    _failed := _failed || jsonb_build_object('email_queue_tick', SQLSTATE || ' ' || left(SQLERRM, 200));
  END;
  BEGIN
    PERFORM public.publish_scheduled_posts_tick();
  EXCEPTION WHEN OTHERS THEN
    _failed := _failed || jsonb_build_object('publish_scheduled_posts_tick', SQLSTATE || ' ' || left(SQLERRM, 200));
  END;
  BEGIN
    PERFORM public.mention_groups_tick();
  EXCEPTION WHEN OTHERS THEN
    _failed := _failed || jsonb_build_object('mention_groups_tick', SQLSTATE || ' ' || left(SQLERRM, 200));
  END;
  -- last: bounded by its own 20-second budget
  BEGIN
    PERFORM public.drain_post_jobs(100, interval '20 seconds');
  EXCEPTION WHEN OTHERS THEN
    _failed := _failed || jsonb_build_object('drain_post_jobs', SQLSTATE || ' ' || left(SQLERRM, 200));
  END;

  BEGIN
    PERFORM public.ops_alarm_set('cron:minute-ticks', _failed <> '{}'::jsonb,
      format('%s of the every-minute background ticks failed', (SELECT count(*) FROM jsonb_object_keys(_failed))),
      _failed);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'minute_ticks: alarm could not be written: %', SQLERRM;
  END;

  RETURN jsonb_build_object('failed', _failed, 'ms', round(extract(epoch FROM clock_timestamp() - _t0) * 1000));
END
$fn$;
REVOKE ALL ON FUNCTION public.minute_ticks() FROM PUBLIC, anon, authenticated;

-- one job instead of four (cron.schedule with an existing name updates that job)
SELECT cron.schedule('process-post-jobs', '* * * * *', 'SELECT public.minute_ticks();');
SELECT cron.unschedule('process-email-queue');
SELECT cron.unschedule('publish-scheduled-posts');
SELECT cron.unschedule('mention-groups-tick');

DO $post$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'process-post-jobs' AND active AND schedule = '* * * * *'
        AND command = 'SELECT public.minute_ticks();') <> 1 THEN
    RAISE EXCEPTION 'MT-7300-POST-001: process-post-jobs does not run minute_ticks once a minute';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname IN ('process-email-queue', 'publish-scheduled-posts', 'mention-groups-tick')) THEN
    RAISE EXCEPTION 'MT-7300-POST-002: an old every-minute job is still scheduled';
  END IF;
  IF has_function_privilege('anon', 'public.minute_ticks()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.minute_ticks()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MT-7300-POST-003: minute_ticks must not be callable by anon/authenticated';
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE schedule = '* * * * *' AND active) <> 2 THEN
    RAISE NOTICE 'MT-7300-POST-004 (note): % every-minute jobs are active (expected 2: process-post-jobs + job-engine-tick)',
      (SELECT count(*) FROM cron.job WHERE schedule = '* * * * *' AND active);
  END IF;
END
$post$;

COMMIT;
