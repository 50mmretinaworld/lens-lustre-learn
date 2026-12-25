-- ROLLBACK · 20261225_8080 marketplace hardening.
-- Puts back every function 8080 changed exactly as its latest earlier unit wrote it (text copied from that file):
--   mp_photo_uploaded (8010) · mp_download_claim (8040, DROP + CREATE: one column fewer) · mp_coupon_pick (8050,
--   STABLE again) · mp_coupon_quote (STABLE again) · mp_order_paid (8050) · mp_store_paid (8061) · mp_release_run
--   (8040) · mp_photo_update (8030) · admin_mp_photo_decide (8010, DROP + CREATE: 3 arguments) · mp_report_submit
--   (8070) · mp_order_place (8060).
-- Drops what 8080 added: mp_order_precheck, mp_order_void, mp_order_reverse, mp_order_by_gateway,
--   mp_preview_sweep_list, mp_preview_sweep_done, mp_licence_next, column mp_photos.removed_by_admin (the takedowns
--   stay readable in mp_audit 'photo_remove').
-- The licence_no checks of mp_orders / mp_reports go back to the 8040 / 8070 form ONLY when no licence number of
--   the 8080 form (…-XXXX) exists; otherwise the wider checks are KEPT (the old ones would refuse those rows) and
--   a NOTICE says so.
-- NOTE: after this, an order voided by mp_order_void (status 'expired', gateway_detail.mp_void) could again be paid
--   late by the 8050 mp_order_paid; the count is printed.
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
  IF to_regprocedure('public.mp_order_precheck(uuid)') IS NULL
     OR to_regprocedure('public.admin_mp_photo_decide(uuid, text, text, boolean)') IS NULL THEN
    RAISE EXCEPTION 'ROLLBACK 8080 REFUSED: 8080 is not applied';
  END IF;
  RAISE NOTICE 'ROLLBACK 8080: % voided order(s) become payable late again',
    (SELECT count(*) FROM public.mp_orders WHERE jsonb_typeof(gateway_detail) = 'object' AND gateway_detail ? 'mp_void');
END
$pre$;

-- ── mp_photo_uploaded · as 20261224_8010 ─────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_photo_uploaded(_id uuid, _etag text, _ok boolean, _fail_code text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _new text;
BEGIN
  IF _ok IS NOT TRUE AND coalesce(_fail_code, '') NOT IN ('size_mismatch', 'not_an_image', 'missing') THEN
    RAISE EXCEPTION 'MP-PHOTO-031: unknown failure' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _new := CASE WHEN _ok THEN 'queued' ELSE 'failed' END;
  UPDATE public.mp_photos
     SET status = _new, original_etag = left(_etag, 200), uploaded_at = now(),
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

-- ── mp_download_claim · as 20261224_8040 ─────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_download_claim(uuid, text, text);
CREATE FUNCTION public.mp_download_claim(_order uuid, _ip_hash text DEFAULT NULL, _ua text DEFAULT NULL)
RETURNS TABLE (seller_id uuid, photo_id uuid, mime text, licence_no text, title text, licence text,
               downloads integer, download_limit integer)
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
  IF (SELECT count(*) FROM public.mp_downloads d WHERE d.order_id = _order AND d.at > now() - interval '1 minute') >= 1 THEN
    RAISE EXCEPTION 'MP-DL-007: a download just started — please wait a minute' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.mp_orders o SET downloads = o.downloads + 1 WHERE o.id = _order;
  INSERT INTO public.mp_downloads (order_id, ip_hash, ua)
  VALUES (_order, CASE WHEN _ip_hash ~ '^[0-9a-f]{16,64}$' THEN _ip_hash END, left(nullif(btrim(coalesce(_ua, '')), ''), 300));
  RETURN QUERY SELECT _ph.seller_id, _ph.id, _ph.original_mime, _o.licence_no, _o.title, _o.licence, _o.downloads + 1, 5;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_download_claim(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_download_claim(uuid, text, text) TO authenticated;

-- ── mp_coupon_pick · as 20261224_8050 (STABLE, no lock) ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_coupon_pick(_code text, _seller uuid, _commission_pct numeric)
RETURNS public.mp_coupons
LANGUAGE plpgsql
STABLE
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
  SELECT * INTO _c FROM public.mp_coupons c WHERE c.code = _k;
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
  IF _c.max_uses IS NOT NULL AND (SELECT count(*) FROM public.mp_orders o
                                   WHERE o.coupon_id = _c.id AND o.status IN ('paid', 'released')) >= _c.max_uses THEN
    RAISE EXCEPTION 'MP-COUPON-005: this coupon has been used up' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN _c;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_coupon_pick(text, uuid, numeric) FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.mp_coupon_quote(uuid, text, text, text) STABLE;

-- ── mp_order_paid · as 20261224_8050 ─────────────────────────────────────────────────────────────────────────────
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

  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _paid_minor, _fee_minor, _o.commission_pct);
  SELECT hold_days INTO _hold FROM public.mp_settings WHERE id;
  _no := '50MM-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
         || lpad(nextval('public.mp_licence_seq')::text, 6, '0');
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

-- ── mp_store_paid · as 20261224_8061 ─────────────────────────────────────────────────────────────────────────────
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
  SELECT * INTO _set FROM public.mp_settings s WHERE s.id;
  _fee := round(_o.due_minor * _set.store_fee_pct / 100)::bigint;
  SELECT * INTO _s FROM public.mp_money_split(_o.shown_minor, _o.due_minor, _fee, _o.commission_pct);
  _no := '50MM-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
         || lpad(nextval('public.mp_licence_seq')::text, 6, '0');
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

-- ── mp_release_run · as 20261224_8040 ────────────────────────────────────────────────────────────────────────────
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

-- ── mp_photo_update · as 20261224_8030 ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mp_photo_update(_id uuid, _title text, _description text, _tags text[], _price_std integer,
                                       _price_ext integer, _model_release boolean, _property_release boolean,
                                       _price_std_usd integer DEFAULT NULL, _price_ext_usd integer DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _cur text; _new text; _tags_c text[] := public.mp_clean_tags(_tags);
BEGIN
  SELECT status INTO _cur FROM public.mp_photos WHERE id = _id AND seller_id = _uid FOR UPDATE;
  IF _cur IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-040: photo not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _cur NOT IN ('review', 'rejected', 'live') THEN
    RAISE EXCEPTION 'MP-PHOTO-041: this photo cannot be edited while it is %', _cur USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_check_details(_title, _description, _tags_c, _price_std, _price_ext, _price_std_usd, _price_ext_usd);
  _new := CASE WHEN _cur = 'rejected' THEN 'review' ELSE _cur END;
  UPDATE public.mp_photos
     SET title = btrim(_title), description = nullif(btrim(coalesce(_description, '')), ''), tags = _tags_c,
         price_std = _price_std, price_ext = _price_ext, price_std_usd = _price_std_usd, price_ext_usd = _price_ext_usd,
         model_release = coalesce(_model_release, false), property_release = coalesce(_property_release, false),
         status = _new, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, CASE WHEN _cur = 'rejected' THEN 'photo_resubmit' ELSE 'photo_edit' END, _uid,
          jsonb_build_object('photo', _id, 'price_std', _price_std, 'price_ext', _price_ext,
                             'price_std_usd', _price_std_usd, 'price_ext_usd', _price_ext_usd));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer) TO authenticated;

-- ── admin_mp_photo_decide · as 20261224_8010 (3 arguments) ──────────────────────────────────────────────────────
DROP FUNCTION public.admin_mp_photo_decide(uuid, text, text, boolean);
CREATE FUNCTION public.admin_mp_photo_decide(_id uuid, _decision text, _note text DEFAULT NULL)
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
  UPDATE public.mp_photos
     SET status = _new, review_note = _n, reviewed_at = now(), reviewed_by = _uid,
         removed_at = CASE WHEN _new = 'removed' THEN now() ELSE removed_at END, updated_at = now()
   WHERE id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_' || _decision, _p.seller_id, jsonb_build_object('photo', _id, 'from', _p.status, 'note', _n));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photo_decide(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photo_decide(uuid, text, text) TO authenticated;

-- ── mp_report_submit · as 20261224_8070 ──────────────────────────────────────────────────────────────────────────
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
  IF _uid IS NULL THEN RAISE EXCEPTION 'MP-REPORT-001: sign in to report' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF _kind IS NULL OR _kind NOT IN ('stolen_elsewhere', 'not_the_owner', 'licence_misuse', 'other') THEN
    RAISE EXCEPTION 'MP-REPORT-002: choose what the report is about' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF char_length(_d) < 20 OR char_length(_d) > 3000 THEN
    RAISE EXCEPTION 'MP-REPORT-003: describe the problem in 20 to 3000 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _w IS NOT NULL AND (_w !~ '^https?://[^\s]+$' OR char_length(_w) > 500) THEN
    RAISE EXCEPTION 'MP-REPORT-004: the address must start with http:// or https://' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _l IS NOT NULL AND _l !~ '^50MM-[0-9]{4}-[0-9]{6,}$' THEN
    RAISE EXCEPTION 'MP-REPORT-005: a licence number looks like 50MM-2026-000001' USING ERRCODE = 'invalid_parameter_value';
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

-- ── mp_order_place · as 20261224_8060 ────────────────────────────────────────────────────────────────────────────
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
    IF _product IS NULL THEN
      IF _c.id IS NOT NULL THEN
        RAISE EXCEPTION 'MP-APP-002: this coupon works only on the website' USING ERRCODE = 'invalid_parameter_value';
      END IF;
      RAISE EXCEPTION 'MP-APP-001: this price cannot be paid in the app — buy it on the website' USING ERRCODE = 'invalid_parameter_value';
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

-- ── drop what 8080 added ─────────────────────────────────────────────────────────────────────────────────────────
DROP FUNCTION public.mp_preview_sweep_done(uuid[]);
DROP FUNCTION public.mp_preview_sweep_list(integer);
DROP FUNCTION public.mp_order_by_gateway(text, text);
DROP FUNCTION public.mp_order_reverse(uuid, text, text);
DROP FUNCTION public.mp_order_void(uuid, text, text);
DROP FUNCTION public.mp_order_precheck(uuid);
DROP FUNCTION public.mp_licence_next();
ALTER TABLE public.mp_photos DROP COLUMN removed_by_admin;

-- ── licence_no checks: the 8040 / 8070 form, unless licence numbers of the 8080 form exist ─────────────────────
DO $licence$
BEGIN
  IF EXISTS (SELECT 1 FROM public.mp_orders WHERE licence_no !~ '^50MM-[0-9]{4}-[0-9]{6,}$')
     OR EXISTS (SELECT 1 FROM public.mp_reports WHERE licence_no !~ '^50MM-[0-9]{4}-[0-9]{6,}$') THEN
    RAISE NOTICE 'ROLLBACK 8080: licence numbers of the 8080 form exist — the wider licence_no checks are KEPT';
  ELSE
    ALTER TABLE public.mp_orders
      DROP CONSTRAINT mp_orders_licence_no_check,
      ADD CONSTRAINT mp_orders_licence_no_check CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}$');
    ALTER TABLE public.mp_reports
      DROP CONSTRAINT mp_reports_licence_no_check,
      ADD CONSTRAINT mp_reports_licence_no_check CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}$');
  END IF;
END
$licence$;

DO $post$
BEGIN
  IF to_regprocedure('public.mp_order_precheck(uuid)') IS NOT NULL
     OR to_regprocedure('public.mp_order_reverse(uuid, text, text)') IS NOT NULL
     OR to_regprocedure('public.mp_preview_sweep_list(integer)') IS NOT NULL
     OR to_regprocedure('public.mp_licence_next()') IS NOT NULL
     OR to_regprocedure('public.admin_mp_photo_decide(uuid, text, text, boolean)') IS NOT NULL
     OR to_regprocedure('public.admin_mp_photo_decide(uuid, text, text)') IS NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'mp_photos' AND column_name = 'removed_by_admin') THEN
    RAISE EXCEPTION 'ROLLBACK 8080: objects still present / not restored';
  END IF;
  IF (SELECT p.proargnames[array_upper(p.proargnames, 1)] FROM pg_proc p
       WHERE p.oid = 'public.mp_download_claim(uuid, text, text)'::regprocedure) <> 'download_limit'
     OR (SELECT provolatile FROM pg_proc WHERE oid = 'public.mp_coupon_pick(text, uuid, numeric)'::regprocedure) <> 's'
     OR has_function_privilege('anon', 'public.mp_download_claim(uuid, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_mp_photo_decide(uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'ROLLBACK 8080: a restored function is not as 8040 / 8050 / 8010 made it';
  END IF;
  RAISE NOTICE 'ROLLBACK 8080 done';
END
$post$;

COMMIT;
