-- ROLLBACK · 20261225_8090 marketplace GPS switch.
-- Puts back admin_mp_settings_update exactly as 20261224_8030 wrote it (text copied from that file), then drops the
--   column mp_settings.remove_gps.
-- NOTE: the switch's value is lost (the old value stays readable in mp_audit 'settings_update'). A download Function
--   that still asks for remove_gps then gets an error from the database and treats it as ON (GPS removed) — the
--   safe side. The NOTICE prints the value at rollback time.
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'ROLLBACK REFUSED — p32.lane is not asserted';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_settings' AND column_name = 'remove_gps') THEN
    RAISE EXCEPTION 'ROLLBACK 8090 REFUSED: 8090 is not applied';
  END IF;
  RAISE NOTICE 'ROLLBACK 8090: remove_gps was % at rollback', (SELECT remove_gps FROM public.mp_settings WHERE id);
END
$pre$;

-- ── admin_mp_settings_update · as 20261224_8030 ──────────────────────────────────────────────────────────────────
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
                   'max_original_mb', 'max_photos_per_seller', 'price_steps', 'price_steps_usd', 'agreement_version') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-SET-002: unknown setting %', _bad USING ERRCODE = 'invalid_parameter_value';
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

ALTER TABLE public.mp_settings DROP COLUMN remove_gps;

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'mp_settings' AND column_name = 'remove_gps')
     OR pg_get_functiondef('public.admin_mp_settings_update(jsonb)'::regprocedure) LIKE '%remove_gps%'
     OR pg_get_functiondef('public.admin_mp_settings_update(jsonb)'::regprocedure) NOT LIKE '%price_steps_usd%'
     OR has_function_privilege('anon', 'public.admin_mp_settings_update(jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_settings_update(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ROLLBACK 8090: objects still present / not restored as 8030 made them';
  END IF;
  RAISE NOTICE 'ROLLBACK 8090 done';
END
$post$;

COMMIT;
