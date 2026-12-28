-- ROLLBACK of 20261228_8200_marketplace_agreement_and_photo_news.sql.
-- The website before 8200 knows only the text of version 2026-12-v1, so that number becomes the current one again.
-- The texts written since are kept in mp_audit (action agreement_kept) before the table goes: they are what people accepted.
-- Alerts already sent stay in the bell.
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

DROP TRIGGER IF EXISTS mp_photos_news ON public.mp_photos;
DROP TRIGGER IF EXISTS mp_photos_agreement ON public.mp_photos;
DROP FUNCTION IF EXISTS public.tg_mp_photos_news();
DROP FUNCTION IF EXISTS public.tg_mp_photos_agreement();
DROP FUNCTION IF EXISTS public.mp_seller_accept(text);
DROP FUNCTION IF EXISTS public.admin_mp_agreement_save(text[], boolean, text);

ALTER TABLE public.mp_settings DROP CONSTRAINT IF EXISTS mp_settings_agreement_fk;
INSERT INTO public.mp_audit (action, detail)
SELECT 'agreement_kept', jsonb_build_object('version', a.version, 'points', to_jsonb(a.points), 'created_at', a.created_at, 'created_by', a.created_by)
  FROM public.mp_agreements a WHERE a.version <> '2026-12-v1';
UPDATE public.mp_settings SET agreement_version = '2026-12-v1', updated_at = now() WHERE id AND agreement_version <> '2026-12-v1';
DROP TABLE IF EXISTS public.mp_agreements;

DELETE FROM public.notification_types t
 WHERE t.type IN ('shop_photo_ready', 'shop_photo_live', 'shop_photo_rejected', 'shop_photo_failed');

-- the 8090 function again: a ₹ price list that holds a price under ₹10 stays as it is until the list is saved next
CREATE OR REPLACE FUNCTION public.admin_mp_settings_update(_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _old public.mp_settings;
  _new public.mp_settings;
  _bad text;
  _steps integer[];
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _patch IS NULL OR jsonb_typeof(_patch) <> 'object' OR _patch = '{}'::jsonb THEN
    RAISE EXCEPTION 'MP-SET-001: nothing to change' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT k INTO _bad FROM jsonb_object_keys(_patch) k
   WHERE k NOT IN ('commission_pct', 'commission_pct_usd', 'store_fee_pct', 'coupon_max_pct', 'hold_days',
                   'max_original_mb', 'max_photos_per_seller', 'price_steps', 'price_steps_usd', 'agreement_version',
                   'remove_gps') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-SET-002: unknown setting %', _bad USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- 8090: the GPS switch takes JSON true / false only (not "true", 1 or null)
  IF _patch ? 'remove_gps' AND jsonb_typeof(_patch -> 'remove_gps') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'MP-SET-014: remove GPS must be true or false' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO _old FROM public.mp_settings WHERE id FOR UPDATE;
  _new := _old;
  BEGIN
    IF _patch ? 'commission_pct'        THEN _new.commission_pct        := (_patch ->> 'commission_pct')::numeric(5,2); END IF;
    IF _patch ? 'commission_pct_usd'    THEN _new.commission_pct_usd    := (_patch ->> 'commission_pct_usd')::numeric(5,2); END IF;
    IF _patch ? 'store_fee_pct'         THEN _new.store_fee_pct         := (_patch ->> 'store_fee_pct')::numeric(5,2); END IF;
    IF _patch ? 'coupon_max_pct'        THEN _new.coupon_max_pct        := (_patch ->> 'coupon_max_pct')::integer; END IF;
    IF _patch ? 'hold_days'             THEN _new.hold_days             := (_patch ->> 'hold_days')::integer; END IF;
    IF _patch ? 'max_original_mb'       THEN _new.max_original_mb       := (_patch ->> 'max_original_mb')::integer; END IF;
    IF _patch ? 'max_photos_per_seller' THEN _new.max_photos_per_seller := (_patch ->> 'max_photos_per_seller')::integer; END IF;
    IF _patch ? 'agreement_version'     THEN _new.agreement_version     := _patch ->> 'agreement_version'; END IF;
    IF _patch ? 'price_steps' THEN
      IF jsonb_typeof(_patch -> 'price_steps') <> 'array' THEN RAISE EXCEPTION 'x'; END IF;
      SELECT array_agg(v::integer ORDER BY o) INTO _steps FROM jsonb_array_elements_text(_patch -> 'price_steps') WITH ORDINALITY AS e(v, o);
      _new.price_steps := _steps;
    END IF;
    IF _patch ? 'price_steps_usd' THEN
      IF jsonb_typeof(_patch -> 'price_steps_usd') <> 'array' THEN RAISE EXCEPTION 'x'; END IF;
      SELECT array_agg(v::integer ORDER BY o) INTO _steps FROM jsonb_array_elements_text(_patch -> 'price_steps_usd') WITH ORDINALITY AS e(v, o);
      _new.price_steps_usd := _steps;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'MP-SET-003: a value is not a number' USING ERRCODE = 'invalid_parameter_value';
  END;
  IF _patch ? 'remove_gps' THEN _new.remove_gps := (_patch -> 'remove_gps')::boolean; END IF;   -- 8090

  IF _new.commission_pct NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-005: ₹ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.commission_pct_usd NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-013: $ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.store_fee_pct NOT BETWEEN 0 AND 30 THEN
    RAISE EXCEPTION 'MP-SET-006: app store fee must be 0%% to 30%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.coupon_max_pct NOT BETWEEN 0 AND 90 THEN
    RAISE EXCEPTION 'MP-SET-007: largest coupon must be 0%% to 90%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.hold_days NOT BETWEEN 0 AND 60 THEN
    RAISE EXCEPTION 'MP-SET-008: hold days must be 0 to 60' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.max_original_mb NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'MP-SET-009: largest photo file must be 1 to 100 MB' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.max_photos_per_seller NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'MP-SET-010: photos per photographer must be 1 to 1000' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.agreement_version IS NULL OR _new.agreement_version !~ '^[0-9A-Za-z._-]{1,40}$' THEN
    RAISE EXCEPTION 'MP-SET-011: agreement version: letters, numbers, dot, dash (up to 40)' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.price_steps IS NULL OR cardinality(_new.price_steps) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM unnest(_new.price_steps) WITH ORDINALITY a(v, i)
                 WHERE v IS NULL OR v < 10 OR v > 100000
                    OR (i > 1 AND v <= _new.price_steps[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-004: ₹ price list: 1 to 60 whole-rupee prices, ₹10 to ₹1,00,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new.price_steps_usd IS NULL OR cardinality(_new.price_steps_usd) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM unnest(_new.price_steps_usd) WITH ORDINALITY a(v, i)
                 WHERE v IS NULL OR v < 50 OR v > 1000000
                    OR (i > 1 AND v <= _new.price_steps_usd[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-012: $ price list: 1 to 60 prices in cents, $0.50 to $10,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mp_settings
     SET commission_pct = _new.commission_pct, commission_pct_usd = _new.commission_pct_usd,
         store_fee_pct = _new.store_fee_pct, coupon_max_pct = _new.coupon_max_pct,
         hold_days = _new.hold_days, max_original_mb = _new.max_original_mb,
         max_photos_per_seller = _new.max_photos_per_seller, price_steps = _new.price_steps,
         price_steps_usd = _new.price_steps_usd, agreement_version = _new.agreement_version,
         remove_gps = _new.remove_gps,
         updated_at = now(), updated_by = _uid
   WHERE id
  RETURNING * INTO _new;   -- the table CHECKs refuse out-of-range values here

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'settings_update', NULL, jsonb_build_object('old', to_jsonb(_old) - 'id', 'new', to_jsonb(_new) - 'id'));
  RETURN to_jsonb(_new) - 'id';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_settings_update(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_settings_update(jsonb) TO authenticated;

COMMIT;
