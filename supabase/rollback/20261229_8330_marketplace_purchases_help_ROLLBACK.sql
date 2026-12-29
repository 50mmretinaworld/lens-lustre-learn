-- ROLLBACK of 20261229_8330: receipt and licence paper, licence check, help with a purchase, more downloads.
-- Lost: the requests of buyers (mp_order_asks) and the downloads given on top of the 5. Orders and licences stay.
-- The changed functions go back to their text of before, changed in place (each text exactly once, else nothing).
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

DO $patch$
DECLARE _f text; _r record; _d text; _drop boolean;
BEGIN
  FOR _f, _drop IN SELECT * FROM (VALUES
    ('public.mp_my_purchases()', true),
    ('public.mp_download_claim(uuid, text, text)', false),
    ('public.mp_buyer_mail(uuid, text)', false),
    ('public.mp_checkout_mail(uuid, text)', false),
    ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean)', true)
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
      ('public.mp_buyer_mail(uuid, text)', $a$  INSERT INTO public.email_send_log$a$, $b$  _html := replace(_html, '<a href="' || _url, public.mp_receipt_html(ARRAY[_o.id]) || '<a href="' || _url);   -- 8330
  INSERT INTO public.email_send_log$b$),
      ('public.mp_buyer_mail(uuid, text)', $a$_o.licence_no || E'\n\nOpen my purchases: '$a$, $b$_o.licence_no || public.mp_receipt_text(ARRAY[_o.id]) || E'\n\nOpen my purchases: '$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$|| '</p>' || _rows$a$,
       $b$|| '</p>' || _rows || public.mp_receipt_html(ARRAY(SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout))   -- 8330$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$|| _plain || E'\n\nOpen$a$,
       $b$|| _plain || public.mp_receipt_text(ARRAY(SELECT o.id FROM public.mp_orders o WHERE o.checkout_id = _checkout)) || E'\n\nOpen$b$),
      -- the counts on Admin → Photographers open one photographer's orders; held = paid, not yet in the Wallet
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean)', $a$_order uuid DEFAULT NULL::uuid)$a$, $b$_order uuid DEFAULT NULL::uuid, _seller uuid DEFAULT NULL::uuid, _held boolean DEFAULT false)$b$),
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean)', $a$WHERE (_order IS NULL OR o.id = _order)$a$,
       $b$WHERE (_order IS NULL OR o.id = _order) AND (_seller IS NULL OR o.seller_id = _seller) AND (NOT coalesce(_held, false) OR o.status = 'paid')$b$),
      ('public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid, uuid, boolean)', $a$'downloads', r.downloads,$a$, $b$'downloads', r.downloads, 'download_limit', 5 + r.downloads_more,$b$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.b, '')) <> length(_r.b) THEN
        RAISE EXCEPTION 'MP-8330-UNPATCH: % does not hold the expected text exactly once: %', _f, left(_r.b, 60);
      END IF;
      _d := replace(_d, _r.b, _r.a);
    END LOOP;
    IF _drop THEN EXECUTE 'DROP FUNCTION ' || _f; END IF;
    EXECUTE _d;
  END LOOP;
END
$patch$;

REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;
REVOKE ALL ON FUNCTION public.mp_download_claim(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_download_claim(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.mp_buyer_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_checkout_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_orders_list(text, date, date, text, integer, integer, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.mp_order_help(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_order_asks(boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_order_ask_answer(uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_receipt(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_licence_paper(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_receipt_html(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_receipt_text(uuid[]) FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.mp_order_help(uuid, text, text);
DROP FUNCTION public.admin_mp_order_asks(boolean, integer);
DROP FUNCTION public.admin_mp_order_ask_answer(uuid, text, integer);
DROP FUNCTION public.mp_my_receipt(uuid);
DROP FUNCTION public.mp_licence_paper(text);
DROP FUNCTION public.mp_receipt_html(uuid[]);
DROP FUNCTION public.mp_receipt_text(uuid[]);
DROP TABLE public.mp_order_asks;

UPDATE public.mp_orders SET downloads = 5 WHERE downloads > 5;
ALTER TABLE public.mp_orders DROP CONSTRAINT mp_orders_downloads_check;
ALTER TABLE public.mp_orders DROP COLUMN downloads_more;
ALTER TABLE public.mp_orders ADD CONSTRAINT mp_orders_downloads_check CHECK (downloads BETWEEN 0 AND 5);

COMMIT;
