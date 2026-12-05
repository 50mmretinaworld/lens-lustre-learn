-- ROLLBACK · 20261205_7830 welcome message on. Lanes: staging, production.
-- Switches the welcome message and its push OFF again. Text and sender stay as they are.
-- Quicker, no SQL: Admin → Messages → Welcome → untick.
-- Welcomes already queued (job message.welcome) are skipped by message_welcome_send once enabled = false.
BEGIN;
DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted as staging or production.';
  END IF;
END
$lane_guard$;
SET LOCAL lock_timeout = '5s';

UPDATE public.message_welcome SET enabled = false, push = false, updated_at = now() WHERE id;

DO $chk$
BEGIN
  IF (SELECT enabled OR push FROM public.message_welcome WHERE id) THEN
    RAISE EXCEPTION '7830-RB: welcome is still on';
  END IF;
  RAISE NOTICE '7830 rollback: welcome message OFF on %', current_setting('p32.lane', true);
END
$chk$;

COMMIT;
