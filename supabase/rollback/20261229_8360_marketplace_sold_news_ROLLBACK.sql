-- ROLLBACK of 20261229_8360_marketplace_sold_news.sql. Messages already sent stay in the bell.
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

DROP TRIGGER IF EXISTS mp_orders_sale_news ON public.mp_orders;
DROP FUNCTION IF EXISTS public.tg_mp_orders_sale_news();

DO $patch$
DECLARE _r record; _d text; _from integer; _to integer;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_mails_check(jsonb)', $b$('buyer', 'ready', 'live', 'rejected', 'failed', 'sold', 'paid')$b$, $a$('buyer', 'ready', 'live', 'rejected', 'failed')$a$),
    ('public.admin_mp_mail_test(text, jsonb)', $b$('buyer', 'ready', 'live', 'rejected', 'failed', 'sold', 'paid')$b$, $a$('buyer', 'ready', 'live', 'rejected', 'failed')$a$)
  ) AS v(f, b, a) LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.b, '')) <> length(_r.b) THEN
      RAISE EXCEPTION 'MP-8360-UNDO: % does not hold the expected text exactly once: %', _r.f, left(_r.b, 60);
    END IF;
    _d := replace(_d, _r.b, _r.a);
    IF _r.f = 'public.admin_mp_mail_test(text, jsonb)' THEN             -- the added branch, up to the line that was there before
      _from := position($m$  IF _kind IN ('sold', 'paid') THEN $m$ IN _d);
      _to := position($m$  IF _kind <> 'buyer' THEN $m$ IN _d);
      IF _from = 0 OR _to <= _from THEN RAISE EXCEPTION 'MP-8360-UNDO: the added branch is not there'; END IF;
      _d := left(_d, _from - 1) || substr(_d, _to);
    END IF;
    EXECUTE _d;
  END LOOP;
END
$patch$;
REVOKE ALL ON FUNCTION public.mp_mails_check(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_mail_test(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_mail_test(text, jsonb) TO authenticated;

DROP FUNCTION IF EXISTS public.mp_sale_words(text, text, text, text, bigint, text, text, text);
UPDATE public.mp_page SET mails = mails - 'sold' - 'paid' WHERE id AND (mails ? 'sold' OR mails ? 'paid');
DELETE FROM public.notification_types t WHERE t.type IN ('shop_photo_sold', 'shop_photo_paid');

COMMIT;
