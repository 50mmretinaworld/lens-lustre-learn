-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261225_8080 · PHOTO MARKETPLACE — hardening after review (12 loopholes closed).
-- Lanes: staging, production.  Needs 20261224_8000 … 8070 (8061 included).
--
--   1. ORIGINAL SWAPPED AFTER REVIEW. mp_photo_uploaded refuses _ok = true without a real R2 ETag
--      ('^[0-9a-f]{32}(-[0-9]{1,5})?$', quotes stripped) — MP-PHOTO-032. mp_download_claim returns original_etag
--      as its LAST column and refuses a photo with no ETag (MP-DL-008); the Pages Function compares it with the
--      object before it streams a byte.
--   2. LATE PAYMENT HONOURED WITH NO FRESH CHECKS. New mp_order_precheck(order) → 'ok' or a refusal code (never
--      raises): voided, not_payable, photo_not_live, seller_not_approved, coupon_ended, coupon_not_accepted,
--      coupon_used_up, already_owned. mp_order_paid / mp_store_paid keep their "same payment twice = same answer"
--      first, then refuse with MP-PAY-040 when the precheck is not 'ok'. New mp_order_void(order, payment_ref,
--      reason): a created / expired order whose payment was refused becomes 'expired' with
--      gateway_detail.mp_void = {reason, payment_ref, at} and can never be paid (the precheck answers 'voided').
--      Idempotent. An expired order that was NOT voided can still be paid late (as before).
--   3. REFUND / CHARGEBACK FROM OUTSIDE. New mp_order_reverse(order, gateway_ref, reason): what admin_mp_order_refund
--      does, with refunded_by NULL and refund_note 'gateway: <reason>'. A released share the Wallet cannot cover does
--      NOT stop it: the order is refunded anyway and mp_audit 'reverse_wallet_short' records what is owed.
--      Idempotent ('refunded' | 'already_refunded' | 'not_paid'). New mp_order_by_gateway(payment_id, order_id).
--   4. PAYOUTS TO SUSPENDED SELLERS / REMOVED PHOTOS. mp_release_run releases a held share only when the seller is
--      still 'approved', the photo was not taken down by an admin, and the photo has no open report (new /
--      in_review) and no open theft flag. Everything else stays 'paid' (held) for the admin.
--   5. LICENCES AFTER AN ADMIN TAKEDOWN. New column mp_photos.removed_by_admin (set by admin_mp_photo_decide
--      'remove'; filled for earlier takedowns from mp_audit 'photo_remove'). mp_download_claim refuses those photos
--      (MP-DL-010). A seller's own withdrawal (mp_photo_remove, audit 'photo_withdraw') does NOT block buyers.
--   6. COUPON USE-LIMIT RACE. mp_coupon_pick (now VOLATILE) locks the coupon row FOR UPDATE and counts paid /
--      released orders PLUS other buyers' unpaid checkouts younger than 2 hours (the release task expires them at
--      2 hours; orders have no expiry column). There is no per-buyer limit to treat. mp_coupon_quote → VOLATILE.
--   7. LIVE EDITS SKIP REVIEW. mp_photo_update: a LIVE photo whose title, description, tags, model release or
--      property release changes goes back to 'review' (reviewed_at / reviewed_by / review_note cleared, as a new
--      photo in review has them) + mp_audit 'photo_back_to_review'. Price-only edits stay live.
--   8. GUESSABLE LICENCE NUMBERS. New numbers are '50MM-YYYY-NNNNNN-XXXX' (XXXX: 4 of
--      ABCDEFGHJKLMNPQRSTUVWXYZ23456789 from extensions.gen_random_bytes) — mp_licence_next(), used by mp_order_paid
--      and mp_store_paid. licence_no checks on mp_orders / mp_reports and the mp_report_submit test accept both forms;
--      mp_licence_check works unchanged with both.
--   9. APPROVING A COPY / A FLAGGED PHOTO. admin_mp_photo_decide(_id, _decision, _note, _override DEFAULT false):
--      approve refuses (MP-ADMIN-013) a photo with dup_of set or an open theft flag unless _override (then mp_audit
--      'photo_approve_override'). Old 3-argument signature dropped; named-argument calls keep working.
--  10. REPORT SPAM FROM DEAD ACCOUNTS. mp_report_submit refuses a caller whose account is not live
--      (public.account_is_live(), as every other member function) — MP-REPORT-001.
--  11. PUBLIC PREVIEWS OF REJECTED / TAKEN-DOWN PHOTOS. New converter-only mp_preview_sweep_list(_limit) /
--      mp_preview_sweep_done(_ids): photos taken down by an admin (at once) or rejected for 7+ days (the seller
--      first sees why and can fix it) that still have a preview_key; done sets preview_key NULL only while the photo
--      is still in such a state. A rejected photo whose preview was swept goes to 'queued' (not 'review') when the
--      seller resubmits it, so the preview job makes a new preview ('live requires preview_key' always holds).
--  12. APP WORDING (Apple 3.1.1). mp_order_place: MP-APP-001 / MP-APP-002 never mention the website or another way
--      to pay. Codes unchanged.
--
-- ⚠ Same rules as every marketplace unit: SECURITY DEFINER, search_path '', explicit REVOKE + GRANT; the four new
--   payment functions are service_role only; the preview sweep is converter only (mp_require_converter).
--
-- Rollback: supabase/rollback/20261225_8080_marketplace_hardening_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261225_8080_marketplace_hardening.sql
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
  IF to_regclass('public.mp_theft_flags') IS NULL OR to_regclass('public.mp_reports') IS NULL
     OR to_regprocedure('public.mp_licence_check(text, uuid)') IS NULL THEN
    RAISE EXCEPTION 'MP-8080-PRE-001: 20261224_8070 (theft, reports, licence check) is not applied';
  END IF;
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NULL
     OR pg_get_functiondef('public.mp_store_paid(uuid, text, text, text, text, jsonb)'::regprocedure) LIKE '%{20,700}%'
     OR to_regprocedure('public.mp_order_place(uuid, text, text, text, text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8080-PRE-002: 20261224_8060 + 8061 (store orders, token rule) are not applied';
  END IF;
  IF to_regprocedure('public.mp_order_precheck(uuid)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'mp_photos' AND column_name = 'removed_by_admin') THEN
    RAISE EXCEPTION 'MP-8080-PRE-003: already applied — roll back first';
  END IF;
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL THEN
    RAISE EXCEPTION 'MP-8080-PRE-004: pgcrypto gen_random_bytes (schema extensions) missing';
  END IF;
  IF (SELECT count(*) FROM pg_constraint
       WHERE (conrelid = 'public.mp_orders'::regclass AND conname = 'mp_orders_licence_no_check')
          OR (conrelid = 'public.mp_reports'::regclass AND conname = 'mp_reports_licence_no_check')) <> 2 THEN
    RAISE EXCEPTION 'MP-8080-PRE-005: the licence_no checks of mp_orders / mp_reports are not as 8040 / 8070 made them';
  END IF;
  IF to_regprocedure('public.account_is_live()') IS NULL OR to_regprocedure('public.mp_require_converter()') IS NULL THEN
    RAISE EXCEPTION 'MP-8080-PRE-006: account_is_live() / mp_require_converter() missing';
  END IF;
END
$pre$;

-- ── 5 · who took a photo down ───────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_photos ADD COLUMN removed_by_admin boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.mp_photos.removed_by_admin IS
  'true = an admin took this photo down (admin_mp_photo_decide remove, 20261225_8080): licences stop downloading, held '
  'shares stay held, the preview is swept. A seller''s own withdrawal leaves it false.';
UPDATE public.mp_photos p SET removed_by_admin = true
 WHERE p.status = 'removed'
   AND EXISTS (SELECT 1 FROM public.mp_audit a WHERE a.action = 'photo_remove' AND a.detail ->> 'photo' = p.id::text);

-- ── 8 · licence numbers: both forms valid ───────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_orders
  DROP CONSTRAINT mp_orders_licence_no_check,
  ADD CONSTRAINT mp_orders_licence_no_check
    CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}(-[A-HJ-NP-Z2-9]{4})?$');
ALTER TABLE public.mp_reports
  DROP CONSTRAINT mp_reports_licence_no_check,
  ADD CONSTRAINT mp_reports_licence_no_check
    CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}(-[A-HJ-NP-Z2-9]{4})?$');

-- the next licence number: sequence + 4 random characters (no 0/O, 1/I)
CREATE FUNCTION public.mp_licence_next()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   -- 32 characters: byte % 32 is even
  _b bytea := extensions.gen_random_bytes(4);
  _r text := '';
  _i integer;
BEGIN
  FOR _i IN 0..3 LOOP
    _r := _r || substr(_abc, (get_byte(_b, _i) % 32) + 1, 1);
  END LOOP;
  RETURN '50MM-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
         || lpad(nextval('public.mp_licence_seq')::text, 6, '0') || '-' || _r;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_licence_next() FROM PUBLIC, anon, authenticated;

-- ── 1a · upload done: a real ETag is required ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_photo_uploaded(_id uuid, _etag text, _ok boolean, _fail_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _new text; _et text := btrim(coalesce(_etag, ''), ' "');
BEGIN
  IF _ok IS NOT TRUE AND coalesce(_fail_code, '') NOT IN ('size_mismatch', 'not_an_image', 'missing') THEN
    RAISE EXCEPTION 'MP-PHOTO-031: unknown failure' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _ok AND _et !~ '^[0-9a-f]{32}(-[0-9]{1,5})?$' THEN        -- R2: 32 hex, multipart '<32 hex>-<parts>' (8080)
    RAISE EXCEPTION 'MP-PHOTO-032: the stored file has no usable ETag — upload it again' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _new := CASE WHEN _ok THEN 'queued' ELSE 'failed' END;
  UPDATE public.mp_photos
     SET status = _new, original_etag = CASE WHEN _ok THEN _et ELSE left(_etag, 200) END, uploaded_at = now(),
         fail_code = CASE WHEN _ok THEN NULL ELSE _fail_code END, updated_at = now()
   WHERE id = _id AND seller_id = _uid AND status = 'uploading';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-PHOTO-030: no upload waiting for this photo' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_uploaded(uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_uploaded(uuid, text, boolean, text) TO authenticated;

-- ── 1b + 5 · download: + original_etag (last column), no ETag → refused, admin takedown → refused ───────────────
DROP FUNCTION public.mp_download_claim(uuid, text, text);
CREATE FUNCTION public.mp_download_claim(_order uuid, _ip_hash text DEFAULT NULL, _ua text DEFAULT NULL)
RETURNS TABLE (seller_id uuid, photo_id uuid, mime text, licence_no text, title text, licence text,
               downloads integer, download_limit integer, original_etag text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _o public.mp_orders;
  _ph public.mp_photos;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-DL-001: sign in to download' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order AND o.buyer_id = _uid FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-DL-005: purchase not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status = 'refunded' THEN
    RAISE EXCEPTION 'MP-DL-002: this licence was refunded and can no longer be downloaded' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _o.status NOT IN ('paid', 'released') THEN
    RAISE EXCEPTION 'MP-DL-006: this order is not paid' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _o.downloads >= 5 THEN
    RAISE EXCEPTION 'MP-DL-003: all 5 downloads of this licence are used — contact support' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _ph FROM public.mp_photos WHERE id = _o.photo_id;
  IF _ph.id IS NULL OR _ph.original_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'MP-DL-004: the file is no longer available — contact support' USING ERRCODE = 'no_data_found';
  END IF;
  IF _ph.status = 'removed' AND _ph.removed_by_admin THEN           -- an admin takedown (8080); a seller's own withdrawal is not
    RAISE EXCEPTION 'MP-DL-010: this photo was taken down — contact support' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _ph.original_etag IS NULL THEN                                 -- nothing to compare the stored file with (8080)
    RAISE EXCEPTION 'MP-DL-008: this file cannot be checked — contact support' USING ERRCODE = 'no_data_found';
  END IF;
  IF (SELECT count(*) FROM public.mp_downloads d WHERE d.order_id = _order AND d.at > now() - interval '1 minute') >= 1 THEN
    RAISE EXCEPTION 'MP-DL-007: a download just started — please wait a minute' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.mp_orders o SET downloads = o.downloads + 1 WHERE o.id = _order;
  INSERT INTO public.mp_downloads (order_id, ip_hash, ua)
  VALUES (_order, CASE WHEN _ip_hash ~ '^[0-9a-f]{16,64}$' THEN _ip_hash END, left(nullif(btrim(coalesce(_ua, '')), ''), 300));
  RETURN QUERY SELECT _ph.seller_id, _ph.id, _ph.original_mime, _o.licence_no, _o.title, _o.licence, _o.downloads + 1, 5,
                      _ph.original_etag;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_download_claim(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_download_claim(uuid, text, text) TO authenticated;

-- ── 6 · the ONE coupon check: lock the coupon, count unpaid checkouts too ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_coupon_pick(_code text, _seller uuid, _commission_pct numeric)
RETURNS public.mp_coupons
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _c public.mp_coupons;
  _max integer;
  _k text := upper(btrim(coalesce(_code, '')));
BEGIN
  IF _k !~ '^[A-Z0-9]{4,20}$' THEN
    RAISE EXCEPTION 'MP-COUPON-001: this coupon code is not valid' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _c FROM public.mp_coupons c WHERE c.code = _k FOR UPDATE;   -- one use-count at a time (8080)
  IF _c.id IS NULL OR _c.ended_at IS NOT NULL OR now() < _c.starts_at OR now() >= _c.ends_at THEN
    RAISE EXCEPTION 'MP-COUPON-001: this coupon code is not valid (or has ended)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_coupon_sellers cs
                  WHERE cs.coupon_id = _c.id AND cs.seller_id = _seller AND cs.accepted) THEN
    RAISE EXCEPTION 'MP-COUPON-002: this photographer does not take this coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT s.coupon_max_pct INTO _max FROM public.mp_settings s WHERE s.id;
  IF _c.pct > _max THEN
    RAISE EXCEPTION 'MP-COUPON-003: this coupon is not allowed now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _c.pct + _commission_pct > 90 THEN
    RAISE EXCEPTION 'MP-COUPON-004: this coupon cannot be used with this price' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- uses = paid / released + OTHER buyers' unpaid checkouts still open (the release task expires them at 2 hours);
  -- the caller's own open checkout is not counted, so its reuse / a retry still works
  IF _c.max_uses IS NOT NULL AND (SELECT count(*) FROM public.mp_orders o
                                   WHERE o.coupon_id = _c.id
                                     AND (o.status IN ('paid', 'released')
                                          OR (o.status = 'created' AND o.created_at > now() - interval '2 hours'
                                              AND o.buyer_id IS DISTINCT FROM auth.uid()))) >= _c.max_uses THEN
    RAISE EXCEPTION 'MP-COUPON-005: this coupon has been used up' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN _c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_coupon_pick(text, uuid, numeric) FROM PUBLIC, anon, authenticated;
-- the quote calls the (now locking) pick: it may not run read-only
ALTER FUNCTION public.mp_coupon_quote(uuid, text, text, text) VOLATILE;

-- ── 2 · fresh checks at the moment of payment ──────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_order_precheck(_order uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _p public.mp_photos;
  _c public.mp_coupons;
BEGIN
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order;
  IF _o.id IS NULL THEN RETURN 'not_found'; END IF;
  IF jsonb_typeof(_o.gateway_detail) = 'object' AND _o.gateway_detail ? 'mp_void' THEN RETURN 'voided'; END IF;
  IF _o.status NOT IN ('created', 'expired') THEN RETURN 'not_payable'; END IF;
  SELECT * INTO _p FROM public.mp_photos ph WHERE ph.id = _o.photo_id;
  IF _p.id IS NULL OR _p.status <> 'live' THEN RETURN 'photo_not_live'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mp_sellers s JOIN public.profiles pr ON pr.id = s.user_id
                  WHERE s.user_id = _o.seller_id AND s.status = 'approved' AND NOT pr.is_suspended AND NOT pr.is_banned) THEN
    RETURN 'seller_not_approved';
  END IF;
  IF _o.coupon_id IS NOT NULL THEN
    SELECT * INTO _c FROM public.mp_coupons c WHERE c.id = _o.coupon_id FOR UPDATE;
    IF _c.id IS NULL OR _c.ended_at IS NOT NULL OR now() >= _c.ends_at THEN RETURN 'coupon_ended'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.mp_coupon_sellers cs
                    WHERE cs.coupon_id = _c.id AND cs.seller_id = _o.seller_id AND cs.accepted) THEN
      RETURN 'coupon_not_accepted';
    END IF;
    IF _c.max_uses IS NOT NULL AND (SELECT count(*) FROM public.mp_orders x
                                     WHERE x.coupon_id = _c.id AND x.id <> _o.id
                                       AND x.status IN ('paid', 'released')) >= _c.max_uses THEN
      RETURN 'coupon_used_up';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x
              WHERE x.buyer_id = _o.buyer_id AND x.photo_id = _o.photo_id AND x.licence = _o.licence
                AND x.status IN ('paid', 'released') AND x.id <> _o.id) THEN
    RETURN 'already_owned';
  END IF;
  RETURN 'ok';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_precheck(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_precheck(uuid) TO service_role;

-- a refused payment: the order is closed for good (status 'expired' + gateway_detail.mp_void); safe to call twice
CREATE FUNCTION public.mp_order_void(_order uuid, _payment_ref text, _reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _why text := left(nullif(btrim(coalesce(_reason, '')), ''), 200);
  _ref text := left(nullif(btrim(coalesce(_payment_ref, '')), ''), 700);
BEGIN
  IF _why IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-042: give the reason' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF jsonb_typeof(_o.gateway_detail) = 'object' AND _o.gateway_detail ? 'mp_void' THEN
    RETURN 'already_voided';
  END IF;
  IF _o.status NOT IN ('created', 'expired') THEN
    RAISE EXCEPTION 'MP-PAY-041: this order is already % — reverse it (mp_order_reverse) instead', _o.status
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_orders o
     SET status = 'expired',
         gateway_detail = CASE WHEN jsonb_typeof(o.gateway_detail) = 'object' THEN o.gateway_detail ELSE '{}'::jsonb END
                          || jsonb_build_object('mp_void', jsonb_build_object('reason', _why, 'payment_ref', _ref, 'at', now()))
   WHERE o.id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (NULL, 'order_void', _o.seller_id, jsonb_build_object('order', _o.id, 'from', _o.status, 'reason', _why,
          'payment_ref', _ref));
  RETURN 'voided';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_void(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_void(uuid, text, text) TO service_role;

-- ── 2 + 8 · Razorpay payment: same answer twice first, then the fresh checks; new licence form ─────────────────
CREATE OR REPLACE FUNCTION public.mp_order_paid(_order uuid, _gateway_order_id text, _payment_id text, _paid_minor bigint,
                                     _fee_minor bigint, _tax_minor bigint, _detail jsonb DEFAULT NULL)
RETURNS TABLE (status text, licence_no text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _s record;
  _hold integer;
  _no text;
  _chk text;
BEGIN
  IF _payment_id IS NULL OR _payment_id !~ '^pay_[A-Za-z0-9]{6,40}$' THEN
    RAISE EXCEPTION 'MP-PAY-006: not a Razorpay payment id' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders WHERE id = _order FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status IN ('paid', 'released', 'refunded') THEN
    IF _o.gateway_payment_id = _payment_id THEN                      -- the same payment again: same answer
      RETURN QUERY SELECT _o.status, _o.licence_no;
      RETURN;
    END IF;
    RAISE EXCEPTION 'MP-PAY-002: this order is already paid by another payment' USING ERRCODE = 'unique_violation';
  END IF;
  IF _o.gateway_order_id IS DISTINCT FROM _gateway_order_id THEN
    RAISE EXCEPTION 'MP-PAY-003: the payment belongs to another Razorpay order' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x WHERE x.gateway_payment_id = _payment_id) THEN
    RAISE EXCEPTION 'MP-PAY-004: this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  IF _paid_minor IS DISTINCT FROM _o.due_minor THEN                  -- due = shown price less the coupon (8050)
    RAISE EXCEPTION 'MP-PAY-005: paid % but the order is %', _paid_minor, _o.due_minor USING ERRCODE = 'check_violation';
  END IF;
  IF _fee_minor IS NULL OR _fee_minor < 0 OR _tax_minor IS NULL OR _tax_minor < 0 OR _tax_minor > _fee_minor THEN
    RAISE EXCEPTION 'MP-PAY-008: the payment fee is not known yet' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _chk := public.mp_order_precheck(_order);                          -- fresh checks at the moment of payment (8080)
  IF _chk IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'MP-PAY-040: this sale can no longer go ahead (%) — void the order and refund the payment', _chk
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _paid_minor, _fee_minor, _o.commission_pct);
  SELECT hold_days INTO _hold FROM public.mp_settings WHERE id;
  _no := public.mp_licence_next();                                   -- 50MM-YYYY-NNNNNN-XXXX (8080)
  UPDATE public.mp_orders
     SET status = 'paid', gateway_payment_id = _payment_id, gateway_detail = _detail, paid_minor = _paid_minor,
         fee_minor = _fee_minor, tax_minor = _tax_minor, commission_minor = _s.commission_paise,
         photographer_minor = _s.photographer_paise, licence_no = _no, paid_at = now(),
         hold_until = now() + make_interval(days => _hold)
   WHERE id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_o.buyer_id, 'order_paid', _o.seller_id, jsonb_build_object('order', _o.id, 'licence_no', _no,
          'currency', _o.currency, 'paid_minor', _paid_minor, 'fee_minor', _fee_minor,
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise,
          'discount_pct', _o.discount_pct));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) TO service_role;

-- ── 2 + 8 · store purchase: same answer twice first, then the fresh checks; new licence form ──────────────────
CREATE OR REPLACE FUNCTION public.mp_store_paid(_order uuid, _store text, _product_id text, _store_order_id text, _token text,
                                     _detail jsonb DEFAULT NULL)
RETURNS TABLE (status text, licence_no text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _set public.mp_settings;
  _fee bigint;
  _s record;
  _no text;
  _chk text;
BEGIN
  IF _store IS NULL OR _store NOT IN ('google_play', 'app_store') THEN
    RAISE EXCEPTION 'MP-PAY-020: unknown store' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _token IS NULL
     OR (_store = 'google_play' AND (_token !~ '^[A-Za-z0-9._-]+$' OR char_length(_token) NOT BETWEEN 20 AND 700))
     OR (_store = 'app_store' AND _token !~ '^[0-9]{6,40}$') THEN
    RAISE EXCEPTION 'MP-PAY-021: not a purchase token of that store' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.id IS NULL OR _o.gateway IS DISTINCT FROM _store THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status IN ('paid', 'released', 'refunded') THEN
    IF _o.gateway_payment_id = _token THEN                         -- the same purchase again: same answer
      RETURN QUERY SELECT _o.status, _o.licence_no;
      RETURN;
    END IF;
    RAISE EXCEPTION 'MP-PAY-002: this order is already paid by another payment' USING ERRCODE = 'unique_violation';
  END IF;
  IF _product_id IS DISTINCT FROM public.mp_store_product(_o.currency, _o.due_minor) THEN
    RAISE EXCEPTION 'MP-PAY-022: the store product does not match this order' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_orders x WHERE x.gateway_payment_id = _token) THEN
    RAISE EXCEPTION 'MP-PAY-004: this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  _chk := public.mp_order_precheck(_order);                        -- fresh checks at the moment of payment (8080)
  IF _chk IS DISTINCT FROM 'ok' THEN
    RAISE EXCEPTION 'MP-PAY-040: this sale can no longer go ahead (%) — void the order and refund the purchase', _chk
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  _fee := round(_o.due_minor * _set.store_fee_pct / 100)::bigint;
  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _o.due_minor, _fee, _o.commission_pct);
  _no := public.mp_licence_next();                                 -- 50MM-YYYY-NNNNNN-XXXX (8080)
  UPDATE public.mp_orders o
     SET status = 'paid', gateway_order_id = coalesce(_store_order_id, o.gateway_order_id), gateway_payment_id = _token,
         gateway_detail = coalesce(_detail, '{}'::jsonb) || jsonb_build_object('product_id', _product_id,
                          'store_fee_pct', _set.store_fee_pct),
         paid_minor = _o.due_minor, fee_minor = _fee, tax_minor = 0, commission_minor = _s.commission_paise,
         photographer_minor = _s.photographer_paise, licence_no = _no, paid_at = now(),
         hold_until = now() + make_interval(days => _set.hold_days)
   WHERE o.id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_o.buyer_id, 'order_paid', _o.seller_id, jsonb_build_object('order', _o.id, 'licence_no', _no, 'store', _store,
          'currency', _o.currency, 'paid_minor', _o.due_minor, 'fee_minor', _fee,
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise,
          'discount_pct', _o.discount_pct));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_store_paid(uuid, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_store_paid(uuid, text, text, text, text, jsonb) TO service_role;

-- ── 3 · refund / chargeback reported by the payment gateway (no admin) ─────────────────────────────────────────
CREATE FUNCTION public.mp_order_reverse(_order uuid, _gateway_ref text, _reason text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o public.mp_orders;
  _why text := left(nullif(btrim(coalesce(_reason, '')), ''), 480);
  _ref text := left(nullif(btrim(coalesce(_gateway_ref, '')), ''), 200);
  _n text;
  _short boolean := false;
  _e text;
BEGIN
  IF _why IS NULL THEN
    RAISE EXCEPTION 'MP-REFUND-010: give the reason' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _n := 'gateway: ' || _why;                                         -- at most 489 characters (refund_note ≤ 500)
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status = 'refunded' THEN RETURN 'already_refunded'; END IF;
  IF _o.status NOT IN ('paid', 'released') THEN RETURN 'not_paid'; END IF;   -- e.g. a voided order's refund event
  IF _o.status = 'released' AND _o.wallet_usd > 0 THEN
    BEGIN
      PERFORM public.wallet_transaction(_o.seller_id, 'marketplace_refund', -_o.wallet_usd,
        'Refund of photo sale — ' || _o.title || ' (' || _o.licence_no || ')', _o.id, 'mp_order',
        jsonb_build_object('licence_no', _o.licence_no, 'reason', _n, 'gateway_ref', _ref));
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
      _short := true;                                                 -- never fail: the licence must stop anyway
    END;
  END IF;
  UPDATE public.mp_orders o SET status = 'refunded', refunded_at = now(), refunded_by = NULL, refund_note = _n
   WHERE o.id = _order;
  IF _short THEN
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (NULL, 'reverse_wallet_short', _o.seller_id, jsonb_build_object('order', _o.id, 'owed_usd', _o.wallet_usd,
            'licence_no', _o.licence_no, 'gateway_ref', _ref, 'reason', _n, 'error', left(_e, 300)));
  END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (NULL, 'order_reverse', _o.seller_id, jsonb_build_object('order', _o.id, 'from', _o.status, 'reason', _n,
          'gateway_ref', _ref, 'wallet_short', _short,
          'wallet_usd_back', CASE WHEN _o.status = 'released' AND NOT _short THEN _o.wallet_usd END));
  RETURN 'refunded';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_reverse(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_reverse(uuid, text, text) TO service_role;

-- the order of a gateway event: by payment id, else by gateway order id; NULL when unknown or the two disagree
CREATE FUNCTION public.mp_order_by_gateway(_payment_id text, _gateway_order_id text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _pid text := nullif(btrim(coalesce(_payment_id, '')), '');
  _gid text := nullif(btrim(coalesce(_gateway_order_id, '')), '');
  _a uuid;
  _b uuid;
BEGIN
  IF _pid IS NOT NULL THEN
    SELECT o.id INTO _a FROM public.mp_orders o WHERE o.gateway_payment_id = _pid;
  END IF;
  IF _gid IS NOT NULL THEN
    SELECT o.id INTO _b FROM public.mp_orders o WHERE o.gateway_order_id = _gid;
  END IF;
  IF _a IS NOT NULL AND _b IS NOT NULL AND _a <> _b THEN
    RETURN NULL;
  END IF;
  RETURN coalesce(_a, _b);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_by_gateway(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_by_gateway(text, text) TO service_role;

-- ── 4 · release only clean shares ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_release_run(_p jsonb DEFAULT '{}'::jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _o record;
  _rate numeric := public.mp_usd_rate();
  _usd numeric(12,2);
  _txn uuid;
  _n integer := 0;
  _e text;
BEGIN
  UPDATE public.mp_orders SET status = 'expired' WHERE status = 'created' AND created_at < now() - interval '2 hours';

  FOR _o IN
    SELECT o.id, o.seller_id, o.currency, o.photographer_minor, o.title, o.licence, o.licence_no
      FROM public.mp_orders o
     WHERE o.status = 'paid' AND o.hold_until <= now() AND o.seller_id IS NOT NULL
       -- 8080: held until the admin decides when the seller is not approved now, the photo was taken down by an
       -- admin, or the photo has an open report / open theft flag
       AND EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = o.seller_id AND s.status = 'approved')
       AND NOT EXISTS (SELECT 1 FROM public.mp_photos ph
                        WHERE ph.id = o.photo_id AND ph.status = 'removed' AND ph.removed_by_admin)
       AND NOT EXISTS (SELECT 1 FROM public.mp_reports r WHERE r.photo_id = o.photo_id AND r.status IN ('new', 'in_review'))
       AND NOT EXISTS (SELECT 1 FROM public.mp_theft_flags f WHERE f.photo_id = o.photo_id AND f.status = 'open')
     ORDER BY o.hold_until
     LIMIT 200
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF _o.currency = 'inr' AND _rate IS NULL THEN
        RAISE WARNING 'MP-RELEASE-001: no Wallet rate (site_settings usd_to_inr_rate) — ₹ share % waits', _o.id;
        CONTINUE;
      END IF;
      _usd := CASE WHEN _o.currency = 'usd' THEN round(_o.photographer_minor / 100.0, 2)
                   ELSE round(_o.photographer_minor / 100.0 / _rate, 2) END;
      _txn := NULL;
      IF _usd > 0 THEN
        _txn := public.wallet_transaction(
          _o.seller_id, 'marketplace_sale', _usd,
          'Photo sale — ' || _o.title || ' (' || _o.licence || ' licence ' || _o.licence_no || ')',
          _o.id, 'mp_order',
          jsonb_build_object('currency', _o.currency, 'amount_minor', _o.photographer_minor,
                             'usd_rate', CASE WHEN _o.currency = 'inr' THEN _rate END, 'licence_no', _o.licence_no));
      END IF;
      UPDATE public.mp_orders
         SET status = 'released', released_at = now(), wallet_usd = _usd, wallet_txn_id = _txn,
             usd_rate = CASE WHEN _o.currency = 'inr' THEN _rate END
       WHERE id = _o.id;
      INSERT INTO public.mp_audit (actor, action, target_user, detail)
      VALUES (NULL, 'order_release', _o.seller_id, jsonb_build_object('order', _o.id, 'wallet_usd', _usd,
              'usd_rate', CASE WHEN _o.currency = 'inr' THEN _rate END));
      _n := _n + 1;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
      RAISE WARNING 'MP-RELEASE-002: order % not released: %', _o.id, _e;
    END;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_release_run(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_release_run(jsonb) TO service_role;

-- ── 7 + 11 · seller edit: a changed live photo goes back to review; a swept rejected photo is re-previewed ─────
CREATE OR REPLACE FUNCTION public.mp_photo_update(_id uuid, _title text, _description text, _tags text[], _price_std integer,
                                       _price_ext integer, _model_release boolean, _property_release boolean,
                                       _price_std_usd integer DEFAULT NULL, _price_ext_usd integer DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_seller();
  _p public.mp_photos;
  _new text;
  _back boolean := false;
  _tags_c text[] := public.mp_clean_tags(_tags);
BEGIN
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id AND seller_id = _uid FOR UPDATE;
  IF _p.id IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-040: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _p.status NOT IN ('review', 'rejected', 'live') THEN
    RAISE EXCEPTION 'MP-PHOTO-041: this photo cannot be edited while it is %', _p.status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext, _price_std_usd, _price_ext_usd);
  -- 8080: what the admin approved (words, tags, releases) changed on a live photo → it is reviewed again
  IF _p.status = 'live' AND (btrim(_title) IS DISTINCT FROM _p.title
       OR nullif(btrim(coalesce(_description, '')), '') IS DISTINCT FROM _p.description
       OR _tags_c IS DISTINCT FROM _p.tags
       OR coalesce(_model_release, false) IS DISTINCT FROM _p.model_release
       OR coalesce(_property_release, false) IS DISTINCT FROM _p.property_release) THEN
    _back := true;
  END IF;
  _new := CASE WHEN _p.status = 'rejected' AND _p.preview_key IS NULL THEN 'queued'   -- preview swept (8080): make it again
               WHEN _p.status = 'rejected' OR _back THEN 'review'
               ELSE _p.status END;
  UPDATE public.mp_photos
     SET title = btrim(_title), description = nullif(btrim(coalesce(_description, '')), ''), tags = _tags_c,
         price_std = _price_std, price_ext = _price_ext, price_std_usd = _price_std_usd, price_ext_usd = _price_ext_usd,
         model_release = coalesce(_model_release, false), property_release = coalesce(_property_release, false),
         status = _new,
         reviewed_at = CASE WHEN _back THEN NULL ELSE reviewed_at END,
         reviewed_by = CASE WHEN _back THEN NULL ELSE reviewed_by END,
         review_note = CASE WHEN _back THEN NULL ELSE review_note END,
         claim_token = CASE WHEN _new = 'queued' THEN NULL ELSE claim_token END,
         claimed_at  = CASE WHEN _new = 'queued' THEN NULL ELSE claimed_at END,
         attempts    = CASE WHEN _new = 'queued' THEN 0 ELSE attempts END,
         updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _p.status = 'rejected' THEN 'photo_resubmit' WHEN _back THEN 'photo_back_to_review' ELSE 'photo_edit' END,
          _uid,
          jsonb_build_object('photo', _id, 'price_std', _price_std, 'price_ext', _price_ext,
                             'price_std_usd', _price_std_usd, 'price_ext_usd', _price_ext_usd)
          || CASE WHEN _new IS DISTINCT FROM _p.status THEN jsonb_build_object('from', _p.status, 'to', _new)
                  ELSE '{}'::jsonb END);
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) TO authenticated;

-- ── 5 + 9 · admin decision: copies / flagged photos need an override; a takedown is marked ─────────────────────
DROP FUNCTION public.admin_mp_photo_decide(uuid, text, text);
CREATE FUNCTION public.admin_mp_photo_decide(_id uuid, _decision text, _note text DEFAULT NULL, _override boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _p public.mp_photos;
  _new text;
  _n text := nullif(btrim(coalesce(_note, '')), '');
  _flags integer;
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _n IS NOT NULL AND char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-ADMIN-003: note: 500 characters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MP-ADMIN-010: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  _new := CASE
    WHEN _decision = 'approve' AND _p.status = 'review'                         THEN 'live'
    WHEN _decision = 'reject'  AND _p.status IN ('review', 'live')              THEN 'rejected'
    WHEN _decision = 'remove'  AND _p.status IN ('review', 'live', 'rejected')  THEN 'removed'
  END;
  IF _new IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-011: cannot % a photo that is %', coalesce(_decision, '?'), _p.status USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _decision IN ('reject', 'remove') AND _n IS NULL THEN
    RAISE EXCEPTION 'MP-ADMIN-007: write the reason (the member sees it)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new = 'live' AND NOT EXISTS (SELECT 1 FROM public.mp_sellers s WHERE s.user_id = _p.seller_id AND s.status = 'approved') THEN
    RAISE EXCEPTION 'MP-ADMIN-012: the photographer is not an approved seller now' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new = 'live' THEN                                              -- 8080: a copy or a flagged photo needs an override
    SELECT count(*) INTO _flags FROM public.mp_theft_flags f WHERE f.photo_id = _id AND f.status = 'open';
    IF _p.dup_of IS NOT NULL OR _flags > 0 THEN
      IF _override IS NOT TRUE THEN
        RAISE EXCEPTION 'MP-ADMIN-013: this photo is a copy of another photo or has an open theft flag — check it first, or approve with override'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      INSERT INTO public.mp_audit (actor, action, target_user, detail)
      VALUES (_uid, 'photo_approve_override', _p.seller_id,
              jsonb_build_object('photo', _id, 'dup_of', _p.dup_of, 'open_theft_flags', _flags, 'note', _n));
    END IF;
  END IF;
  UPDATE public.mp_photos
     SET status = _new, review_note = _n, reviewed_at = now(), reviewed_by = _uid,
         removed_at = CASE WHEN _new = 'removed' THEN now() ELSE removed_at END,
         removed_by_admin = CASE WHEN _new = 'removed' THEN true ELSE removed_by_admin END,
         updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_' || _decision, _p.seller_id, jsonb_build_object('photo', _id, 'from', _p.status, 'note', _n));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_decide(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_decide(uuid, text, text, boolean) TO authenticated;

-- ── 8 + 10 · reports: live accounts only; both licence forms ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_report_submit(_kind text, _photo uuid, _licence_no text, _where text, _details text, _email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _d text := btrim(coalesce(_details, ''));
  _w text := nullif(btrim(coalesce(_where, '')), '');
  _l text := nullif(upper(btrim(coalesce(_licence_no, ''))), '');
  _e text := nullif(lower(btrim(coalesce(_email, ''))), '');
  _id uuid;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN                -- 8080: a deleted account cannot report
    RAISE EXCEPTION 'MP-REPORT-001: sign in to report' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('stolen_elsewhere', 'not_the_owner', 'licence_misuse', 'other') THEN
    RAISE EXCEPTION 'MP-REPORT-002: choose what the report is about' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_d) < 20 OR char_length(_d) > 3000 THEN
    RAISE EXCEPTION 'MP-REPORT-003: describe the problem in 20 to 3000 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _w IS NOT NULL AND (_w !~ '^https?://[^\s]+$' OR char_length(_w) > 500) THEN
    RAISE EXCEPTION 'MP-REPORT-004: the address must start with http:// or https://' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _l IS NOT NULL AND _l !~ '^50MM-[0-9]{4}-[0-9]{6,}(-[A-HJ-NP-Z2-9]{4})?$' THEN
    RAISE EXCEPTION 'MP-REPORT-005: a licence number looks like 50MM-2026-000001-ABCD' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _e IS NOT NULL AND (_e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(_e) > 200) THEN
    RAISE EXCEPTION 'MP-REPORT-006: that e-mail address does not look right' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _photo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.id = _photo) THEN
    RAISE EXCEPTION 'MP-REPORT-007: that marketplace photo was not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _photo IS NULL AND _w IS NULL AND _l IS NULL THEN
    RAISE EXCEPTION 'MP-REPORT-008: name the photo, the licence number or where you saw it' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (SELECT count(*) FROM public.mp_reports r WHERE r.reporter = _uid AND r.created_at > now() - interval '24 hours') >= 5 THEN
    RAISE EXCEPTION 'MP-REPORT-009: at most 5 reports a day — try again tomorrow' USING ERRCODE = 'program_limit_exceeded';
  END IF;
  INSERT INTO public.mp_reports (reporter, kind, photo_id, licence_no, where_url, details, contact_email)
  VALUES (_uid, _kind, _photo, _l, _w, _d, _e) RETURNING id INTO _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'report_submit', NULL, jsonb_build_object('report', _id, 'kind', _kind, 'photo', _photo));
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_report_submit(text, uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_report_submit(text, uuid, text, text, text, text) TO authenticated;

-- ── 11 · public previews of rejected / taken-down photos (converter account only) ──────────────────────────────
CREATE FUNCTION public.mp_preview_sweep_list(_limit integer DEFAULT 20)
RETURNS TABLE (photo_id uuid, preview_key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_converter();
  RETURN QUERY
    SELECT p.id, p.preview_key FROM public.mp_photos p
     WHERE p.preview_key IS NOT NULL
       AND ((p.status = 'removed' AND p.removed_by_admin)
         OR (p.status = 'rejected' AND p.reviewed_at < now() - interval '7 days'))
     ORDER BY p.updated_at, p.id
     LIMIT least(greatest(coalesce(_limit, 20), 1), 200);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_sweep_list(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_sweep_list(integer) TO authenticated;

CREATE FUNCTION public.mp_preview_sweep_done(_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _n integer;
BEGIN
  PERFORM public.mp_require_converter();
  UPDATE public.mp_photos
     SET preview_key = NULL, updated_at = now()
   WHERE id = ANY (coalesce(_ids, '{}')) AND preview_key IS NOT NULL
     AND ((status = 'removed' AND removed_by_admin)
       OR (status = 'rejected' AND reviewed_at < now() - interval '7 days'));
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_preview_sweep_done(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_preview_sweep_done(uuid[]) TO authenticated;

-- ── 12 · buying: the app refusals never point to another way to pay (Apple 3.1.1) ──────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_order_place(_photo uuid, _licence text, _currency text, _coupon text DEFAULT NULL,
                                      _channel text DEFAULT 'web')
RETURNS TABLE (order_id uuid, amount_minor bigint, currency text, title text, gateway_order_id text, product_id text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _p public.mp_photos;
  _set public.mp_settings;
  _price integer;
  _minor bigint;
  _o public.mp_orders;
  _c public.mp_coupons;
  _pct numeric;
  _due bigint;
  _product text;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = _uid AND (pr.is_suspended OR pr.is_banned)) THEN
    RAISE EXCEPTION 'MP-ORDER-002: this account cannot buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') OR _currency IS NULL OR _currency NOT IN ('inr', 'usd')
     OR _channel IS NULL OR _channel NOT IN ('web', 'android', 'ios') THEN
    RAISE EXCEPTION 'MP-ORDER-007: choose a licence and a currency' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT ph.* INTO _p FROM public.mp_photos ph
    JOIN public.mp_sellers s ON s.user_id = ph.seller_id AND s.status = 'approved'
    JOIN public.profiles pr ON pr.id = ph.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
   WHERE ph.id = _photo AND ph.status = 'live';
  IF _p.id IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-008: this photo is not for sale' USING ERRCODE = 'no_data_found';
  END IF;
  IF _p.seller_id = _uid THEN
    RAISE EXCEPTION 'MP-ORDER-003: you cannot buy your own photo' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _price := CASE WHEN _currency = 'inr' THEN CASE WHEN _licence = 'standard' THEN _p.price_std ELSE _p.price_ext END
                 ELSE CASE WHEN _licence = 'standard' THEN _p.price_std_usd ELSE _p.price_ext_usd END END;
  IF _price IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-004: this photo is not sold in %', CASE WHEN _currency = 'inr' THEN '₹' ELSE '$' END
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _minor := CASE WHEN _currency = 'inr' THEN _price::bigint * 100 ELSE _price::bigint END;   -- ₹ whole rupees, $ cents

  IF EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence
                AND o.status IN ('paid', 'released')) THEN
    RAISE EXCEPTION 'MP-ORDER-005: you already own this licence — see My purchases' USING ERRCODE = 'unique_violation';
  END IF;

  SELECT * INTO _set FROM public.mp_settings WHERE id;
  _pct := CASE WHEN _currency = 'inr' THEN _set.commission_pct ELSE _set.commission_pct_usd END;
  IF nullif(btrim(coalesce(_coupon, '')), '') IS NOT NULL THEN       -- a coupon only if THIS photographer accepted it
    _c := public.mp_coupon_pick(_coupon, _p.seller_id, _pct);
  END IF;
  _due := _minor - (_minor * coalesce(_c.pct, 0)) / 100;
  -- in the apps the store sells fixed price steps: the amount must BE one of Admin's steps (8060)
  IF _channel <> 'web' THEN
    _product := public.mp_store_product(_currency, _due);
    -- the store's cut is larger than Razorpay's: coupon + commission + store % must leave the photographer a share
    IF _c.id IS NOT NULL AND _c.pct + _pct + _set.store_fee_pct > 95 THEN
      _product := NULL;
    END IF;
    IF _product IS NULL THEN                                         -- 8080: no pointer to another way to pay (Apple 3.1.1)
      IF _c.id IS NOT NULL THEN
        RAISE EXCEPTION 'MP-APP-002: this coupon cannot be used in the app' USING ERRCODE = 'invalid_parameter_value';
      END IF;
      RAISE EXCEPTION 'MP-APP-001: this photo cannot be bought in the app right now' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;

  -- the same unpaid checkout again within 30 minutes reuses its order (no new Razorpay order every click)
  SELECT o.* INTO _o FROM public.mp_orders o
   WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence AND o.currency = _currency
     AND o.status = 'created' AND o.shown_minor = _minor AND o.created_at > now() - interval '30 minutes'
     AND o.coupon_id IS NOT DISTINCT FROM _c.id AND o.commission_pct = _pct AND o.channel = _channel
   ORDER BY o.created_at DESC LIMIT 1;
  IF _o.id IS NOT NULL THEN
    RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id, _product;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct,
                                coupon_id, discount_pct, channel, gateway)
  VALUES (_uid, _p.seller_id, _p.id, _p.title, _licence, _currency, _minor, _pct, _c.id, coalesce(_c.pct, 0), _channel,
          CASE _channel WHEN 'web' THEN 'razorpay' WHEN 'android' THEN 'google_play' ELSE 'app_store' END)
  RETURNING * INTO _o;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_place', _p.seller_id, jsonb_build_object('order', _o.id, 'photo', _p.id, 'licence', _licence,
          'currency', _currency, 'shown_minor', _minor, 'coupon', _c.code, 'due_minor', _o.due_minor, 'channel', _channel));
  RETURN QUERY SELECT _o.id, _o.due_minor, _o.currency, _o.title, _o.gateway_order_id, _product;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_place(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_place(uuid, text, text, text, text) TO authenticated;

DO $post$
DECLARE _sig text;
BEGIN
  -- the four payment-server functions: service role only
  FOREACH _sig IN ARRAY ARRAY['public.mp_order_precheck(uuid)', 'public.mp_order_void(uuid, text, text)',
                              'public.mp_order_reverse(uuid, text, text)', 'public.mp_order_by_gateway(text, text)'] LOOP
    IF has_function_privilege('anon', _sig, 'EXECUTE') OR has_function_privilege('authenticated', _sig, 'EXECUTE')
       OR NOT has_function_privilege('service_role', _sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8080-POST-001: % is not service-role only', _sig;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.mp_licence_next()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_licence_next()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_preview_sweep_list(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_preview_sweep_done(uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_coupon_pick(text, uuid, numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8080-POST-002: a function is callable beyond the plan';
  END IF;
  IF to_regprocedure('public.admin_mp_photo_decide(uuid, text, text)') IS NOT NULL
     OR to_regprocedure('public.admin_mp_photo_decide(uuid, text, text, boolean)') IS NULL
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_photo_decide(uuid, text, text, boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8080-POST-003: admin_mp_photo_decide signature not as planned';
  END IF;
  IF (SELECT p.proargnames[array_upper(p.proargnames, 1)] FROM pg_proc p
       WHERE p.oid = 'public.mp_download_claim(uuid, text, text)'::regprocedure) IS DISTINCT FROM 'original_etag' THEN
    RAISE EXCEPTION 'MP-8080-POST-004: mp_download_claim does not end with original_etag';
  END IF;
  IF (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_coupon_pick(text, uuid, numeric)'::regprocedure) <> 'v'
     OR (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_coupon_quote(uuid, text, text, text)'::regprocedure) <> 'v' THEN
    RAISE EXCEPTION 'MP-8080-POST-005: the coupon pick / quote are still read-only';
  END IF;
  IF pg_get_constraintdef((SELECT c.oid FROM pg_constraint c WHERE c.conrelid = 'public.mp_orders'::regclass
                                       AND c.conname = 'mp_orders_licence_no_check')) NOT LIKE '%A-HJ-NP-Z2-9%'
     OR pg_get_constraintdef((SELECT c.oid FROM pg_constraint c WHERE c.conrelid = 'public.mp_reports'::regclass
                                          AND c.conname = 'mp_reports_licence_no_check')) NOT LIKE '%A-HJ-NP-Z2-9%' THEN
    RAISE EXCEPTION 'MP-8080-POST-006: licence_no checks not widened';
  END IF;
  IF public.mp_licence_next() !~ '^50MM-[0-9]{4}-[0-9]{6,}-[A-HJ-NP-Z2-9]{4}$' THEN
    RAISE EXCEPTION 'MP-8080-POST-007: licence numbers are not in the new form';
  END IF;
  IF pg_get_functiondef('public.mp_order_place(uuid, text, text, text, text)'::regprocedure) ILIKE '%website%' THEN
    RAISE EXCEPTION 'MP-8080-POST-008: an app refusal still mentions the website';
  END IF;
  RAISE NOTICE 'MP-8080: marketplace hardening applied (12 changes)';
END
$post$;

COMMIT;
