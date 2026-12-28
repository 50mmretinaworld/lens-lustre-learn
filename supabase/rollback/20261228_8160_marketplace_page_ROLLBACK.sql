-- ROLLBACK of 20261228_8160_marketplace_page.sql: the editable shop page and its versions are gone; the shop is open to visitors
-- whenever the switch says "All members", as 8020 / 8021 made it. Roll 8170 back first.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regclass('public.mp_photo_loves') IS NOT NULL THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — 20261228_8170 is still applied: roll it back first';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.mp_shop_open()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce((SELECT fa.mode = 'everyone' FROM public.feature_access fa WHERE fa.feature = 'marketplace'), false)
      OR ((SELECT auth.uid()) IS NOT NULL
          AND (public.feature_allowed('marketplace', (SELECT auth.uid()))
               OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_open() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.mp_shop_public()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce((SELECT fa.mode = 'everyone' FROM public.feature_access fa WHERE fa.feature = 'marketplace'), false);
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_public() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_public() TO anon, authenticated;

DROP FUNCTION IF EXISTS public.admin_mp_page_version(bigint);
DROP FUNCTION IF EXISTS public.admin_mp_page_publish(integer, text);
DROP FUNCTION IF EXISTS public.admin_mp_page_save(jsonb, integer);
DROP FUNCTION IF EXISTS public.admin_mp_page();
DROP FUNCTION IF EXISTS public.mp_require_admin();
DROP FUNCTION IF EXISTS public.mp_shop_page();
DROP FUNCTION IF EXISTS public.mp_may(text);
DROP FUNCTION IF EXISTS public.mp_page_check(jsonb);
DROP FUNCTION IF EXISTS public.mp_page_picture_ok(jsonb);
DROP TABLE IF EXISTS public.mp_page_versions;
DROP TABLE IF EXISTS public.mp_page;

COMMIT;
