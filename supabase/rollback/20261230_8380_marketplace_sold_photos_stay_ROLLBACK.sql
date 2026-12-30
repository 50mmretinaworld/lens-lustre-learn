-- ROLLBACK of 20261230_8380_marketplace_sold_photos_stay.sql.
-- Every changed function goes back to exactly what it was (mp_patch_8380). Refused when a later file changed one of them, or
-- when a photographer with sold photos has left: those photos have no owner and cannot be put back under the old rule.
-- After it: photos the photographer hid stay hidden (the old site calls them hidden by our team); a sold out photo is on
-- sale again. The seller agreement keeps its new line: an accepted version is never taken away.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regclass('public.mp_patch_8380') IS NULL THEN RAISE EXCEPTION 'MP-8380-UNDO: 8380 is not applied'; END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $check$
DECLARE _r record;
BEGIN
  IF EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.seller_id IS NULL AND (p.hidden_by = 'left' OR p.original_deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'MP-8380-UNDO: photos of a photographer who left are kept for their buyers. The old rule would delete them';
  END IF;
  FOR _r IN SELECT * FROM public.mp_patch_8380 LOOP
    IF to_regprocedure(_r.f) IS NULL OR pg_get_functiondef(to_regprocedure(_r.f)) IS DISTINCT FROM _r.after THEN
      RAISE EXCEPTION 'MP-8380-UNDO: % was changed after 8380. Roll that back first', _r.f;
    END IF;
  END LOOP;
END
$check$;

DROP TRIGGER mp_photos_sold_lock ON public.mp_photos;
DROP TRIGGER mp_orders_sold_out ON public.mp_orders;
DROP TRIGGER mp_sellers_leave ON public.mp_sellers;
DROP FUNCTION public.tg_mp_photos_sold_lock();
DROP FUNCTION public.tg_mp_orders_sold_out();
DROP FUNCTION public.tg_mp_sellers_leave();
DROP FUNCTION public.mp_photo_sale(uuid, text, integer, boolean);
DROP FUNCTION public.mp_my_leave_counts();

DO $undo$
DECLARE _r record;
BEGIN
  FOR _r IN SELECT * FROM public.mp_patch_8380 LOOP
    IF _r.f IN ('public.mp_my_photos()', 'public.mp_my_purchases()',
                'public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date)') THEN
      EXECUTE 'DROP FUNCTION ' || _r.f;
    END IF;
    EXECUTE _r.before;
  END LOOP;
END
$undo$;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) TO authenticated;

DROP FUNCTION public.mp_sale_state(public.mp_photos);
DROP FUNCTION public.mp_licences_sold(uuid);
DROP TABLE public.mp_patch_8380;

DELETE FROM public.mp_photos WHERE seller_id IS NULL;                 -- only never sold ones whose files are gone (checked above)
ALTER TABLE public.mp_photos DROP CONSTRAINT mp_photos_seller_id_fkey;
ALTER TABLE public.mp_photos ALTER COLUMN seller_id SET NOT NULL;
ALTER TABLE public.mp_photos ADD CONSTRAINT mp_photos_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.mp_sellers (user_id) ON DELETE CASCADE;
ALTER TABLE public.mp_photos DROP COLUMN sold_out_at, DROP COLUMN sale_limit, DROP COLUMN hidden_by, DROP COLUMN hidden_note, DROP COLUMN recheck;

COMMIT;
