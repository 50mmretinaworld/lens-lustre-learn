-- ROLLBACK of 20261229_8340: "Sell your photos" numbers per photo, messages from the team, category on sale.
-- Lost: the counted views (mp_photo_view_days). The category a photographer chose for a photo on sale stays on the
-- photo; from now on only our team changes it again (the 8170 rule). Audit rows 'photo_category' stay (append-only).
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

REVOKE ALL ON FUNCTION public.mp_photo_seen(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_photo_stats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_team_news() FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.mp_photo_seen(uuid);
DROP FUNCTION public.mp_my_photo_stats();
DROP FUNCTION public.mp_my_team_news();
DROP TABLE public.mp_photo_view_days;

-- mp_photo_category as 8170 made it
CREATE OR REPLACE FUNCTION public.mp_photo_category(_id uuid, _category text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller();
BEGIN
  IF NOT public.mp_category_ok(_category) THEN
    RAISE EXCEPTION 'MP-PHOTO-050: choose a category from the list' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_photos SET category = _category, updated_at = now()
   WHERE id = _id AND seller_id = _uid AND status IN ('uploading', 'queued', 'processing', 'review', 'rejected');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-051: the category of a photo on sale is changed by our team' USING ERRCODE = 'invalid_parameter_value';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_category(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_category(uuid, text) TO authenticated;

DO $post$
BEGIN
  IF to_regclass('public.mp_photo_view_days') IS NOT NULL OR to_regprocedure('public.mp_my_team_news()') IS NOT NULL
     OR position('MP-PHOTO-051: the category of a photo on sale is changed by our team' IN pg_get_functiondef('public.mp_photo_category(uuid, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'MP-8340-ROLLBACK-001: not rolled back';
  END IF;
END
$post$;

COMMIT;
