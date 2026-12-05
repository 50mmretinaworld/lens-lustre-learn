-- ROLLBACK · 20261205_7820 C3 say hi. Lanes: staging, production.
-- Removes the trigger, the job kind (queued say-hi jobs are cancelled, then removed with it),
-- both functions and the switch. Pushes already sent are not touched.
-- Quicker, no SQL: set system_flags.chat_say_hi = false (nothing new is queued, queued ones send nothing).
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS chat_say_hi_queue ON public.friendships;
DROP FUNCTION IF EXISTS public.chat_say_hi_queue();
DELETE FROM public.jobs WHERE kind = 'chat.say_hi';
DELETE FROM public.job_kinds WHERE kind = 'chat.say_hi';
DROP FUNCTION IF EXISTS public.chat_say_hi_run(jsonb);
DELETE FROM public.system_flags WHERE key = 'chat_say_hi';

COMMIT;
