-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8021 · PHOTO MARKETPLACE — step 3c: "is the shop open to EVERYONE?" for search engines.
-- Lanes: staging, production.  Needs 20261224_8020.
--
-- mp_shop_public() is true only when the `marketplace` switch is Everyone. The shop pages tell search engines
-- "do not index" until then, so a shop open to a few selected members (or only to admins checking it) never
-- appears in Google. Reads one switch value; no member data.
--
-- Rollback: supabase/rollback/20261224_8021_marketplace_shop_public_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261224_8021_marketplace_shop_public.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION
      'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)')
    USING ERRCODE = 'raise_exception';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regprocedure('public.mp_shop_open()') IS NULL THEN
    RAISE EXCEPTION 'MP-8021-PRE-001: 20261224_8020 (marketplace shop) is not applied';
  END IF;
  IF to_regprocedure('public.mp_shop_public()') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8021-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

CREATE FUNCTION public.mp_shop_public()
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

DO $post$
BEGIN
  IF NOT has_function_privilege('anon', 'public.mp_shop_public()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8021-POST-001: visitors cannot read mp_shop_public';
  END IF;
  RAISE NOTICE 'MP-8021: mp_shop_public applied';
END
$post$;

COMMIT;
