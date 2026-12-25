-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8000 · PHOTO MARKETPLACE — step 1: foundation (Owner 24 Dec 2026, plan approved; "in staging 1st do it").
-- Lanes: staging, production.
--
-- Admin-approved photographers will sell Standard / Extended licences for their photos. This first unit adds only
-- the base, with NO buying and NO photos yet:
--   1. switch `marketplace` (feature_access), created Off — nobody sees anything until the Admin switches it.
--   2. mp_settings        — one row: commission %, app-store fee %, coupon cap %, hold days, upload limits,
--                           the fixed price list (₹ steps — Apple/Google need fixed steps), seller agreement version.
--                           Members read it; only admin_mp_settings_update() writes it.
--   3. mp_sellers         — one row per photographer: application → admin approval. A member reads only their own
--                           row; writes only through mp_seller_apply() and admin_mp_seller_decide().
--                           Only the LAST 4 characters of PAN are kept, never the whole number.
--   4. mp_audit           — append-only log of every admin / seller action (no member can read it).
--   5. mp_money_split()   — the Owner's money rule, in paise (no rounding drift):
--                             commission   = round(commission% × SHOWN price)
--                             received     = paid − payment fee
--                             photographer = received − commission        (refused if it would go below 0)
--
-- ⚠ Every write is a SECURITY DEFINER function with an explicit WHERE on auth.uid() / has_role(admin). No table in
--   this unit is writable by anon or authenticated directly.
--
-- Rollback: supabase/rollback/20261224_8000_marketplace_foundation_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261224_8000_marketplace_foundation.sql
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
  IF to_regclass('public.feature_access') IS NULL OR to_regclass('public.feature_access_audit') IS NULL THEN
    RAISE EXCEPTION 'MP-8000-PRE-001: feature switch tables missing';
  END IF;
  IF to_regprocedure('public.has_role(uuid, public.app_role)') IS NULL
     OR to_regprocedure('public.account_is_live()') IS NULL
     OR to_regprocedure('public.feature_allowed(text, uuid)') IS NULL THEN
    RAISE EXCEPTION 'MP-8000-PRE-002: has_role / account_is_live / feature_allowed missing';
  END IF;
  IF to_regclass('public.mp_settings') IS NOT NULL OR EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'marketplace') THEN
    RAISE EXCEPTION 'MP-8000-PRE-003: already applied — roll back first';
  END IF;
END
$pre$;

-- 1 · the switch, Off ──────────────────────────────────────────────────────────────────────────────────────────────
LOCK TABLE public.feature_access IN ACCESS EXCLUSIVE MODE;

DO $switch$
DECLARE _def text; _keys text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_constraint c
   WHERE c.conrelid = 'public.feature_access'::regclass AND c.conname = 'feature_access_feature_check';
  IF _def IS NULL OR _def !~ '^CHECK \(\(feature = ANY \(ARRAY\[''[a-z0-9_]+''::text(, ''[a-z0-9_]+''::text)*\]\)\)\)$' THEN
    RAISE EXCEPTION 'MP-8000-PRE-004: feature_access_feature_check is not a plain key list (read: %)', coalesce(_def, '<none>');
  END IF;
  SELECT array_agg(t.m[1] ORDER BY t.i) INTO _keys
    FROM regexp_matches(_def, '''([a-z0-9_]+)''::text', 'g') WITH ORDINALITY AS t(m, i);
  EXECUTE format(
    'ALTER TABLE public.feature_access DROP CONSTRAINT feature_access_feature_check, '
    'ADD CONSTRAINT feature_access_feature_check CHECK (feature IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ' ORDER BY i)
       FROM unnest(_keys || ARRAY['marketplace']) WITH ORDINALITY AS u(k, i)));
END
$switch$;

WITH ins AS (
  INSERT INTO public.feature_access (feature, mode) VALUES ('marketplace', 'off') RETURNING feature
)
INSERT INTO public.feature_access_audit (actor, feature, action, old_value, new_value, note)
SELECT NULL, ins.feature, 'mode', NULL, 'off', '20261224_8000: switch created, Off (no marketplace)' FROM ins;

-- 2 · settings (one row) ───────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_settings (
  id                     boolean PRIMARY KEY DEFAULT true CHECK (id),
  commission_pct         numeric(5,2) NOT NULL DEFAULT 10   CHECK (commission_pct BETWEEN 0 AND 50),
  store_fee_pct          numeric(5,2) NOT NULL DEFAULT 15   CHECK (store_fee_pct BETWEEN 0 AND 30),
  coupon_max_pct         integer      NOT NULL DEFAULT 50   CHECK (coupon_max_pct BETWEEN 0 AND 90),
  hold_days              integer      NOT NULL DEFAULT 7    CHECK (hold_days BETWEEN 0 AND 60),
  max_original_mb        integer      NOT NULL DEFAULT 40   CHECK (max_original_mb BETWEEN 1 AND 100),
  max_photos_per_seller  integer      NOT NULL DEFAULT 50   CHECK (max_photos_per_seller BETWEEN 1 AND 1000),
  price_steps            integer[]    NOT NULL
                         DEFAULT '{99,149,199,249,299,399,499,699,999,1499,1999,2999,4999}'
                         CHECK (cardinality(price_steps) BETWEEN 1 AND 60),
  agreement_version      text         NOT NULL DEFAULT '2026-12-v1' CHECK (agreement_version ~ '^[0-9A-Za-z._-]{1,40}$'),
  updated_at             timestamptz  NOT NULL DEFAULT now(),
  updated_by             uuid
);
COMMENT ON TABLE public.mp_settings IS
  'Photo Marketplace (20261224_8000): one row of admin settings. Written only by admin_mp_settings_update(). price_steps in whole rupees.';
INSERT INTO public.mp_settings (id) VALUES (true);

ALTER TABLE public.mp_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read marketplace settings" ON public.mp_settings FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.mp_settings FROM anon, authenticated;
GRANT SELECT ON public.mp_settings TO authenticated;

-- 3 · sellers ──────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_sellers (
  user_id                uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  legal_name             text NOT NULL CHECK (char_length(btrim(legal_name)) BETWEEN 2 AND 120),
  pan_last4              text NOT NULL CHECK (pan_last4 ~ '^[0-9]{3}[A-Z]$'),
  about_work             text CHECK (about_work IS NULL OR char_length(about_work) <= 1000),
  agreement_version      text NOT NULL,
  agreement_accepted_at  timestamptz NOT NULL,
  kyc_checked            boolean NOT NULL DEFAULT false,
  applied_at             timestamptz NOT NULL DEFAULT now(),
  reviewed_at            timestamptz,
  reviewed_by            uuid,
  admin_note             text CHECK (admin_note IS NULL OR char_length(admin_note) <= 500),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mp_sellers_approved_needs_kyc CHECK (status <> 'approved' OR kyc_checked)
);
COMMENT ON TABLE public.mp_sellers IS
  'Photo Marketplace (20261224_8000): seller application + admin decision. Written only by mp_seller_apply() and admin_mp_seller_decide(). Only last 4 PAN characters.';
-- P28: mp_sellers · admin list filters by status, newest first.
CREATE INDEX mp_sellers_status_applied_idx ON public.mp_sellers (status, applied_at DESC);

ALTER TABLE public.mp_sellers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their own seller row" ON public.mp_sellers
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
REVOKE ALL ON public.mp_sellers FROM anon, authenticated;
GRANT SELECT ON public.mp_sellers TO authenticated;

-- 4 · audit (append-only, admin-only through functions) ────────────────────────────────────────────────────────────
CREATE TABLE public.mp_audit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  actor        uuid,
  action       text NOT NULL CHECK (action ~ '^[a-z_]{2,40}$'),
  target_user  uuid,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb
);
COMMENT ON TABLE public.mp_audit IS 'Photo Marketplace (20261224_8000): append-only log of every admin and seller action.';
-- P28: mp_audit · newest first, per member.
CREATE INDEX mp_audit_target_at_idx ON public.mp_audit (target_user, at DESC);
ALTER TABLE public.mp_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_audit FROM anon, authenticated;

CREATE FUNCTION public.tg_mp_audit_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $fn$
BEGIN
  RAISE EXCEPTION 'MP-AUDIT-001: mp_audit is append-only' USING ERRCODE = 'insufficient_privilege';
END
$fn$;
CREATE TRIGGER mp_audit_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON public.mp_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.tg_mp_audit_append_only();
REVOKE ALL ON FUNCTION public.tg_mp_audit_append_only() FROM PUBLIC, anon, authenticated;

-- 5 · the money rule (pure, paise) ─────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_money_split(_shown_paise bigint, _paid_paise bigint, _fee_paise bigint, _commission_pct numeric)
RETURNS TABLE (commission_paise bigint, received_paise bigint, photographer_paise bigint)
LANGUAGE plpgsql IMMUTABLE STRICT
SET search_path = ''
AS $fn$
BEGIN
  IF _shown_paise <= 0 OR _paid_paise <= 0 OR _fee_paise < 0 OR _commission_pct < 0 OR _commission_pct > 50 THEN
    RAISE EXCEPTION 'MP-MONEY-001: bad input' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _paid_paise > _shown_paise THEN
    RAISE EXCEPTION 'MP-MONEY-002: paid is more than the shown price' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _fee_paise > _paid_paise THEN
    RAISE EXCEPTION 'MP-MONEY-003: fee is more than the amount paid' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  commission_paise   := round(_shown_paise * _commission_pct / 100)::bigint;
  received_paise     := _paid_paise - _fee_paise;
  photographer_paise := received_paise - commission_paise;
  IF photographer_paise < 0 THEN
    RAISE EXCEPTION 'MP-MONEY-004: the photographer share would be below zero' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEXT;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_money_split(bigint, bigint, bigint, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_money_split(bigint, bigint, bigint, numeric) TO authenticated, service_role;

-- 6 · member applies (or re-applies after a rejection) ─────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_seller_apply(_legal_name text, _pan_last4 text, _about_work text, _agreement_version text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _cur text;
  _ver text;
  _name text := btrim(coalesce(_legal_name, ''));
  _pan text := upper(btrim(coalesce(_pan_last4, '')));
  _about text := nullif(btrim(coalesce(_about_work, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-SELLER-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _uid AND p.is_suspended) THEN
    RAISE EXCEPTION 'MP-SELLER-008: this account is suspended' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.feature_allowed('marketplace', _uid) THEN
    RAISE EXCEPTION 'MP-SELLER-002: the marketplace is not open' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT agreement_version INTO _ver FROM public.mp_settings WHERE id;
  IF _agreement_version IS DISTINCT FROM _ver THEN
    RAISE EXCEPTION 'MP-SELLER-003: please read and accept the current seller agreement' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'MP-SELLER-004: legal name must be 2 to 120 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _pan !~ '^[0-9]{3}[A-Z]$' THEN
    RAISE EXCEPTION 'MP-SELLER-005: last 4 PAN characters look like 123A' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _about IS NOT NULL AND char_length(_about) > 1000 THEN
    RAISE EXCEPTION 'MP-SELLER-006: about your work: 1000 characters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT status INTO _cur FROM public.mp_sellers WHERE user_id = _uid FOR UPDATE;
  IF _cur IN ('approved', 'suspended') THEN
    RAISE EXCEPTION 'MP-SELLER-007: your seller account is already %', _cur USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO public.mp_sellers AS s (user_id, status, legal_name, pan_last4, about_work, agreement_version, agreement_accepted_at)
  VALUES (_uid, 'pending', _name, _pan, _about, _ver, now())
  ON CONFLICT (user_id) DO UPDATE
     SET status = 'pending', legal_name = EXCLUDED.legal_name, pan_last4 = EXCLUDED.pan_last4,
         about_work = EXCLUDED.about_work, agreement_version = EXCLUDED.agreement_version,
         agreement_accepted_at = EXCLUDED.agreement_accepted_at, kyc_checked = false,
         applied_at = now(), reviewed_at = NULL, reviewed_by = NULL, admin_note = NULL, updated_at = now()
   WHERE s.user_id = _uid;

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _cur IS NULL THEN 'seller_apply' ELSE 'seller_reapply' END, _uid,
          jsonb_build_object('agreement_version', _ver, 'previous_status', _cur));
  RETURN 'pending';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_seller_apply(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_seller_apply(text, text, text, text) TO authenticated;

-- 7 · admin: list sellers ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_sellers(_status text DEFAULT NULL)
RETURNS TABLE (user_id uuid, full_name text, handle text, avatar_url text, status text, legal_name text, pan_last4 text,
               about_work text, agreement_version text, agreement_accepted_at timestamptz, kyc_checked boolean,
               applied_at timestamptz, reviewed_at timestamptz, admin_note text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _status IS NOT NULL AND _status NOT IN ('pending', 'approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT s.user_id, p.full_name, p.custom_url, p.avatar_url, s.status, s.legal_name, s.pan_last4, s.about_work,
           s.agreement_version, s.agreement_accepted_at, s.kyc_checked, s.applied_at, s.reviewed_at, s.admin_note
      FROM public.mp_sellers s
      JOIN public.profiles p ON p.id = s.user_id
     WHERE _status IS NULL OR s.status = _status
     ORDER BY (s.status = 'pending') DESC, s.applied_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sellers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sellers(text) TO authenticated;

-- 8 · admin: approve / reject / suspend / reinstate ────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_seller_decide(_user uuid, _decision text, _kyc_checked boolean, _note text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _cur text;
  _new text;
  _n text := nullif(btrim(coalesce(_note, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _n IS NOT NULL AND char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-ADMIN-003: note: 500 characters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT status INTO _cur FROM public.mp_sellers WHERE user_id = _user FOR UPDATE;
  IF _cur IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-004: no seller application for this member' USING ERRCODE = 'no_data_found';
  END IF;

  _new := CASE
    WHEN _decision = 'approve'   AND _cur IN ('pending', 'rejected') THEN 'approved'
    WHEN _decision = 'reject'    AND _cur = 'pending'                THEN 'rejected'
    WHEN _decision = 'suspend'   AND _cur = 'approved'               THEN 'suspended'
    WHEN _decision = 'reinstate' AND _cur = 'suspended'              THEN 'approved'
  END;
  IF _new IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-005: cannot % a seller who is %', coalesce(_decision, '?'), _cur USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new = 'approved' AND _kyc_checked IS NOT TRUE THEN
    RAISE EXCEPTION 'MP-ADMIN-006: tick "ID and bank checked" before approving' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _decision IN ('reject', 'suspend') AND _n IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-007: write the reason (the member sees it)' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mp_sellers
     SET status = _new,
         kyc_checked = CASE WHEN _new = 'approved' THEN true ELSE kyc_checked END,
         reviewed_at = now(), reviewed_by = _uid, admin_note = _n, updated_at = now()
   WHERE user_id = _user;

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'seller_' || _decision, _user, jsonb_build_object('from', _cur, 'to', _new, 'note', _n));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_seller_decide(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_seller_decide(uuid, text, boolean, text) TO authenticated;

-- 9 · admin: change settings (whitelisted keys, each checked) ──────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_settings_update(_patch jsonb)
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
   WHERE k NOT IN ('commission_pct', 'store_fee_pct', 'coupon_max_pct', 'hold_days', 'max_original_mb',
                   'max_photos_per_seller', 'price_steps', 'agreement_version') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-SET-002: unknown setting %', _bad USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO _old FROM public.mp_settings WHERE id FOR UPDATE;
  _new := _old;
  BEGIN
    IF _patch ? 'commission_pct'        THEN _new.commission_pct        := (_patch ->> 'commission_pct')::numeric(5,2); END IF;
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
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'MP-SET-003: a value is not a number' USING ERRCODE = 'invalid_parameter_value';
  END;

  IF _new.commission_pct NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-005: commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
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
    RAISE EXCEPTION 'MP-SET-004: price list: 1 to 60 whole-rupee prices, ₹10 to ₹1,00,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mp_settings
     SET commission_pct = _new.commission_pct, store_fee_pct = _new.store_fee_pct, coupon_max_pct = _new.coupon_max_pct,
         hold_days = _new.hold_days, max_original_mb = _new.max_original_mb,
         max_photos_per_seller = _new.max_photos_per_seller, price_steps = _new.price_steps,
         agreement_version = _new.agreement_version, updated_at = now(), updated_by = _uid
   WHERE id
  RETURNING * INTO _new;   -- the table CHECKs refuse out-of-range values here

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'settings_update', NULL, jsonb_build_object('old', to_jsonb(_old) - 'id', 'new', to_jsonb(_new) - 'id'));
  RETURN to_jsonb(_new) - 'id';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_settings_update(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_settings_update(jsonb) TO authenticated;

-- 10 · admin: recent audit ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_audit(_limit integer DEFAULT 100)
RETURNS TABLE (id bigint, at timestamptz, actor uuid, actor_name text, action text, target_user uuid, target_name text, detail jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT a.id, a.at, a.actor, pa.full_name, a.action, a.target_user, pt.full_name, a.detail
      FROM public.mp_audit a
      LEFT JOIN public.profiles pa ON pa.id = a.actor
      LEFT JOIN public.profiles pt ON pt.id = a.target_user
     ORDER BY a.id DESC
     LIMIT least(greatest(coalesce(_limit, 100), 1), 500);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_audit(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_audit(integer) TO authenticated;

DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.feature_access WHERE feature = 'marketplace' AND mode = 'off') THEN
    RAISE EXCEPTION 'MP-8000-POST-001: switch marketplace is not there, Off';
  END IF;
  IF (SELECT count(*) FROM public.mp_settings) <> 1 THEN
    RAISE EXCEPTION 'MP-8000-POST-002: mp_settings must hold exactly one row';
  END IF;
  IF has_table_privilege('authenticated', 'public.mp_sellers', 'INSERT')
     OR has_table_privilege('authenticated', 'public.mp_sellers', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.mp_settings', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.mp_audit', 'SELECT')
     OR has_table_privilege('anon', 'public.mp_sellers', 'SELECT')
     OR has_table_privilege('anon', 'public.mp_settings', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8000-POST-003: a marketplace table is writable/readable beyond the plan';
  END IF;
  RAISE NOTICE 'MP-8000: marketplace foundation applied, switch Off';
END
$post$;

COMMIT;
