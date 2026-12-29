-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8330 · PHOTO MARKETPLACE — My purchases: receipt, licence paper with an online check, help with a purchase,
-- more downloads (Owner, 29 Dec 2026, checklist 22 36 37 50).
-- Lanes: staging, production.   Needs 8170, 8240, 8250, 8270.
--
--   1  mp_orders.downloads_more: downloads the team gave on top of the 5. mp_my_purchases and mp_download_claim count
--      with it; mp_my_purchases also answers `asks`, the buyer's own open requests for that order.
--   2  mp_my_receipt(order): everything the receipt and the licence paper show, for the buyer of that order or an admin.
--      mp_licence_paper(code): open to everybody with the link of the licence paper: the licence, the photo, the
--      photographer and the day, never who bought it. Licence numbers follow one another, so the code also holds the
--      photo number: nobody can read through the sales (the rule of 8080, mp_licence_check).
--   3  mp_order_asks: "Help with this purchase" (does not download, wrong file, money back) and "Ask for more
--      downloads". mp_order_help is the buyer; admin_mp_order_asks and admin_mp_order_ask_answer are Admin → Orders. The answer goes
--      to the buyer by e-mail.
--   4  The e-mail after paying carries the receipt: order numbers, amounts, payment, day (mp_receipt_html / _text),
--      for one photo (mp_buyer_mail) and for a cart (mp_checkout_mail).
--   5  admin_mp_orders_list also takes one photographer (_seller) and "held only" (_held): the counts on Admin →
--      Photographers (checklist 32) open these orders. Each row says how many downloads its licence has.
--
-- The changed functions are changed in place from their text in the database (each old text exactly once, else nothing
-- is applied), so what other steps changed in them stays.
--
-- Rollback: supabase/rollback/20261229_8330_marketplace_purchases_help_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8330_marketplace_purchases_help.sql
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
  IF to_regprocedure('public.mp_checkout_mail(uuid,text)') IS NULL OR to_regprocedure('public.mp_money_text(bigint,text)') IS NULL OR to_regclass('public.mp_order_refunds') IS NULL THEN
    RAISE EXCEPTION 'MP-8330-PRE-001: 8240, 8250 or 8270 is not applied';
  END IF;
  IF to_regclass('public.mp_order_asks') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8330-PRE-002: 8330 is applied already';
  END IF;
END
$pre$;

-- ── 1 · more downloads than five ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_orders ADD COLUMN downloads_more integer NOT NULL DEFAULT 0 CONSTRAINT mp_orders_downloads_more_ok CHECK (downloads_more BETWEEN 0 AND 100);
COMMENT ON COLUMN public.mp_orders.downloads_more IS 'Photo Marketplace (20261229_8330): downloads the team gave on top of the 5. Written by admin_mp_order_ask_answer.';
ALTER TABLE public.mp_orders DROP CONSTRAINT mp_orders_downloads_check;
ALTER TABLE public.mp_orders ADD CONSTRAINT mp_orders_downloads_check CHECK (downloads >= 0 AND downloads <= 5 + downloads_more);

-- ── 2 · requests of buyers ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_order_asks (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid        NOT NULL REFERENCES public.mp_orders (id) ON DELETE CASCADE,
  kind        text        NOT NULL CHECK (kind IN ('download', 'file', 'refund', 'more')),
  words       text        CHECK (words IS NULL OR char_length(words) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  done_by     uuid,
  answer      text        CHECK (answer IS NULL OR char_length(answer) BETWEEN 1 AND 1000),
  gave        integer     CHECK (gave IS NULL OR gave BETWEEN 1 AND 20)
);
COMMENT ON TABLE public.mp_order_asks IS
  'Photo Marketplace (20261229_8330): what a buyer asks about a purchase. Written only by mp_order_help and admin_mp_order_ask_answer. done_at NULL = waits for the team.';
ALTER TABLE public.mp_order_asks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_order_asks FROM PUBLIC, anon, authenticated;
-- P28: mp_order_asks · a few rows per order at most · one open request of a kind per order; also the FK index.
CREATE UNIQUE INDEX mp_order_asks_open_uidx ON public.mp_order_asks (order_id, kind) WHERE done_at IS NULL;
-- P28: mp_order_asks · small table · the Admin list, open requests first and newest first.
CREATE INDEX mp_order_asks_list_idx ON public.mp_order_asks (order_id, created_at DESC);

CREATE FUNCTION public.mp_order_help(_order uuid, _kind text, _words text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _o record; _w text := nullif(btrim(coalesce(_words, '')), ''); _id uuid;
BEGIN
  IF _uid IS NULL OR NOT public.account_is_live() THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('download', 'file', 'refund', 'more') THEN
    RAISE EXCEPTION 'MP-ASK-001: choose what is wrong' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _w IS NOT NULL AND char_length(_w) > 1000 THEN
    RAISE EXCEPTION 'MP-ASK-002: write up to 1,000 characters' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT o.id, o.status, o.downloads, o.downloads_more INTO _o FROM public.mp_orders o
   WHERE o.id = _order AND o.buyer_id = _uid AND o.status IN ('paid', 'released') FOR UPDATE;
  IF _o.id IS NULL THEN
    RAISE EXCEPTION 'MP-ASK-003: this purchase was not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _kind = 'more' AND _o.downloads < 5 + _o.downloads_more THEN
    RAISE EXCEPTION 'MP-ASK-004: you still have downloads left' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_order_asks a WHERE a.order_id = _order AND a.kind = _kind AND a.done_at IS NULL) THEN
    RAISE EXCEPTION 'MP-ASK-005: our team has this request already' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(*) FROM public.mp_order_asks a WHERE a.order_id = _order AND a.created_at > now() - interval '1 day') >= 8 THEN
    RAISE EXCEPTION 'MP-ASK-006: too many requests for this purchase today' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.mp_order_asks (order_id, kind, words) VALUES (_order, _kind, _w) RETURNING id INTO _id;
  RETURN _id;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_order_help(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_order_help(uuid, text, text) TO authenticated;

-- Admin → Orders: what buyers ask, with the order beside it. Open ones, oldest first; answered ones, newest first.
CREATE FUNCTION public.admin_mp_order_asks(_done boolean DEFAULT false, _limit integer DEFAULT 100)
RETURNS TABLE (id uuid, order_id uuid, kind text, words text, created_at timestamptz, done_at timestamptz, answer text, gave integer,
               title text, licence text, licence_no text, currency text, paid_minor bigint, order_status text, preview_key text,
               buyer_id uuid, buyer_name text, downloads integer, download_limit integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT a.id, a.order_id, a.kind, a.words, a.created_at, a.done_at, a.answer, a.gave,
           o.title, o.licence, o.licence_no, o.currency, o.paid_minor, o.status, ph.preview_key,
           o.buyer_id, pr.full_name, o.downloads, 5 + o.downloads_more
      FROM public.mp_order_asks a
      JOIN public.mp_orders o ON o.id = a.order_id
      LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
      LEFT JOIN public.profiles pr ON pr.id = o.buyer_id
     WHERE (a.done_at IS NOT NULL) = coalesce(_done, false)
     ORDER BY CASE WHEN a.done_at IS NULL THEN a.created_at END ASC, a.done_at DESC, a.id
     LIMIT least(greatest(coalesce(_limit, 100), 1), 500);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_order_asks(boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_order_asks(boolean, integer) TO authenticated;

-- The answer. `_more` gives that many more downloads. true = the buyer got it by e-mail.
CREATE FUNCTION public.admin_mp_order_ask_answer(_id uuid, _answer text, _more integer DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin();
  _a public.mp_order_asks; _o public.mp_orders;
  _w text := nullif(btrim(coalesce(_answer, '')), ''); _n integer := coalesce(_more, 0); _name text; _sent boolean := false;
  _url constant text := 'https://www.50mmretina.com/marketplace/purchases?tab=bought';
BEGIN
  IF _n NOT BETWEEN 0 AND 20 THEN
    RAISE EXCEPTION 'MP-ASK-007: give 1 to 20 more downloads' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _w IS NULL AND _n > 0 THEN
    _w := CASE _n WHEN 1 THEN 'You have 1 more download now.' ELSE 'You have ' || _n || ' more downloads now.' END;
  END IF;
  IF _w IS NULL OR char_length(_w) > 1000 THEN
    RAISE EXCEPTION 'MP-ASK-008: write the answer (up to 1,000 characters)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _a FROM public.mp_order_asks a WHERE a.id = _id FOR UPDATE;
  IF _a.id IS NULL THEN
    RAISE EXCEPTION 'MP-ASK-009: this request was not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF _a.done_at IS NOT NULL THEN
    RAISE EXCEPTION 'MP-ASK-010: this request is answered already' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO _o FROM public.mp_orders o WHERE o.id = _a.order_id FOR UPDATE;
  IF _n > 0 THEN
    IF _o.status NOT IN ('paid', 'released') THEN
      RAISE EXCEPTION 'MP-ASK-011: this order was refunded, it has no downloads' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.mp_orders o SET downloads_more = least(o.downloads_more + _n, 100) WHERE o.id = _o.id;
  END IF;
  UPDATE public.mp_order_asks a SET done_at = now(), done_by = _uid, answer = _w, gave = nullif(_n, 0) WHERE a.id = _id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'order_ask_answer', _o.buyer_id, jsonb_build_object('order', _o.id, 'ask', _id, 'kind', _a.kind, 'more', _n));
  IF _o.buyer_id IS NOT NULL THEN
    SELECT coalesce(nullif(p.full_name, ''), 'there') INTO _name FROM public.profiles p WHERE p.id = _o.buyer_id;
    BEGIN                                                              -- an e-mail problem never loses the answer
      _sent := public.mp_mail_queue(_o.buyer_id, left('About your purchase: ' || _o.title, 120),
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/></head><body style="background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,sans-serif;"><div style="padding:32px 24px;max-width:480px;margin:0 auto;color:#1c1c1f;"><h1 style="font-size:20px;margin:0 0 12px;">Hi '
          || public.mp_html(_name) || ',</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || replace(public.mp_html(_w), E'\n', '<br/>')
          || '</p><p style="font-size:15px;line-height:1.6;margin:0 0 24px;"><b>' || public.mp_html(_o.title) || '</b><br/>Licence number ' || coalesce(_o.licence_no, '')
          || '</p><a href="' || _url || '" style="display:inline-block;background:#141416;color:#ffffff;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;">Open my purchases</a></div></body></html>',
        'Hi ' || coalesce(_name, 'there') || E',\n\n' || _w || E'\n\n' || _o.title || E'\nLicence number ' || coalesce(_o.licence_no, '') || E'\n\nOpen my purchases: ' || _url,
        'marketplace-help', 'mp-ask-' || _id::text);
    EXCEPTION WHEN OTHERS THEN
      RAISE LOG 'admin_mp_order_ask_answer: % not mailed: % / %', _id, SQLSTATE, SQLERRM;
    END;
  END IF;
  RETURN coalesce(_sent, false);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_order_ask_answer(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_order_ask_answer(uuid, text, integer) TO authenticated;

-- ── 3 · receipt and licence paper ──────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_my_receipt(_order uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := auth.uid(); _r jsonb;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'MP-ORDER-001: sign in first' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object('id', o.id, 'title', o.title, 'photo_id', o.photo_id, 'preview_key', ph.preview_key,
           'licence', o.licence, 'licence_no', o.licence_no, 'licence_words', o.licence_words, 'currency', o.currency,
           'shown_minor', o.shown_minor, 'paid_minor', o.paid_minor, 'discount_pct', o.discount_pct, 'coupon_code', c.code,
           'paid_at', o.paid_at, 'status', o.status, 'refunded_at', o.refunded_at, 'gateway', o.gateway, 'gateway_payment_id', o.gateway_payment_id,
           'buyer_name', coalesce(nullif(btrim(pb.full_name), ''), u.email), 'buyer_email', u.email, 'seller_name', ps.full_name,
           'tax_line', (SELECT nullif(btrim(g.live #>> '{words,tax}'), '') FROM public.mp_page g WHERE g.id))
    INTO _r
    FROM public.mp_orders o
    LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
    LEFT JOIN public.mp_coupons c ON c.id = o.coupon_id
    LEFT JOIN public.profiles pb ON pb.id = o.buyer_id
    LEFT JOIN public.profiles ps ON ps.id = o.seller_id
    LEFT JOIN auth.users u ON u.id = o.buyer_id
   WHERE o.id = _order AND o.status IN ('paid', 'released', 'refunded')
     AND (o.buyer_id = _uid OR public.has_role(_uid, 'admin'::public.app_role));
  IF _r IS NULL THEN
    RAISE EXCEPTION 'MP-ASK-003: this purchase was not found' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN _r;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_receipt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_receipt(uuid) TO authenticated;

-- Everybody with the paper: is this licence real? _code = licence number + the photo number, "50MM-2026-000123-27df5dbc". NULL = no.
CREATE FUNCTION public.mp_licence_paper(_code text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT jsonb_build_object('licence_no', o.licence_no, 'state', CASE o.status WHEN 'refunded' THEN 'stopped' ELSE 'valid' END,
           'licence', o.licence, 'licence_words', o.licence_words, 'title', o.title, 'photo_id', o.photo_id,
           'preview_key', CASE WHEN ph.status <> 'removed' THEN ph.preview_key END, 'on_sale', coalesce(ph.status = 'live', false),
           'seller_id', o.seller_id, 'seller_name', ps.full_name, 'day', (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date)
    FROM regexp_match(btrim(coalesce(_code, '')), '^(50MM-[0-9]{4}-[0-9]{6,12})-([0-9a-f]{8})$', 'i') AS c(m)
    JOIN public.mp_orders o ON o.licence_no = upper(c.m[1]) AND left(coalesce(o.photo_id, o.id)::text, 8) = lower(c.m[2])
    LEFT JOIN public.mp_photos ph ON ph.id = o.photo_id
    LEFT JOIN public.profiles ps ON ps.id = o.seller_id
   WHERE o.status IN ('paid', 'released', 'refunded')
$fn$;
REVOKE ALL ON FUNCTION public.mp_licence_paper(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_licence_paper(text) TO anon, authenticated;

-- ── 4 · the receipt inside the e-mail after paying ─────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_receipt_html(_orders uuid[])
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _rows text; _sum bigint; _cur text; _n integer; _pay text; _at timestamptz; _tax text;
  _td constant text := '<td style="padding:8px 0;border-top:1px solid #e4e4e8;font-size:14px;line-height:1.5;vertical-align:top;';
BEGIN
  SELECT string_agg('<tr>' || _td || '">' || public.mp_html(o.title) || '<br/><span style="color:#5f5f66;">Order '
                    || left(o.id::text, 4) || '-' || substr(o.id::text, 5, 4) || '</span></td>' || _td || 'text-align:right;white-space:nowrap;">'
                    || public.mp_money_text(o.paid_minor, o.currency) || '</td></tr>', '' ORDER BY o.title, o.id),
         sum(o.paid_minor), min(o.currency), count(*), min(o.gateway_payment_id), min(o.paid_at)
    INTO _rows, _sum, _cur, _n, _pay, _at
    FROM public.mp_orders o WHERE o.id = ANY (_orders) AND o.status IN ('paid', 'released');
  IF _rows IS NULL THEN RETURN ''; END IF;
  SELECT nullif(btrim(g.live #>> '{words,tax}'), '') INTO _tax FROM public.mp_page g WHERE g.id;
  RETURN '<p style="font-size:15px;font-weight:600;margin:20px 0 6px;">Receipt</p><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 20px;">'
    || _rows || '<tr>' || _td || 'font-weight:600;">Paid</td>' || _td || 'text-align:right;white-space:nowrap;font-weight:600;">' || public.mp_money_text(_sum, _cur) || '</td></tr>'
    || '<tr><td colspan="2" style="font-size:13px;line-height:1.5;color:#5f5f66;padding:8px 0 0;">' || to_char(_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY, HH24:MI')
    || CASE WHEN _pay IS NOT NULL THEN ', payment ' || public.mp_html(_pay) ELSE '' END || CASE WHEN _tax IS NOT NULL THEN '<br/>' || public.mp_html(_tax) ELSE '' END
    || '<br/>Receipt and licence as PDF: My purchases.</td></tr></table>';
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_receipt_html(uuid[]) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_receipt_text(_orders uuid[])
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce(E'\n\nReceipt\n' || string_agg(o.title || ', order ' || left(o.id::text, 4) || '-' || substr(o.id::text, 5, 4) || ': '
                                                 || public.mp_money_text(o.paid_minor, o.currency), E'\n' ORDER BY o.title, o.id)
                  || E'\nPaid: ' || public.mp_money_text(sum(o.paid_minor)::bigint, min(o.currency)), '')
    FROM public.mp_orders o WHERE o.id = ANY (_orders) AND o.status IN ('paid', 'released')
$fn$;
REVOKE ALL ON FUNCTION public.mp_receipt_text(uuid[]) FROM PUBLIC, anon, authenticated;

-- ── 5 · the functions that change ──────────────────────────────────────────────────────────────────────────────
DO $patch$
DECLARE _f text; _r record; _d text; _drop boolean;
BEGIN
  FOR _f, _drop IN SELECT * FROM (VALUES
    ('public.mp_my_purchases()', true),
    ('public.mp_download_claim(uuid, text, text)', false),
    ('public.mp_buyer_mail(uuid, text)', false),
    ('public.mp_checkout_mail(uuid, text)', false),
    ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid)', true)
  ) AS v(f, d) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      ('public.mp_my_purchases()', $a$can_download boolean, licence_words jsonb)$a$, $b$can_download boolean, licence_words jsonb, asks jsonb)$b$),
      ('public.mp_my_purchases()', $a$o.licence_no, o.downloads, 5,$a$, $b$o.licence_no, o.downloads, 5 + o.downloads_more,$b$),
      ('public.mp_my_purchases()', $a$AND o.downloads < 5 AND$a$, $b$AND o.downloads < 5 + o.downloads_more AND$b$),
      ('public.mp_my_purchases()', $a$           o.licence_words
$a$, $b$           o.licence_words,
           (SELECT jsonb_object_agg(a.kind, a.created_at) FROM public.mp_order_asks a WHERE a.order_id = o.id AND a.done_at IS NULL)   -- 8330
$b$),
      ('public.mp_download_claim(uuid, text, text)', $a$IF _o.downloads >= 5 THEN$a$, $b$IF _o.downloads >= 5 + _o.downloads_more THEN$b$),
      ('public.mp_download_claim(uuid, text, text)', $a$all 5 downloads of this licence are used — contact support$a$,
       $b$all downloads of this licence are used. Press "Ask for more downloads" in My purchases$b$),
      ('public.mp_download_claim(uuid, text, text)', $a$_o.downloads + 1, 5,$a$, $b$_o.downloads + 1, 5 + _o.downloads_more,$b$),
      -- the receipt stands before the button; the title is escaped, so the button's text is there once
      ('public.mp_buyer_mail(uuid, text)', $a$  INSERT INTO public.email_send_log$a$, $b$  _html := replace(_html, '<a href="' || _url, public.mp_receipt_html(ARRAY[_o.id]) || '<a href="' || _url);   -- 8330
  INSERT INTO public.email_send_log$b$),
      ('public.mp_buyer_mail(uuid, text)', $a$_o.licence_no || E'\n\nOpen my purchases: '$a$, $b$_o.licence_no || public.mp_receipt_text(ARRAY[_o.id]) || E'\n\nOpen my purchases: '$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$|| '</p>' || _rows$a$,
       $b$|| '</p>' || _rows || public.mp_receipt_html(ARRAY(SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout))   -- 8330$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$|| _plain || E'\n\nOpen$a$,
       $b$|| _plain || public.mp_receipt_text(ARRAY(SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout)) || E'\n\nOpen$b$),
      -- the counts on Admin → Photographers open one photographer's orders; held = paid, not yet in the Wallet
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid)', $a$_order uuid DEFAULT NULL::uuid)$a$, $b$_order uuid DEFAULT NULL::uuid, _seller uuid DEFAULT NULL::uuid, _held boolean DEFAULT false)$b$),
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid)', $a$WHERE (_order IS NULL OR o.id = _order)$a$,
       $b$WHERE (_order IS NULL OR o.id = _order) AND (_seller IS NULL OR o.seller_id = _seller) AND (NOT coalesce(_held, false) OR o.status = 'paid')$b$),
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid)', $a$'downloads', r.downloads,$a$, $b$'downloads', r.downloads, 'download_limit', 5 + r.downloads_more,$b$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8330-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 60);
      END IF;
      _d := replace(_d, _r.a, _r.b);
    END LOOP;
    IF _drop THEN EXECUTE 'DROP FUNCTION ' || _f; END IF;
    EXECUTE _d;
  END LOOP;
END
$patch$;

-- made again: the privileges of before
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;
REVOKE ALL ON FUNCTION public.mp_download_claim(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_download_claim(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.mp_buyer_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_checkout_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean) TO authenticated;

DO $post$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['mp_order_help(uuid,text,text)', 'admin_mp_order_asks(boolean,integer)', 'admin_mp_order_ask_answer(uuid,text,integer)', 'mp_my_receipt(uuid)',
                            'mp_my_purchases()', 'mp_download_claim(uuid,text,text)'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN
      RAISE EXCEPTION 'MP-8330-POST-001: who may call %', _t;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('anon', 'public.mp_licence_paper(text)', 'EXECUTE') OR has_table_privilege('authenticated', 'public.mp_order_asks', 'SELECT') THEN
    RAISE EXCEPTION 'MP-8330-POST-002: the licence check is closed, or the requests are open';
  END IF;
END
$post$;

COMMIT;
