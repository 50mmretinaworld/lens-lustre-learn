-- ROLLBACK of 20261229_8260: admin_mp_sellers goes back to its 8170 text (no bank name, no money columns).
-- Lost: nothing is stored by 8260. The Photographers page of 8260 then shows no bank name and ₹0 money until it is
-- taken back too.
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

DROP FUNCTION public.admin_mp_sellers(text);
CREATE FUNCTION public.admin_mp_sellers(_status text DEFAULT NULL)
RETURNS TABLE (user_id uuid, full_name text, handle text, avatar_url text, status text, legal_name text, pan_last4 text,
               about_work text, agreement_version text, agreement_accepted_at timestamptz, kyc_checked boolean,
               applied_at timestamptz, reviewed_at timestamptz, admin_note text,
               star boolean, cover text, own_commission numeric, own_limit integer, photos_live bigint, sold bigint)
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
           (SELECT coalesce(sum(public.mp_sold_count(x.id)), 0)::bigint FROM public.mp_photos x WHERE x.seller_id = s.user_id)
      FROM public.mp_sellers s
      JOIN public.profiles p ON p.id = s.user_id
     WHERE _status IS NULL OR s.status = _status
     ORDER BY (s.status = 'pending') DESC, s.star DESC, s.applied_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sellers(text) TO authenticated;

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = 'public.admin_mp_sellers(text)'::regprocedure AND 'bank_name' = ANY (p.proargnames))
     OR has_function_privilege('anon', 'public.admin_mp_sellers(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8260-BACK: admin_mp_sellers is not back to 8170';
  END IF;
END
$post$;

COMMIT;
