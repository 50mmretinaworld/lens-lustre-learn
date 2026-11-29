-- ═══════════════════════════════════════════════════════════════════════════
-- 20261129_7300 · THE EVERY-MINUTE JOBS BECOME ONE (item 25, speed step 6;
-- Owner "go" 29 Nov 2026).
--
-- MEASURED (production, read-only): five cron jobs start every minute, each in
-- its own database process: process-email-queue, publish-scheduled-posts,
-- process-post-jobs, mention-groups-tick and the job engine. On 27 Nov 12:12
-- IST the database ran out of room and each of them failed to START 7 times
-- ("job startup timeout"); the database memory is full today (Supabase Reports,
-- swap ~0.55 GB, memory commitment SEVERE). Their start/finish lines are most
-- of the database's own log (log data is over the free 1 GB).
--
-- WHAT CHANGES: one function, public.minute_ticks(), runs the same ticks one
-- after another, each in its own sub-transaction, so one failing never stops
-- the others. It runs under the existing allow-listed job name
-- 'process-post-jobs' (J4 ratchet: no new job name; the list only shrinks).
-- The other jobs are removed. The job engine (job-engine-tick) is not touched.
-- On production 5 process starts a minute become 2.
--
-- EACH LANE KEEPS EXACTLY WHAT IT RAN. A lane runs a tick today only when its
-- every-minute job is scheduled as git says and its function exists (staging,
-- 29 Nov: no @mention groups at all, and email_queue_tick() without the
-- production-only process-email-queue job). minute_ticks() is written per lane
-- to call exactly those ticks — nothing starts running that did not run before.
-- A job that is scheduled but not as git says refuses the whole apply.
-- The post drain (≤ 20 s budget) runs last, so mail, scheduled posts and
-- @mention groups go out first, exactly as often as before.
-- A tick that fails raises the ops alarm 'cron:minute-ticks' (admin alarms),
-- because the cron run itself now reports success.
--
-- Rollback: supabase/rollback/20261129_7300_minute_ticks_one_job_ROLLBACK.sql
--           (the jobs this lane ran, exactly as they were).
-- PROBE:    supabase/migrations/PROBE_20261129_7300_minute_ticks_one_job.sql
-- ═══════════════════════════════════════════════════════════════════════════
BEGIN;

DO $build$
DECLARE
  -- job name, tick function (signature), how it was called, the command it had
  t record;
  _calls text := '';
  _ticks text[] := ARRAY[]::text[];
  _dead text[] := ARRAY[]::text[];
  _fn_ok boolean;
  _job_ok boolean;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane is not asserted. Dispatch apply-migration.yml.';
  END IF;
  IF to_regprocedure('public.ops_alarm_set(text, boolean, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MT-7300-PRE-001: public.ops_alarm_set is missing on this lane';
  END IF;

  FOR t IN SELECT * FROM (VALUES
      (1, 'process-email-queue',     'public.email_queue_tick()',                  'PERFORM public.email_queue_tick();',                          'email_queue_tick\(\)'),
      (2, 'publish-scheduled-posts', 'public.publish_scheduled_posts_tick()',      'PERFORM public.publish_scheduled_posts_tick();',              'publish_scheduled_posts_tick\(\)'),
      (3, 'mention-groups-tick',     'public.mention_groups_tick()',               'PERFORM public.mention_groups_tick();',                       'mention_groups_tick\(\)'),
      (4, 'process-post-jobs',       'public.drain_post_jobs(integer, interval)',  'PERFORM public.drain_post_jobs(100, interval ''20 seconds'');', 'drain_post_jobs\(100, *interval ''20 seconds''\)')
    ) AS v(ord, job, sig, call, pattern) ORDER BY ord
  LOOP
    _fn_ok := to_regprocedure(t.sig) IS NOT NULL;
    _job_ok := EXISTS (SELECT 1 FROM cron.job WHERE jobname = t.job AND active AND schedule = '* * * * *' AND command ~* t.pattern);
    IF _fn_ok AND _job_ok THEN
      _ticks := _ticks || t.job;
      _calls := _calls || format(E'  BEGIN\n    %s\n  EXCEPTION WHEN OTHERS THEN\n    _failed := _failed || jsonb_build_object(%L, SQLSTATE || '' '' || left(SQLERRM, 200));\n  END;\n',
                                 t.call, t.job);
    ELSIF NOT _fn_ok AND t.job <> 'process-post-jobs'
          AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = t.job AND command ~* t.pattern) THEN
      -- The job calls a function this lane does not have, so every run can only fail (staging, 29 Nov:
      -- mention-groups-tick scheduled, mention_groups_tick() never created there). It did no work; it is
      -- removed below with the others and not merged.
      _dead := _dead || t.job;
    ELSIF EXISTS (SELECT 1 FROM cron.job WHERE jobname = t.job) THEN
      -- The job is scheduled but not as git says: do not guess, change nothing.
      -- (No job at all = this lane never ran the tick — staging has email_queue_tick() but no
      -- process-email-queue job — so it is simply not merged here.)
      RAISE EXCEPTION 'MT-7300-PRE-002: % is scheduled but not as expected on this lane (function %, job: %) — nothing changed',
        t.job, CASE WHEN _fn_ok THEN 'exists' ELSE 'missing' END,
        coalesce((SELECT schedule || ', active=' || active || ', ' || left(regexp_replace(command, '\s+', ' ', 'g'), 80)
                    FROM cron.job WHERE jobname = t.job LIMIT 1), 'missing');
    END IF;
  END LOOP;

  IF NOT ('process-post-jobs' = ANY (_ticks)) THEN
    RAISE EXCEPTION 'MT-7300-PRE-003: process-post-jobs (drain_post_jobs once a minute) is not as in git on this lane';
  END IF;

  EXECUTE format($f$
CREATE OR REPLACE FUNCTION public.minute_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
-- Written by 20261129_7300 for this lane. Ticks: %s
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

  RAISE NOTICE 'MT-7300: minute_ticks() on lane % runs: %', current_setting('p32.lane'), array_to_string(_ticks, ', ');
  IF array_length(_dead, 1) > 0 THEN
    RAISE NOTICE 'MT-7300: removed as dead on lane % (job scheduled, function missing — every run failed): %',
      current_setting('p32.lane'), array_to_string(_dead, ', ');
  END IF;
END
$build$;

REVOKE ALL ON FUNCTION public.minute_ticks() FROM PUBLIC, anon, authenticated;

-- one job instead of several (cron.schedule with an existing name updates that job)
SELECT cron.schedule('process-post-jobs', '* * * * *', 'SELECT public.minute_ticks();');

DO $unschedule$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-email-queue') THEN PERFORM cron.unschedule('process-email-queue'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'publish-scheduled-posts') THEN PERFORM cron.unschedule('publish-scheduled-posts'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mention-groups-tick') THEN PERFORM cron.unschedule('mention-groups-tick'); END IF;
END
$unschedule$;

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
  RAISE NOTICE 'MT-7300-POST: every-minute jobs active now: %',
    (SELECT string_agg(jobname, ', ' ORDER BY jobname) FROM cron.job WHERE active AND schedule = '* * * * *');
END
$post$;

COMMIT;
