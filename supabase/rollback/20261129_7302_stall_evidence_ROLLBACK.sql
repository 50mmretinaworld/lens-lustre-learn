-- ROLLBACK · 20261129_7302. minute_ticks() again without the evidence tick (the ticks its "Ticks:" line names,
-- minus stall-evidence), then the evidence function and table are dropped (their rows with them).
BEGIN;

DO $rb$
DECLARE
  _merged text;
  _ticks text[] := ARRAY[]::text[];
  _calls text := '';
  t record;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %.', coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  _merged := coalesce(substring(pg_get_functiondef('public.minute_ticks()'::regprocedure) FROM 'Ticks: ([^\n]*)'), '');
  FOR t IN SELECT * FROM (VALUES
      (1, 'process-email-queue',     'PERFORM public.email_queue_tick();'),
      (2, 'publish-scheduled-posts', 'PERFORM public.publish_scheduled_posts_tick();'),
      (3, 'mention-groups-tick',     'PERFORM public.mention_groups_tick();'),
      (4, 'process-post-jobs',       'PERFORM public.drain_post_jobs(100, interval ''20 seconds'');')
    ) AS v(ord, job, call) ORDER BY ord
  LOOP
    IF _merged ~ ('\m' || t.job || '\M') THEN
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
-- Written by 20261129_7300/7301 for this lane (7302 rolled back). Ticks: %s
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
END
$rb$;
REVOKE ALL ON FUNCTION public.minute_ticks() FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.stall_evidence_tick();
DROP TABLE IF EXISTS public.ops_stall_snapshots;

COMMIT;
