-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8260 · PHOTO MARKETPLACE — Admin, Photographers: one search over every tab, the Wallet bank name in the
-- Approve box, money per photographer (Owner, 29 Dec 2026: "Build everything").   Lanes: staging, production.
-- Needs 8170.
--
--   admin_mp_sellers(_status) answers three more things for each photographer:
--     bank_name                the name on the bank account saved in their Wallet (public.bank_details), so the
--                              Approve box can show it beside the legal name (checklist 31)
--     earned_inr / earned_usd  their part of every sale that is paid and not refunded, paise / cents (checklist 32)
--     held_inr / held_usd      the part of it that waits for its hold days and is not in their Wallet yet
--   The page asks once for every status and searches, counts and sorts on the screen (checklist 10); two accounts with
--   the same legal name or PAN ending are found there too (checklist 65). Nothing else changes in the function:
--   same checks, same order, same limit. The return type grows, so it is dropped and made again (as 8170 did).
--
-- Pages that are open while this is applied keep working: the call and every earlier column stay the same.
--
-- Rollback: supabase/rollback/20261229_8260_marketplace_photographer_search_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8260_marketplace_photographer_search.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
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

DO $pre$
BEGIN
  IF to_regprocedure('public.admin_mp_sellers(text)') IS NULL OR to_regclass('public.bank_details') IS NULL
     OR to_regprocedure('public.mp_sold_count(uuid)') IS NULL THEN
    RAISE EXCEPTION 'MP-8260-PRE-001: 8170 is not applied, or bank_details is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public.admin_mp_sellers(text)'::regprocedure AND 'bank_name' = ANY (p.proargnames)) THEN
    RAISE EXCEPTION 'MP-8260-PRE-002: 8260 is already applied';
  END IF;
END
$pre$;

-- the 8170 text, with bank_name and the money columns added at the end
DROP FUNCTION public.admin_mp_sellers(text);
CREATE FUNCTION public.admin_mp_sellers(_status text DEFAULT NULL)
RETURNS TABLE (user_id uuid, full_name text, handle text, avatar_url text, status text, legal_name text, pan_last4 text,
               about_work text, agreement_version text, agreement_accepted_at timestamptz, kyc_checked boolean,
               applied_at timestamptz, reviewed_at timestamptz, admin_note text,
               star boolean, cover text, own_commission numeric, own_limit integer, photos_live bigint, sold bigint,
               bank_name text, earned_inr bigint, earned_usd bigint, held_inr bigint, held_usd bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  IF _status IS NOT NULL AND _status NOT IN ('pending', 'approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT s.user_id, p.full_name, p.custom_url, p.avatar_url, s.status, s.legal_name, s.pan_last4, s.about_work,
           s.agreement_version, s.agreement_accepted_at, s.kyc_checked, s.applied_at, s.reviewed_at, s.admin_note,
           s.star, coalesce(s.cover, (SELECT x.preview_key FROM public.mp_photos x WHERE x.seller_id = s.user_id AND x.status = 'live'
                                       ORDER BY x.choice DESC, x.pin DESC, x.reviewed_at DESC LIMIT 1)),
           s.own_commission, s.own_limit,
           (SELECT count(*) FROM public.mp_photos x WHERE x.seller_id = s.user_id AND x.status = 'live'),
           (SELECT coalesce(sum(public.mp_sold_count(x.id)), 0)::bigint FROM public.mp_photos x WHERE x.seller_id = s.user_id),
           (SELECT nullif(btrim(b.bank_account_name), '') FROM public.bank_details b WHERE b.user_id = s.user_id),   -- 8260
           m.earned_inr, m.earned_usd, m.held_inr, m.held_usd                                                       -- 8260
      FROM public.mp_sellers s
      JOIN public.profiles p ON p.id = s.user_id
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'inr'), 0)::bigint AS earned_inr,
               coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'usd'), 0)::bigint AS earned_usd,
               coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'inr' AND o.status = 'paid'), 0)::bigint AS held_inr,
               coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'usd' AND o.status = 'paid'), 0)::bigint AS held_usd
          FROM public.mp_orders o
         WHERE o.seller_id = s.user_id AND o.status IN ('paid', 'released')) m
     WHERE _status IS NULL OR s.status = _status
     ORDER BY (s.status = 'pending') DESC, s.star DESC, s.applied_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sellers(text) TO authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.admin_mp_sellers(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_sellers(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8260-POST-001: who may call admin_mp_sellers is wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public.admin_mp_sellers(text)'::regprocedure AND p.prosecdef
                    AND 'held_usd' = ANY (p.proargnames) AND p.proconfig @> ARRAY['search_path=""']) THEN
    RAISE EXCEPTION 'MP-8260-POST-002: admin_mp_sellers is not the 8260 text';
  END IF;
  RAISE NOTICE 'MP-8260: photographer search columns applied';
END
$post$;

COMMIT;
