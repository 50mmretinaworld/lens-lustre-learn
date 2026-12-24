-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261224_8040 · PHOTO MARKETPLACE — step 4b: orders, licences, the hold, the Wallet, refunds, downloads.
-- Lanes: staging, production.  Needs 20261224_8000 … 8030, the job engine (7710) and wallet_transaction().
--
-- The path of one sale (website, Razorpay):
--   1. mp_order_place(photo, licence, currency)      BUYER. The price is read HERE from mp_photos — a price sent by a
--                                                    browser is never used. Commission % of that currency is frozen
--                                                    on the order (a later Admin change never alters a sale).
--   2. mp_order_attach(order, razorpay_order_id)     SERVER (edge function mp-checkout, service role) after it made
--                                                    the Razorpay order for exactly that amount and currency.
--   3. mp_order_paid(order, …, fee, tax)             SERVER (edge function mp-verify) after it READ the payment from
--                                                    Razorpay itself. Each Razorpay payment id is accepted ONCE.
--                                                    The Owner's rule: photographer = (paid − fee) − commission% × shown.
--                                                    Licence number issued; the share is held for hold_days.
--   4. mp_release_run()                              BACKGROUND TASK 'marketplace-release' (job engine, hourly :13).
--                                                    After the hold the share goes into the photographer's Wallet
--                                                    through wallet_transaction() (the one balance writer):
--                                                    $ sale → dollars; ₹ sale → dollars at the Admin Wallet rate of
--                                                    that day (Owner 24 Dec). The order keeps the exact ₹ / $ figures.
--   5. admin_mp_order_refund(order, reason)          ADMIN only, reason required; a released share is taken back out
--                                                    of the Wallet. Nobody edits a paid order: a trigger refuses it.
--   6. mp_download_claim(order, …)                   BUYER (through /api/market/download): paid and not refunded,
--                                                    at most 5 downloads, each one logged. Never returns a storage key.
--
-- Rollback: supabase/rollback/20261224_8040_marketplace_orders_ROLLBACK.sql (refuses once a real sale exists)
-- PROBE:    supabase/migrations/PROBE_20261224_8040_marketplace_orders.sql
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
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'mp_photos' AND column_name = 'price_std_usd') THEN
    RAISE EXCEPTION 'MP-8040-PRE-001: 20261224_8030 (two currencies) is not applied';
  END IF;
  IF to_regclass('public.mp_orders') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8040-PRE-002: already applied — roll back first';
  END IF;
  IF to_regprocedure('public.wallet_transaction(uuid, text, numeric, text, uuid, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'MP-8040-PRE-003: wallet_transaction() missing';
  END IF;
  IF to_regclass('public.cron_tasks') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cron_tasks_engine_only' AND NOT tgisinternal)
     OR to_regprocedure('public.cron_run(text)') IS NULL
     OR to_regprocedure('public.cron_next_due(text, timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'MP-8040-PRE-004: the one background job (7710) / job engine is not on this lane';
  END IF;
  -- cron_run goes through the engine only with both switches on (else it would call an HTTP target that is not there)
  IF (SELECT count(*) FROM public.system_flags WHERE key IN ('job_engine', 'job_engine_cron_http') AND value) <> 2 THEN
    RAISE EXCEPTION 'MP-8040-PRE-005: system_flags job_engine / job_engine_cron_http are not both ON on this lane';
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_kinds WHERE kind = 'cron.marketplace-release')
     OR EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'marketplace-release') THEN
    RAISE EXCEPTION 'MP-8040-PRE-006: task marketplace-release already exists';
  END IF;
END
$pre$;

-- 1 · orders ───────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE SEQUENCE public.mp_licence_seq;
REVOKE ALL ON SEQUENCE public.mp_licence_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE public.mp_orders (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_id            uuid        REFERENCES public.profiles (id) ON DELETE SET NULL,   -- money records outlive accounts
  seller_id           uuid        REFERENCES public.profiles (id) ON DELETE SET NULL,
  photo_id            uuid        REFERENCES public.mp_photos (id) ON DELETE SET NULL,
  title               text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),   -- as sold
  licence             text        NOT NULL CHECK (licence IN ('standard', 'extended')),
  currency            text        NOT NULL CHECK (currency IN ('inr', 'usd')),
  channel             text        NOT NULL DEFAULT 'web' CHECK (channel IN ('web', 'android', 'ios')),
  shown_minor         bigint      NOT NULL CHECK (shown_minor > 0),          -- paise / cents
  commission_pct      numeric(5,2) NOT NULL CHECK (commission_pct BETWEEN 0 AND 50),
  status              text        NOT NULL DEFAULT 'created'
                      CHECK (status IN ('created', 'expired', 'paid', 'released', 'refunded')),
  gateway             text        NOT NULL DEFAULT 'razorpay' CHECK (gateway IN ('razorpay')),
  gateway_order_id    text        CHECK (gateway_order_id IS NULL OR gateway_order_id ~ '^order_[A-Za-z0-9]{6,40}$'),
  gateway_payment_id  text        CHECK (gateway_payment_id IS NULL OR gateway_payment_id ~ '^pay_[A-Za-z0-9]{6,40}$'),
  gateway_detail      jsonb,
  paid_minor          bigint      CHECK (paid_minor IS NULL OR paid_minor > 0),
  fee_minor           bigint      CHECK (fee_minor IS NULL OR fee_minor >= 0),
  tax_minor           bigint      CHECK (tax_minor IS NULL OR tax_minor >= 0),            -- GST inside the fee (record)
  commission_minor    bigint      CHECK (commission_minor IS NULL OR commission_minor >= 0),
  photographer_minor  bigint      CHECK (photographer_minor IS NULL OR photographer_minor >= 0),
  licence_no          text        CHECK (licence_no IS NULL OR licence_no ~ '^50MM-[0-9]{4}-[0-9]{6,}$'),
  downloads           integer     NOT NULL DEFAULT 0 CHECK (downloads BETWEEN 0 AND 5),
  hold_until          timestamptz,
  usd_rate            numeric(12,4) CHECK (usd_rate IS NULL OR usd_rate > 0),               -- ₹ per $1 used at release
  wallet_usd          numeric(12,2) CHECK (wallet_usd IS NULL OR wallet_usd >= 0),
  wallet_txn_id       uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  released_at         timestamptz,
  refunded_at         timestamptz,
  refunded_by         uuid,
  refund_note         text        CHECK (refund_note IS NULL OR char_length(refund_note) <= 500),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mp_orders_paid_complete CHECK (status IN ('created', 'expired') OR (
    paid_minor IS NOT NULL AND fee_minor IS NOT NULL AND commission_minor IS NOT NULL AND photographer_minor IS NOT NULL
    AND gateway_order_id IS NOT NULL AND gateway_payment_id IS NOT NULL AND licence_no IS NOT NULL
    AND paid_at IS NOT NULL AND hold_until IS NOT NULL)),
  CONSTRAINT mp_orders_split_adds_up CHECK (paid_minor IS NULL
    OR paid_minor - fee_minor - commission_minor = photographer_minor),
  CONSTRAINT mp_orders_released_complete CHECK (released_at IS NULL OR (wallet_usd IS NOT NULL)),
  CONSTRAINT mp_orders_refund_reason CHECK (status <> 'refunded' OR (refunded_at IS NOT NULL AND refund_note IS NOT NULL))
);
COMMENT ON TABLE public.mp_orders IS
  'Photo Marketplace (20261224_8040): one row per purchase attempt. No member access; written only by mp_order_* / '
  'mp_release_run / admin_mp_order_refund / mp_download_claim. Money in the smallest unit of `currency`. A paid order '
  'is never edited (trigger mp_orders_guard).';
-- P28: mp_orders · ~0 rows at launch · a Razorpay order id names exactly one order.
CREATE UNIQUE INDEX mp_orders_gateway_order_uidx ON public.mp_orders (gateway_order_id) WHERE gateway_order_id IS NOT NULL;
-- P28: mp_orders · a Razorpay payment is accepted ONCE (replay guard).
CREATE UNIQUE INDEX mp_orders_gateway_payment_uidx ON public.mp_orders (gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
-- P28: mp_orders · licence numbers are unique.
CREATE UNIQUE INDEX mp_orders_licence_uidx ON public.mp_orders (licence_no) WHERE licence_no IS NOT NULL;
-- P28: mp_orders · a buyer's purchases, newest first (My purchases) + the order rate limit.
CREATE INDEX mp_orders_buyer_idx ON public.mp_orders (buyer_id, created_at DESC);
-- P28: mp_orders · a photographer's sales, newest first (My sales).
CREATE INDEX mp_orders_seller_idx ON public.mp_orders (seller_id, created_at DESC);
-- P28: mp_orders · a photo's orders (the "already own this licence" check + reusing an open checkout).
CREATE INDEX mp_orders_photo_idx ON public.mp_orders (photo_id, buyer_id);
-- P28: mp_orders · partial, held shares only · the hourly release task.
CREATE INDEX mp_orders_due_idx ON public.mp_orders (hold_until) WHERE status = 'paid';
-- P28: mp_orders · partial, unpaid orders only · the hourly expiry of abandoned checkouts.
CREATE INDEX mp_orders_open_idx ON public.mp_orders (created_at) WHERE status = 'created';

ALTER TABLE public.mp_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_orders FROM PUBLIC, anon, authenticated;

-- a paid order's money and identity never change; only these moves are allowed
CREATE FUNCTION public.tg_mp_orders_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'MP-ORDER-090: orders are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (OLD.status = NEW.status
          OR (OLD.status = 'created' AND NEW.status IN ('paid', 'expired'))
          OR (OLD.status = 'expired' AND NEW.status = 'paid')            -- a late payment is still honoured
          OR (OLD.status = 'paid'    AND NEW.status IN ('released', 'refunded'))
          OR (OLD.status = 'released' AND NEW.status = 'refunded')) THEN
    RAISE EXCEPTION 'MP-ORDER-091: an order cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id AND NEW.buyer_id IS NOT NULL
     OR NEW.seller_id IS DISTINCT FROM OLD.seller_id AND NEW.seller_id IS NOT NULL
     OR NEW.photo_id IS DISTINCT FROM OLD.photo_id AND NEW.photo_id IS NOT NULL
     OR NEW.licence IS DISTINCT FROM OLD.licence OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.shown_minor IS DISTINCT FROM OLD.shown_minor OR NEW.commission_pct IS DISTINCT FROM OLD.commission_pct
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'MP-ORDER-092: what was ordered never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('paid', 'released', 'refunded') AND (
       NEW.paid_minor IS DISTINCT FROM OLD.paid_minor OR NEW.fee_minor IS DISTINCT FROM OLD.fee_minor
       OR NEW.tax_minor IS DISTINCT FROM OLD.tax_minor OR NEW.commission_minor IS DISTINCT FROM OLD.commission_minor
       OR NEW.photographer_minor IS DISTINCT FROM OLD.photographer_minor
       OR NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id
       OR NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id OR NEW.licence_no IS DISTINCT FROM OLD.licence_no
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.hold_until IS DISTINCT FROM OLD.hold_until
       OR (OLD.released_at IS NOT NULL AND (NEW.released_at IS DISTINCT FROM OLD.released_at
           OR NEW.wallet_usd IS DISTINCT FROM OLD.wallet_usd OR NEW.usd_rate IS DISTINCT FROM OLD.usd_rate))) THEN
    RAISE EXCEPTION 'MP-ORDER-093: a paid order''s money is never edited — refund it instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'created' AND NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id AND OLD.gateway_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'MP-ORDER-094: the Razorpay order of an order never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$fn$;
CREATE TRIGGER mp_orders_guard BEFORE UPDATE OR DELETE ON public.mp_orders
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_orders_guard();
REVOKE ALL ON FUNCTION public.tg_mp_orders_guard() FROM PUBLIC, anon, authenticated;

-- 2 · download log ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_downloads (
  id        bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id  uuid        NOT NULL REFERENCES public.mp_orders (id),
  at        timestamptz NOT NULL DEFAULT now(),
  ip_hash   text        CHECK (ip_hash IS NULL OR ip_hash ~ '^[0-9a-f]{16,64}$'),
  ua        text        CHECK (ua IS NULL OR char_length(ua) <= 300)
);
COMMENT ON TABLE public.mp_downloads IS
  'Photo Marketplace (20261224_8040): every licence download (time, hashed IP, browser). Written only by mp_download_claim().';
-- P28: mp_downloads · ≤ 5 rows per order · admin looks up one order's downloads.
CREATE INDEX mp_downloads_order_idx ON public.mp_downloads (order_id, at);
ALTER TABLE public.mp_downloads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_downloads FROM PUBLIC, anon, authenticated;

-- 3 · buyer: place an order ────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_order_place(_photo uuid, _licence text, _currency text)
RETURNS TABLE (order_id uuid, amount_minor bigint, currency text, title text, gateway_order_id text)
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
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = _uid AND (pr.is_suspended OR pr.is_banned)) THEN
    RAISE EXCEPTION 'MP-ORDER-002: this account cannot buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.mp_shop_require_open();
  IF _licence IS NULL OR _licence NOT IN ('standard', 'extended') OR _currency IS NULL OR _currency NOT IN ('inr', 'usd') THEN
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

  -- the same unpaid checkout again within 30 minutes reuses its order (no new Razorpay order every click)
  SELECT o.* INTO _o FROM public.mp_orders o
   WHERE o.buyer_id = _uid AND o.photo_id = _photo AND o.licence = _licence AND o.currency = _currency
     AND o.status = 'created' AND o.shown_minor = _minor AND o.created_at > now() - interval '30 minutes'
   ORDER BY o.created_at DESC LIMIT 1;
  IF _o.id IS NOT NULL THEN
    RETURN QUERY SELECT _o.id, _o.shown_minor, _o.currency, _o.title, _o.gateway_order_id;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.mp_orders o WHERE o.buyer_id = _uid AND o.created_at > now() - interval '1 hour') >= 20 THEN
    RAISE EXCEPTION 'MP-ORDER-006: too many checkouts in an hour — please try again later' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO _set FROM public.mp_settings WHERE id;
  INSERT INTO public.mp_orders (buyer_id, seller_id, photo_id, title, licence, currency, shown_minor, commission_pct)
  VALUES (_uid, _p.seller_id, _p.id, _p.title, _licence, _currency, _minor,
          CASE WHEN _currency = 'inr' THEN _set.commission_pct ELSE _set.commission_pct_usd END)
  RETURNING * INTO _o;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_place', _p.seller_id, jsonb_build_object('order', _o.id, 'photo', _p.id, 'licence', _licence,
          'currency', _currency, 'shown_minor', _minor));
  RETURN QUERY SELECT _o.id, _o.shown_minor, _o.currency, _o.title, _o.gateway_order_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_place(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_place(uuid, text, text) TO authenticated;

-- 4 · server: what the payment functions need about one order (the buyer must match) ─────────────────────────────
CREATE FUNCTION public.mp_order_gateway(_order uuid, _buyer uuid)
RETURNS TABLE (status text, currency text, shown_minor bigint, title text, licence text, gateway_order_id text,
               licence_no text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT o.status, o.currency, o.shown_minor, o.title, o.licence, o.gateway_order_id, o.licence_no
    FROM public.mp_orders o WHERE o.id = _order AND o.buyer_id = _buyer;
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_gateway(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_gateway(uuid, uuid) TO service_role;

CREATE FUNCTION public.mp_order_attach(_order uuid, _gateway_order_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _cur public.mp_orders;
BEGIN
  IF _gateway_order_id IS NULL OR _gateway_order_id !~ '^order_[A-Za-z0-9]{6,40}$' THEN
    RAISE EXCEPTION 'MP-PAY-001: not a Razorpay order id' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _cur FROM public.mp_orders WHERE id = _order FOR UPDATE;
  IF _cur.id IS NULL OR _cur.status <> 'created' THEN
    RAISE EXCEPTION 'MP-PAY-002: this order is not waiting for payment' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _cur.gateway_order_id = _gateway_order_id THEN RETURN; END IF;
  UPDATE public.mp_orders SET gateway_order_id = _gateway_order_id WHERE id = _order;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_attach(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_attach(uuid, text) TO service_role;

-- 5 · server: the payment was read from Razorpay and is captured ──────────────────────────────────────────────────
CREATE FUNCTION public.mp_order_paid(_order uuid, _gateway_order_id text, _payment_id text, _paid_minor bigint,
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
  IF _paid_minor IS DISTINCT FROM _o.shown_minor THEN                -- coupons (step 5) will lower paid on purpose
    RAISE EXCEPTION 'MP-PAY-005: paid % but the order is %', _paid_minor, _o.shown_minor USING ERRCODE = 'check_violation';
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
          'commission_minor', _s.commission_paise, 'photographer_minor', _s.photographer_paise));
  RETURN QUERY SELECT 'paid'::text, _no;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb) TO service_role;

-- 6 · background: expire abandoned checkouts, release held shares into the Wallet ─────────────────────────────────
CREATE FUNCTION public.mp_usd_rate()
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _r numeric;
BEGIN
  BEGIN
    SELECT (ss.value ->> 'rate')::numeric INTO _r FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _r := NULL;
  END;
  RETURN CASE WHEN _r > 1 AND _r < 1000 THEN _r END;   -- no sensible rate → NULL (₹ shares then wait)
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_usd_rate() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_release_run(_p jsonb DEFAULT '{}'::jsonb)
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

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.marketplace-release', 'sql:public.mp_release_run', 1, ARRAY[60], 60, 1,
        '8040: Photo Marketplace — expire unpaid checkouts, release held shares into the Wallet; hourly at :13; 1 try (the next hour catches up)');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('marketplace-release', 30, '13 * * * *', 'SELECT public.cron_run(''marketplace-release'');',
        public.cron_next_due('13 * * * *', now()));

-- 7 · admin: refund (reason required; a released share is taken back from the Wallet) ────────────────────────────
CREATE FUNCTION public.admin_mp_order_refund(_order uuid, _note text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := auth.uid();
  _o public.mp_orders;
  _n text := nullif(btrim(coalesce(_note, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.has_role(_uid, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'MP-ADMIN-001: admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _n IS NULL OR char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-REFUND-001: write the reason (up to 500 characters)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders WHERE id = _order FOR UPDATE;
  IF _o.id IS NULL OR _o.status NOT IN ('paid', 'released') THEN
    RAISE EXCEPTION 'MP-REFUND-002: only a paid order can be refunded' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _o.status = 'released' AND _o.wallet_usd > 0 THEN
    BEGIN
      PERFORM public.wallet_transaction(_o.seller_id, 'marketplace_refund', -_o.wallet_usd,
        'Refund of photo sale — ' || _o.title || ' (' || _o.licence_no || ')', _o.id, 'mp_order',
        jsonb_build_object('licence_no', _o.licence_no, 'reason', _n));
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'MP-REFUND-003: the photographer''s Wallet has less than $% — settle it by hand first', _o.wallet_usd
        USING ERRCODE = 'check_violation';
    END;
  END IF;
  UPDATE public.mp_orders SET status = 'refunded', refunded_at = now(), refunded_by = _uid, refund_note = _n WHERE id = _order;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_refund', _o.seller_id, jsonb_build_object('order', _o.id, 'from', _o.status, 'reason', _n,
          'wallet_usd_back', CASE WHEN _o.status = 'released' THEN _o.wallet_usd END));
  RETURN 'refunded';
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_order_refund(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_order_refund(uuid, text) TO authenticated;

-- 8 · lists: buyer, seller, admin ──────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_my_purchases()
RETURNS TABLE (id uuid, photo_id uuid, title text, licence text, currency text, paid_minor bigint, status text,
               licence_no text, downloads integer, download_limit integer, paid_at timestamptz, preview_key text,
               seller_id uuid, seller_name text, seller_handle text, can_download boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in to buy' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT o.id, o.photo_id, o.title, o.licence, o.currency, o.paid_minor, o.status, o.licence_no, o.downloads, 5,
           o.paid_at, ph.preview_key, o.seller_id, pr.full_name, pr.custom_url,
           (o.status IN ('paid', 'released') AND o.downloads < 5 AND ph.id IS NOT NULL AND ph.original_deleted_at IS NULL)
      FROM public.mp_orders o
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.profiles pr ON pr.id = o.seller_id
     WHERE o.buyer_id = _uid AND o.status IN ('paid', 'released', 'refunded')
     ORDER BY o.paid_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;

CREATE FUNCTION public.mp_my_sales()
RETURNS TABLE (id uuid, photo_id uuid, title text, licence text, currency text, channel text, shown_minor bigint,
               paid_minor bigint, fee_minor bigint, commission_pct numeric, commission_minor bigint,
               photographer_minor bigint, status text, licence_no text, paid_at timestamptz, hold_until timestamptz,
               released_at timestamptz, wallet_usd numeric, usd_rate numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-PHOTO-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT o.id, o.photo_id, o.title, o.licence, o.currency, o.channel, o.shown_minor, o.paid_minor, o.fee_minor,
           o.commission_pct, o.commission_minor, o.photographer_minor, o.status, o.licence_no, o.paid_at,
           o.hold_until, o.released_at, o.wallet_usd, o.usd_rate
      FROM public.mp_orders o
     WHERE o.seller_id = _uid AND o.status IN ('paid', 'released', 'refunded')
     ORDER BY o.paid_at DESC
     LIMIT 1000;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_sales() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_sales() TO authenticated;

CREATE FUNCTION public.admin_mp_orders(_status text DEFAULT NULL)
RETURNS TABLE (id uuid, created_at timestamptz, status text, title text, photo_id uuid, licence text, currency text,
               channel text, shown_minor bigint, paid_minor bigint, fee_minor bigint, tax_minor bigint,
               commission_pct numeric, commission_minor bigint, photographer_minor bigint, licence_no text,
               downloads integer, paid_at timestamptz, hold_until timestamptz, released_at timestamptz,
               wallet_usd numeric, usd_rate numeric, refunded_at timestamptz, refund_note text,
               gateway_order_id text, gateway_payment_id text,
               buyer_id uuid, buyer_name text, seller_id uuid, seller_name text)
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
  IF _status IS NOT NULL AND _status NOT IN ('created', 'expired', 'paid', 'released', 'refunded') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY
    SELECT o.id, o.created_at, o.status, o.title, o.photo_id, o.licence, o.currency, o.channel, o.shown_minor,
           o.paid_minor, o.fee_minor, o.tax_minor, o.commission_pct, o.commission_minor, o.photographer_minor,
           o.licence_no, o.downloads, o.paid_at, o.hold_until, o.released_at, o.wallet_usd, o.usd_rate,
           o.refunded_at, o.refund_note, o.gateway_order_id, o.gateway_payment_id,
           o.buyer_id, pb.full_name, o.seller_id, ps.full_name
      FROM public.mp_orders o
      LEFT JOIN public.profiles pb ON pb.id = o.buyer_id
      LEFT JOIN public.profiles ps ON ps.id = o.seller_id
     WHERE (_status IS NULL AND o.status <> 'expired') OR o.status = _status
     ORDER BY o.created_at DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_orders(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_orders(text) TO authenticated;

-- 9 · buyer: one download (through /api/market/download, which builds the storage key itself) ────────────────────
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

DO $post$
DECLARE _bad text;
BEGIN
  IF has_table_privilege('anon', 'public.mp_orders', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_orders', 'SELECT')
     OR has_table_privilege('authenticated', 'public.mp_orders', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.mp_downloads', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8040-POST-001: order tables reachable by members';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_order_paid(uuid, text, text, bigint, bigint, bigint, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_order_attach(uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_order_gateway(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_release_run(jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_order_place(uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8040-POST-002: a server-only money function is callable by members';
  END IF;
  -- no member-callable function hands out a storage key
  SELECT string_agg(p.proname, ', ') INTO _bad FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('mp_my_purchases', 'mp_download_claim', 'mp_my_sales')
     AND 'original_key' = ANY (coalesce(p.proargnames, '{}'));
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8040-POST-003: % returns original_key', _bad;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks WHERE task = 'marketplace-release' AND enabled) THEN
    RAISE EXCEPTION 'MP-8040-POST-004: release task not registered';
  END IF;
  RAISE NOTICE 'MP-8040: marketplace orders, hold, Wallet release, refunds and downloads applied';
END
$post$;

COMMIT;
