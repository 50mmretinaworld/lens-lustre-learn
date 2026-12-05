-- ROLLBACK · 20261205_7810 C1 reply nudge. Lanes: staging, production.
-- Removes the background task, its job kind (and that kind's run records), the run function,
-- the nudge record table and the switch. Pushes already sent are not touched.
-- Quicker, no SQL: set system_flags.chat_reply_nudge = false (no nudges from the next run on).
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DELETE FROM public.cron_tasks WHERE task = 'chat-reply-nudge';
DELETE FROM public.jobs WHERE kind = 'cron.chat-reply-nudge';
DELETE FROM public.job_kinds WHERE kind = 'cron.chat-reply-nudge';
DROP FUNCTION IF EXISTS public.chat_reply_nudge_run(jsonb);
DROP TABLE IF EXISTS public.chat_reply_nudges;
DELETE FROM public.system_flags WHERE key = 'chat_reply_nudge';

COMMIT;
