-- 20261229_8350 · PHOTO MARKETPLACE: the licence check page knows the ending of a real licence number
-- (found with the Owner's own purchase on live, 29 Dec 2026).   Lanes: staging, production.   Needs 8330.
--
-- Since 8080 a licence number ends with four letters: 50MM-2026-000022-7TUM. mp_licence_paper (8330) read only the
-- number without them, so the address on every new licence paper answered "There is no licence with this number".
-- Only the pattern changes: the ending is allowed. Older numbers without it work as before.
--
-- Rollback: supabase/rollback/20261229_8350_marketplace_licence_number_ending_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8350_marketplace_licence_number_ending.sql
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

CREATE OR REPLACE FUNCTION public.mp_licence_paper(_code text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT jsonb_build_object('licence_no', o.licence_no, 'state', CASE o.status WHEN 'refunded' THEN 'stopped' ELSE 'valid' END,
           'licence', o.licence, 'licence_words', o.licence_words, 'title', o.title, 'photo_id', o.photo_id,
           'preview_key', CASE WHEN ph.status <> 'removed' THEN ph.preview_key END, 'on_sale', coalesce(ph.status = 'live', false),
           'seller_id', o.seller_id, 'seller_name', ps.full_name, 'day', (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date)
    FROM regexp_match(btrim(coalesce(_code, '')), '^(50MM-[0-9]{4}-[0-9]{6,12}(?:-[A-HJ-NP-Z2-9]{4})?)-([0-9a-f]{8})$', 'i') AS c(m)
    JOIN public.mp_orders o ON o.licence_no = upper(c.m[1]) AND left(coalesce(o.photo_id, o.id)::text, 8) = lower(c.m[2])
    LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
    LEFT JOIN public.profiles ps ON ps.id = o.seller_id
   WHERE o.status IN ('paid', 'released', 'refunded')
$fn$;
REVOKE ALL ON FUNCTION public.mp_licence_paper(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_licence_paper(text) TO anon, authenticated;

COMMIT;
