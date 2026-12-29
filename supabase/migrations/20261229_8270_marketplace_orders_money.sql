-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8270 · PHOTO MARKETPLACE — Admin Orders, money given back through Razorpay, coupons looked into, money by
-- month, earlier settings, the Sales box (Owner, 29 Dec 2026, checklist 11 16 17 20 33 34 59 66 69).
-- Lanes: staging, production.   Needs 8170, 8220.
--
--   1  admin_mp_orders_list: Orders read in the database, page by page (no 500 limit). It finds an order by its short
--      number (8c1f-27aa), the whole id, the Razorpay payment id and order id, the licence number, the buyer's e-mail,
--      both names, the photo title and the photo number (#27df5dbc); in a date range (India time); by tab (all, paid,
--      not paid, abandoned, refunded). It answers the count of each tab and the totals of paid orders for the range
--      (paid, fee, commission, photographer; ₹ and $ apart). Every row carries its own small picture (mp_photos join),
--      what was asked (due_minor) and the state of a money-back request. `_order` reads one order (the receipt).
--   2  Money back through Razorpay. Before this, admin_mp_order_refund only MARKED an order refunded; the buyer's money
--      was returned by hand in the Razorpay dashboard. Now the Edge Function mp-refund does it:
--        admin_mp_refund_ask(order, reason)   as the ADMIN (auth.uid): checks the order (paid / in Wallet, paid on the
--                                             website, the Wallet can cover a share already paid out) and claims it ONCE in
--                                             mp_order_refunds; answers the payment id and THIS order's amount.
--        Razorpay POST /v1/payments/{id}/refund {amount = this order's paid_minor, notes.mp_order = order id}
--                                             (a part refund when several orders share one payment: the cart).
--        mp_refund_done(order, refund id, ok, error)   service role only: ok → the order is refunded exactly as
--                                             mp_order_reverse does it (licence stops, held share kept back or taken
--                                             from the Wallet; a shortfall is logged, never blocks), refunded_by = the
--                                             admin, refund_note = the reason; not ok → the request is 'failed' and may
--                                             be asked again. Safe to call twice; the webhook calls it too.
--      admin_mp_order_refund (mark only) stays for older screens; the Admin page no longer calls it.
--   3  admin_mp_sales(from, to): sales per day (India time) and the totals of this period and of the same number of
--      days just before it.
--   4  admin_mp_money_months(months): by month and currency: paid, fee, ours, photographers (not given back),
--      given back (by the month it was given back), held, sent to Wallets.
--   5  admin_mp_settings_history(limit): every saved state of mp_settings (from mp_audit 'settings_update' old / new
--      and the row itself), newest first, with who saved it. "Put this back" saves one again with
--      admin_mp_settings_update, so every check of that function still runs.
--   6  admin_mp_coupon_totals() and admin_mp_coupon_orders(coupon): uses and the money given away (shown − asked) of
--      each coupon, and the orders that used one.
--
-- Nothing that exists changes: only new functions and one new table.
--
-- Rollback: supabase/rollback/20261229_8270_marketplace_orders_money_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8270_marketplace_orders_money.sql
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
  IF to_regprocedure('public.admin_mp_coupon_set(uuid,jsonb)') IS NULL OR to_regprocedure('public.admin_mp_order_mail(uuid)') IS NULL
     OR to_regprocedure('public.mp_require_admin()') IS NULL OR to_regprocedure('public.mp_photo_no(text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8270-PRE-001: 8170 or 8220 is not applied';
  END IF;
  IF to_regclass('public.mp_order_refunds') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8270-PRE-002: 8270 is applied already';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'wallets' AND column_name = 'balance') THEN
    RAISE EXCEPTION 'MP-8270-PRE-003: public.wallets.balance is not there';
  END IF;
END
$pre$;

-- ── 1 · money-back requests: one per order ─────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_order_refunds (
  order_id          uuid        PRIMARY KEY REFERENCES public.mp_orders (id),
  payment_id        text        NOT NULL CHECK (payment_id ~ '^pay_[A-Za-z0-9]{6,40}$'),   -- several orders may share it (cart)
  amount_minor      bigint      NOT NULL CHECK (amount_minor > 0),                          -- THIS order's part of the payment
  currency          text        NOT NULL CHECK (currency IN ('inr', 'usd')),
  status            text        NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'sent', 'failed')),
  note              text        NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500),
  asked_by          uuid        NOT NULL,
  asked_at          timestamptz NOT NULL DEFAULT now(),
  tries             integer     NOT NULL DEFAULT 1 CHECK (tries >= 1),
  gateway_refund_id text        CHECK (gateway_refund_id IS NULL OR gateway_refund_id ~ '^rfnd_[A-Za-z0-9]{6,40}$'),
  done_at           timestamptz,
  error             text        CHECK (error IS NULL OR char_length(error) <= 300),
  CONSTRAINT mp_order_refunds_sent CHECK (status <> 'sent' OR (gateway_refund_id IS NOT NULL AND done_at IS NOT NULL))
);
COMMENT ON TABLE public.mp_order_refunds IS
  'Photo Marketplace (20261229_8270): one money-back request per order, written only by admin_mp_refund_ask and '
  'mp_refund_done. asked = Razorpay is being asked now; sent = Razorpay took the refund (gateway_refund_id); failed = may be asked again.';
ALTER TABLE public.mp_order_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_order_refunds FROM PUBLIC, anon, authenticated;

-- ── 2 · Orders, page by page ───────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_orders_list(_q text DEFAULT NULL, _from date DEFAULT NULL, _to date DEFAULT NULL,
                                            _tab text DEFAULT 'all', _limit integer DEFAULT 50, _offset integer DEFAULT 0,
                                            _order uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin();
  _w text := nullif(lower(btrim(coalesce(_q, ''))), '');
  _t text := coalesce(_tab, 'all');
  _no text;
  _short text;
  _lim integer := least(greatest(coalesce(_limit, 50), 1), 1000);
  _off integer := greatest(coalesce(_offset, 0), 0);
  _res jsonb;
BEGIN
  IF _t NOT IN ('all', 'paid', 'created', 'expired', 'refunded') THEN
    RAISE EXCEPTION 'MP-ADMIN-002: unknown status' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND _to < _from THEN
    RAISE EXCEPTION 'MP-ADMIN-021: the last day is before the first day' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _no := public.mp_photo_no(_w);                                                       -- #27df5dbc → 27df5dbc
  _short := CASE WHEN _w ~ '^#?[0-9a-f]{4}-?[0-9a-f]{0,4}$' THEN replace(ltrim(_w, '#'), '-', '') END;   -- 8c1f-27aa

  WITH base AS (
    SELECT o.*, pb.full_name AS buyer_name, ps.full_name AS seller_name, ph.preview_key, c.code AS coupon_code
      FROM public.mp_orders o
      LEFT JOIN public.profiles pb ON pb.id = o.buyer_id
      LEFT JOIN public.profiles ps ON ps.id = o.seller_id
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.mp_coupons c ON c.id = o.coupon_id
     WHERE (_order IS NULL OR o.id = _order)
       AND (_from IS NULL OR (coalesce(o.paid_at, o.created_at) AT TIME ZONE 'Asia/Kolkata')::date >= _from)
       AND (_to IS NULL OR (coalesce(o.paid_at, o.created_at) AT TIME ZONE 'Asia/Kolkata')::date <= _to)
       AND (_w IS NULL
            OR (_short IS NOT NULL AND starts_with(o.id::text, _short))
            OR o.id::text = ltrim(_w, '#')
            OR (_no IS NOT NULL AND starts_with(coalesce(o.photo_id::text, ''), _no))
            OR position(_w IN lower(coalesce(o.gateway_payment_id, ''))) > 0
            OR position(_w IN lower(coalesce(o.gateway_order_id, ''))) > 0
            OR position(_w IN lower(coalesce(o.licence_no, ''))) > 0
            OR position(_w IN lower(o.title)) > 0
            OR position(_w IN lower(coalesce(pb.full_name, ''))) > 0
            OR position(_w IN lower(coalesce(ps.full_name, ''))) > 0
            OR (char_length(_w) >= 3 AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = o.buyer_id
                                                   AND position(_w IN lower(coalesce(u.email, ''))) > 0)))
  ), shown AS (
    SELECT * FROM base b
     WHERE _t = 'all' OR (_t = 'paid' AND b.status IN ('paid', 'released')) OR b.status = _t
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM shown),
    'counts', (SELECT jsonb_build_object('all', count(*),
                        'paid', count(*) FILTER (WHERE b.status IN ('paid', 'released')),
                        'created', count(*) FILTER (WHERE b.status = 'created'),
                        'expired', count(*) FILTER (WHERE b.status = 'expired'),
                        'refunded', count(*) FILTER (WHERE b.status = 'refunded')) FROM base b),
    'sums', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', s.currency, 'n', s.n, 'paid', s.paid, 'fee', s.fee,
                                                          'commission', s.commission, 'photographer', s.photographer)
                                       ORDER BY s.currency), '[]'::jsonb)
               FROM (SELECT b.currency, count(*) AS n, sum(b.paid_minor) AS paid, sum(b.fee_minor) AS fee,
                            sum(b.commission_minor) AS commission, sum(b.photographer_minor) AS photographer
                       FROM base b WHERE b.status IN ('paid', 'released') GROUP BY b.currency) s),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', r.id, 'created_at', r.created_at, 'status', r.status, 'title', r.title, 'photo_id', r.photo_id,
                'preview_key', r.preview_key, 'licence', r.licence, 'currency', r.currency, 'channel', r.channel,
                'gateway', r.gateway, 'shown_minor', r.shown_minor, 'due_minor', r.due_minor, 'discount_pct', r.discount_pct,
                'coupon_code', r.coupon_code, 'paid_minor', r.paid_minor, 'fee_minor', r.fee_minor, 'tax_minor', r.tax_minor,
                'commission_pct', r.commission_pct, 'commission_minor', r.commission_minor,
                'photographer_minor', r.photographer_minor, 'licence_no', r.licence_no, 'downloads', r.downloads,
                'paid_at', r.paid_at, 'hold_until', r.hold_until, 'released_at', r.released_at, 'wallet_usd', r.wallet_usd,
                'usd_rate', r.usd_rate, 'refunded_at', r.refunded_at, 'refund_note', r.refund_note,
                'gateway_order_id', r.gateway_order_id, 'gateway_payment_id', r.gateway_payment_id,
                'buyer_id', r.buyer_id, 'buyer_name', r.buyer_name, 'seller_id', r.seller_id, 'seller_name', r.seller_name,
                'voided', coalesce(r.gateway_detail ? 'mp_void', false),
                'mailed_at', (SELECT max(a.at) FROM public.mp_audit a WHERE a.action = 'order_mail' AND a.detail ->> 'order' = r.id::text),
                'refund', (SELECT jsonb_build_object('status', f.status, 'asked_at', f.asked_at, 'done_at', f.done_at,
                                                     'error', f.error, 'amount_minor', f.amount_minor, 'refund_id', f.gateway_refund_id)
                             FROM public.mp_order_refunds f WHERE f.order_id = r.id))
              ORDER BY r.created_at DESC), '[]'::jsonb)
               FROM (SELECT * FROM shown ORDER BY shown.created_at DESC LIMIT _lim OFFSET _off) r)
  ) INTO _res;
  RETURN _res;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid) TO authenticated;

-- ── 3 · money back: ask (admin) and done (server) ──────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_refund_ask(_order uuid, _note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin();
  _n text := nullif(btrim(coalesce(_note, '')), '');
  _o public.mp_orders;
  _r public.mp_order_refunds;
BEGIN
  IF _n IS NULL OR char_length(_n) > 500 THEN
    RAISE EXCEPTION 'MP-REFUND-001: write the reason (up to 500 characters)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-PAY-007: order not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _o.status = 'refunded' THEN
    RETURN jsonb_build_object('state', 'done');
  END IF;
  IF _o.status NOT IN ('paid', 'released') THEN
    RAISE EXCEPTION 'MP-REFUND-002: only a paid order can be refunded' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _o.gateway <> 'razorpay' OR _o.gateway_payment_id IS NULL THEN
    RAISE EXCEPTION 'MP-REFUND-020: this sale was paid in an app store. Give the money back there' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _o.status = 'released' AND _o.wallet_usd > 0
     AND coalesce((SELECT w.balance FROM public.wallets w WHERE w.user_id = _o.seller_id), 0) < _o.wallet_usd THEN
    RAISE EXCEPTION 'MP-REFUND-003: the photographer''s Wallet has less than $%. Settle it by hand first', _o.wallet_usd
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _r FROM public.mp_order_refunds f WHERE f.order_id = _order FOR UPDATE;
  IF _r.order_id IS NOT NULL THEN
    IF _r.status = 'sent' THEN
      RETURN jsonb_build_object('state', 'done');
    END IF;
    IF _r.status = 'asked' AND _r.asked_at > now() - interval '2 minutes' THEN
      RAISE EXCEPTION 'MP-REFUND-021: the money is on its way back already. Wait a minute' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.mp_order_refunds f
       SET status = 'asked', note = _n, asked_by = _uid, asked_at = now(), error = NULL, tries = f.tries + 1
     WHERE f.order_id = _order;
  ELSE
    INSERT INTO public.mp_order_refunds (order_id, payment_id, amount_minor, currency, note, asked_by)
    VALUES (_o.id, _o.gateway_payment_id, _o.paid_minor, _o.currency, _n, _uid);
  END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'refund_ask', _o.seller_id, jsonb_build_object('order', _o.id, 'amount_minor', _o.paid_minor, 'currency', _o.currency, 'reason', _n));
  RETURN jsonb_build_object('state', 'go', 'payment_id', _o.gateway_payment_id, 'amount_minor', _o.paid_minor, 'currency', _o.currency);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_refund_ask(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_refund_ask(uuid, text) TO authenticated;

CREATE FUNCTION public.mp_refund_done(_order uuid, _refund_id text, _ok boolean, _error text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _r public.mp_order_refunds;
  _o public.mp_orders;
  _short boolean := false;
  _e text;
BEGIN
  SELECT * INTO _r FROM public.mp_order_refunds f WHERE f.order_id = _order FOR UPDATE;
  IF _r.order_id IS NULL THEN RETURN 'no_request'; END IF;
  IF NOT coalesce(_ok, false) THEN
    IF _r.status = 'sent' THEN RETURN 'already_sent'; END IF;
    UPDATE public.mp_order_refunds f SET status = 'failed', error = left(coalesce(nullif(btrim(_error), ''), 'unknown'), 300)
     WHERE f.order_id = _order;
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (_r.asked_by, 'refund_failed', NULL, jsonb_build_object('order', _order, 'error', left(coalesce(_error, ''), 300)));
    RETURN 'failed';
  END IF;
  IF _refund_id IS NULL OR _refund_id !~ '^rfnd_[A-Za-z0-9]{6,40}$' THEN
    RAISE EXCEPTION 'MP-REFUND-022: the Razorpay refund id is missing' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  UPDATE public.mp_order_refunds f
     SET status = 'sent', gateway_refund_id = coalesce(f.gateway_refund_id, _refund_id), done_at = coalesce(f.done_at, now()), error = NULL
   WHERE f.order_id = _order;

  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _order FOR UPDATE;
  IF _o.status = 'refunded' THEN RETURN 'already_refunded'; END IF;      -- e.g. the webhook was first
  IF _o.status NOT IN ('paid', 'released') THEN RETURN 'not_paid'; END IF;
  IF _o.status = 'released' AND _o.wallet_usd > 0 THEN
    BEGIN
      PERFORM public.wallet_transaction(_o.seller_id, 'marketplace_refund', -_o.wallet_usd,
        'Refund of photo sale: ' || _o.title || ' (' || _o.licence_no || ')', _o.id, 'mp_order',
        jsonb_build_object('licence_no', _o.licence_no, 'reason', _r.note, 'gateway_ref', _refund_id));
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
      _short := true;                                                   -- the money is back with the buyer: never fail now
    END;
  END IF;
  UPDATE public.mp_orders o SET status = 'refunded', refunded_at = now(), refunded_by = _r.asked_by, refund_note = _r.note
   WHERE o.id = _order;
  IF _short THEN
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (NULL, 'reverse_wallet_short', _o.seller_id, jsonb_build_object('order', _o.id, 'owed_usd', _o.wallet_usd,
            'licence_no', _o.licence_no, 'gateway_ref', _refund_id, 'reason', _r.note, 'error', left(_e, 300)));
  END IF;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_r.asked_by, 'order_refund', _o.seller_id, jsonb_build_object('order', _o.id, 'from', _o.status, 'reason', _r.note,
          'refund_id', _refund_id, 'amount_minor', _r.amount_minor, 'currency', _r.currency, 'wallet_short', _short,
          'wallet_usd_back', CASE WHEN _o.status = 'released' AND NOT _short THEN _o.wallet_usd END));
  RETURN 'refunded';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_refund_done(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_refund_done(uuid, text, boolean, text) TO service_role;

-- ── 4 · the Sales box ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_sales(_from date, _to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin();
  _len integer;
  _pf date;
  _res jsonb;
BEGIN
  IF _from IS NULL OR _to IS NULL OR _to < _from OR _to - _from > 400 THEN
    RAISE EXCEPTION 'MP-ADMIN-020: choose up to 400 days' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  _len := _to - _from + 1;
  _pf := _from - _len;
  WITH d AS (
    SELECT (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date AS day, o.currency, o.paid_minor
      FROM public.mp_orders o
     WHERE o.status IN ('paid', 'released')
       AND o.paid_at >= (_pf::timestamp AT TIME ZONE 'Asia/Kolkata')
       AND o.paid_at < ((_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
  )
  SELECT jsonb_build_object(
    'days', (SELECT jsonb_agg(jsonb_build_object('day', x.day, 'n', x.n, 'inr', x.inr, 'usd', x.usd) ORDER BY x.day)
               FROM (SELECT g.day::date AS day, count(d.day) AS n,
                            coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'inr'), 0) AS inr,
                            coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'usd'), 0) AS usd
                       FROM generate_series(_from::timestamp, _to::timestamp, interval '1 day') g(day)
                       LEFT JOIN d ON d.day = g.day::date
                      GROUP BY g.day) x),
    'now', (SELECT jsonb_build_object('n', count(*), 'inr', coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'inr'), 0),
                                      'usd', coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'usd'), 0))
              FROM d WHERE d.day >= _from),
    'before', (SELECT jsonb_build_object('n', count(*), 'inr', coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'inr'), 0),
                                         'usd', coalesce(sum(d.paid_minor) FILTER (WHERE d.currency = 'usd'), 0))
                 FROM d WHERE d.day < _from)
  ) INTO _res;
  RETURN _res;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_sales(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_sales(date, date) TO authenticated;

-- ── 5 · money by month ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_money_months(_months integer DEFAULT 24)
RETURNS TABLE (month date, currency text, n bigint, paid bigint, fee bigint, commission bigint, photographer bigint,
               refunded bigint, held bigint, to_wallets bigint, wallet_usd numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin();
  _start timestamptz := (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')
                         - make_interval(months => least(greatest(coalesce(_months, 24), 1), 120) - 1)) AT TIME ZONE 'Asia/Kolkata';
BEGIN
  RETURN QUERY
    WITH m AS (
      SELECT date_trunc('month', o.paid_at AT TIME ZONE 'Asia/Kolkata')::date AS mo, o.currency AS cur, count(*) AS n,
             sum(o.paid_minor)::bigint AS paid, sum(o.fee_minor)::bigint AS fee,
             coalesce(sum(o.commission_minor) FILTER (WHERE o.status <> 'refunded'), 0)::bigint AS commission,
             coalesce(sum(o.photographer_minor) FILTER (WHERE o.status <> 'refunded'), 0)::bigint AS photographer,
             coalesce(sum(o.photographer_minor) FILTER (WHERE o.status = 'paid'), 0)::bigint AS held,
             coalesce(sum(o.photographer_minor) FILTER (WHERE o.status = 'released'), 0)::bigint AS to_wallets,
             coalesce(sum(o.wallet_usd) FILTER (WHERE o.status = 'released'), 0) AS wallet_usd
        FROM public.mp_orders o
       WHERE o.paid_at >= _start AND o.status IN ('paid', 'released', 'refunded')
       GROUP BY 1, 2
    ), r AS (
      SELECT date_trunc('month', o.refunded_at AT TIME ZONE 'Asia/Kolkata')::date AS mo, o.currency AS cur,
             sum(o.paid_minor)::bigint AS refunded
        FROM public.mp_orders o
       WHERE o.status = 'refunded' AND o.refunded_at >= _start
       GROUP BY 1, 2
    )
    SELECT coalesce(m.mo, r.mo), coalesce(m.cur, r.cur), coalesce(m.n, 0), coalesce(m.paid, 0), coalesce(m.fee, 0),
           coalesce(m.commission, 0), coalesce(m.photographer, 0), coalesce(r.refunded, 0), coalesce(m.held, 0),
           coalesce(m.to_wallets, 0), coalesce(m.wallet_usd, 0)
      FROM m FULL JOIN r ON r.mo = m.mo AND r.cur = m.cur
     ORDER BY 1 DESC, 2;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_money_months(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_money_months(integer) TO authenticated;

-- ── 6 · earlier settings ───────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_settings_history(_limit integer DEFAULT 30)
RETURNS TABLE (saved_at timestamptz, saved_by uuid, saved_by_name text, settings jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  RETURN QUERY
    WITH s AS (
      SELECT to_jsonb(t) - 'id' AS j FROM public.mp_settings t WHERE t.id
      UNION ALL
      SELECT a.detail -> 'new' FROM public.mp_audit a WHERE a.action = 'settings_update' AND jsonb_typeof(a.detail -> 'new') = 'object'
      UNION ALL
      SELECT a.detail -> 'old' FROM public.mp_audit a WHERE a.action = 'settings_update' AND jsonb_typeof(a.detail -> 'old') = 'object'
    ), u AS (
      SELECT DISTINCT ON (s.j ->> 'updated_at') s.j FROM s WHERE s.j ? 'updated_at' AND s.j ->> 'updated_at' IS NOT NULL
       ORDER BY s.j ->> 'updated_at'
    )
    SELECT (u.j ->> 'updated_at')::timestamptz, (u.j ->> 'updated_by')::uuid, p.full_name, u.j - 'updated_at' - 'updated_by'
      FROM u
      LEFT JOIN public.profiles p ON p.id = (u.j ->> 'updated_by')::uuid
     ORDER BY 1 DESC
     LIMIT least(greatest(coalesce(_limit, 30), 1), 100);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_settings_history(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_settings_history(integer) TO authenticated;

-- ── 7 · coupons looked into ────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_coupon_totals()
RETURNS TABLE (coupon_id uuid, uses bigint, off_inr bigint, off_usd bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  RETURN QUERY
    SELECT o.coupon_id, count(*),
           coalesce(sum(o.shown_minor - o.due_minor) FILTER (WHERE o.currency = 'inr'), 0)::bigint,
           coalesce(sum(o.shown_minor - o.due_minor) FILTER (WHERE o.currency = 'usd'), 0)::bigint
      FROM public.mp_orders o
     WHERE o.coupon_id IS NOT NULL AND o.status IN ('paid', 'released')
     GROUP BY o.coupon_id;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupon_totals() TO authenticated;

CREATE FUNCTION public.admin_mp_coupon_orders(_coupon uuid)
RETURNS TABLE (id uuid, paid_at timestamptz, title text, photo_id uuid, preview_key text, currency text, shown_minor bigint,
               paid_minor bigint, off_minor bigint, buyer_id uuid, buyer_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  RETURN QUERY
    SELECT o.id, o.paid_at, o.title, o.photo_id, ph.preview_key, o.currency, o.shown_minor, o.paid_minor,
           (o.shown_minor - o.due_minor)::bigint, o.buyer_id, pb.full_name
      FROM public.mp_orders o
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.profiles pb ON pb.id = o.buyer_id
     WHERE o.coupon_id = _coupon AND o.status IN ('paid', 'released')
     ORDER BY o.paid_at DESC
     LIMIT 200;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupon_orders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupon_orders(uuid) TO authenticated;

DO $post$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['admin_mp_orders_list(text,date,date,text,integer,integer,uuid)', 'admin_mp_refund_ask(uuid,text)',
                            'admin_mp_sales(date,date)', 'admin_mp_money_months(integer)', 'admin_mp_settings_history(integer)',
                            'admin_mp_coupon_totals()', 'admin_mp_coupon_orders(uuid)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8270-POST-001: who may call %', _t;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.mp_refund_done(uuid,text,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_refund_done(uuid,text,boolean,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.mp_refund_done(uuid,text,boolean,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8270-POST-002: mp_refund_done must be the server''s only';
  END IF;
  IF has_table_privilege('authenticated', 'public.mp_order_refunds', 'SELECT') OR has_table_privilege('anon', 'public.mp_order_refunds', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8270-POST-003: members can read money-back requests';
  END IF;
END
$post$;

COMMIT;
