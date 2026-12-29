-- 20261229_8360 · PHOTO MARKETPLACE: the photographer is told when a photo is sold and when the money is in the Wallet
-- (Owner, 29 Dec 2026, drawing "sold-news", item 87).   Lanes: staging, production.   Needs 8200, 8240, 8250, 8290.
--
--   1. Two new messages (bell and push), like the four of 8200: shop_photo_sold ("Your photo is sold": the photo, the
--      licence, the photographer's part and the day it is held until) and shop_photo_paid ("Money is in your Wallet").
--   2. One message per payment, not per photo: the trigger waits until the payment is complete (DEFERRED) and only the
--      first order of the photographer in that payment (or in that release) sends it, with the sum of all of them.
--      A message problem never stops a payment or a release: it is caught and written to the log.
--   3. The admin changes the words where the other messages are: Admin, Marketplace, Words and pages (kinds sold, paid).
--      Placeholders: {photo}, {amount}, {day}. Empty = our own words.
--
-- Orders paid or released before this file get no message.
-- Rollback: supabase/rollback/20261229_8360_marketplace_sold_news_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8360_marketplace_sold_news.sql
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regprocedure('public.mp_mails_check(jsonb)') IS NULL OR to_regprocedure('public.mp_money_text(bigint, text)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.notification_types t WHERE t.type = 'shop_photo_live') THEN
    RAISE EXCEPTION 'MP-8360-PRE-001: apply 8200, 8250 and 8290 first';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

-- ── 1 · the two messages ────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.notification_types
  (type, audience, group_key, wording_key, icon, channels, member_can_disable, pref_in_app, pref_push, pref_email, group_by, dedup_window, rate_per_hour)
SELECT t, 'member', 'account', 'notif.type.' || t, 'store', '{in_app,push}', false, NULL, NULL, NULL, 'none', interval '0', NULL
  FROM unnest(ARRAY['shop_photo_sold', 'shop_photo_paid']) t
ON CONFLICT (type) DO NOTHING;

-- The title or the words of one message. _own: what the admin typed (empty or NULL = our own words). The placeholders are
-- filled in one pass: a photo called "{amount}" stays a name.
CREATE FUNCTION public.mp_sale_words(_kind text, _part text, _own text, _title text, _photos bigint, _licence text, _amount text, _day text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE
    WHEN btrim(coalesce(_own, '')) <> '' THEN
      replace(replace(replace(replace(replace(replace(regexp_replace(btrim(_own), '[\x01-\x03]', '', 'g'),
        '{photo}', chr(1)), '{amount}', chr(2)), '{day}', chr(3)),
        chr(1), CASE WHEN _photos = 1 THEN t.title ELSE _photos || ' photos' END), chr(2), coalesce(_amount, '')), chr(3), coalesce(_day, ''))
    WHEN _kind = 'sold' AND _part = 'subject' THEN CASE WHEN _photos = 1 THEN 'Your photo is sold' ELSE _photos || ' of your photos are sold' END
    WHEN _kind = 'sold' THEN CASE WHEN _photos = 1 THEN '“' || t.title || '”, ' || CASE _licence WHEN 'extended' THEN 'Extended' ELSE 'Standard' END || ' licence. '
                                  ELSE '' END || _amount || ' is yours, held until ' || _day || '.'
    WHEN _part = 'subject' THEN 'Money is in your Wallet'
    ELSE _amount || ' for ' || CASE WHEN _photos = 1 THEN '“' || t.title || '”' ELSE _photos || ' photos' END || '.'
  END
  FROM (SELECT regexp_replace(coalesce(_title, ''), '[[:cntrl:]]', '', 'g') AS title) t
$fn$;
REVOKE ALL ON FUNCTION public.mp_sale_words(text, text, text, text, bigint, text, text, text) FROM PUBLIC, anon, authenticated;

-- ── 2 · sent once the payment or the release is complete ────────────────────────────────────────────────────────
CREATE FUNCTION public.tg_mp_orders_sale_news()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  _kind text := CASE NEW.status WHEN 'paid' THEN 'sold' ELSE 'paid' END;
  _r record; _amount text; _day text; _own jsonb;
BEGIN
  IF NEW.seller_id IS NULL THEN RETURN NULL; END IF;
  BEGIN
    -- all orders of this photographer in the same payment, or in the same release (now() is one moment per transaction)
    WITH g AS (
      SELECT o.id, o.title, o.licence, o.currency, o.photographer_minor, o.hold_until FROM public.mp_orders o
       WHERE o.seller_id = NEW.seller_id AND o.status = NEW.status
         AND CASE _kind WHEN 'sold' THEN o.paid_at = NEW.paid_at AND (o.id = NEW.id OR o.checkout_id = NEW.checkout_id)
                        ELSE o.released_at = NEW.released_at AND o.wallet_usd > 0 END)
    SELECT (array_agg(g.id ORDER BY g.id))[1] AS lead_id, count(*) AS photos, min(g.title) AS title, min(g.licence) AS licence, max(g.hold_until) AS until_at,
           (SELECT string_agg(public.mp_money_text(c.minor, c.currency), ' and ' ORDER BY c.currency)
              FROM (SELECT x.currency, sum(x.photographer_minor)::bigint AS minor FROM g x GROUP BY x.currency) c) AS amount
      INTO _r FROM g;
    IF _r.lead_id IS DISTINCT FROM NEW.id THEN RETURN NULL; END IF;       -- another order of the group sends it
    _amount := _r.amount;
    _day := to_char(_r.until_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY');
    SELECT coalesce(p.mails -> _kind, '{}'::jsonb) INTO _own FROM public.mp_page p WHERE p.id;
    PERFORM public.notification_centre_emit('shop_photo_' || _kind, NEW.seller_id, NULL, NEW.id,
      public.mp_sale_words(_kind, 'subject', _own ->> 'subject', _r.title, _r.photos, _r.licence, _amount, _day),
      public.mp_sale_words(_kind, 'body', _own ->> 'body', _r.title, _r.photos, _r.licence, _amount, _day), NULL);
  EXCEPTION WHEN OTHERS THEN                                    -- a message problem never stops a payment or a release
    RAISE LOG 'tg_mp_orders_sale_news: % for order % not sent: % / %', _kind, NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_orders_sale_news() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER mp_orders_sale_news AFTER UPDATE OF status ON public.mp_orders
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN ((OLD.status IN ('created', 'expired') AND NEW.status = 'paid') OR (OLD.status = 'paid' AND NEW.status = 'released' AND NEW.wallet_usd > 0))
  EXECUTE FUNCTION public.tg_mp_orders_sale_news();

-- ── 3 · the admin's words: two more kinds, from the live text ───────────────────────────────────────────────────
-- Each old text must be there exactly once; otherwise nothing is applied. The rollback puts each old text back.
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_mails_check(jsonb)', $a$('buyer', 'ready', 'live', 'rejected', 'failed')$a$, $b$('buyer', 'ready', 'live', 'rejected', 'failed', 'sold', 'paid')$b$),
    ('public.admin_mp_mail_test(text, jsonb)', $a$('buyer', 'ready', 'live', 'rejected', 'failed')$a$, $b$('buyer', 'ready', 'live', 'rejected', 'failed', 'sold', 'paid')$b$),
    ('public.admin_mp_mail_test(text, jsonb)', $a$  IF _kind <> 'buyer' THEN $a$,
     $b$  IF _kind IN ('sold', 'paid') THEN                                 -- 8360
    IF public.notification_centre_emit('shop_photo_' || _kind, _uid, NULL, NULL,
         public.mp_sale_words(_kind, 'subject', _subject, _s ->> 'photo', 1, 'standard', '₹239', to_char((now() AT TIME ZONE 'Asia/Kolkata') + interval '60 days', 'FMDD Mon YYYY')),
         public.mp_sale_words(_kind, 'body', _body, _s ->> 'photo', 1, 'standard', '₹239', to_char((now() AT TIME ZONE 'Asia/Kolkata') + interval '60 days', 'FMDD Mon YYYY'))) IS NULL THEN
      RAISE EXCEPTION 'MP-MAIL-005: your own bell does not take this message' USING ERRCODE = 'check_violation';
    END IF;
    RETURN;
  END IF;
  IF _kind <> 'buyer' THEN $b$)
  ) AS v(f, a, b) LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8360-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

-- made again with CREATE OR REPLACE: the privileges stay; written here once more
REVOKE ALL ON FUNCTION public.mp_mails_check(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_mail_test(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_mail_test(text, jsonb) TO authenticated;

DO $post$
BEGIN
  IF public.mp_sale_words('sold', 'body', NULL, 'Childhood', 1, 'standard', '₹0.88', '27 Feb 2027') <> '“Childhood”, Standard licence. ₹0.88 is yours, held until 27 Feb 2027.'
     OR public.mp_sale_words('sold', 'subject', ' ', 'Childhood', 3, 'standard', '₹2.64', '27 Feb 2027') <> '3 of your photos are sold'
     OR public.mp_sale_words('paid', 'body', NULL, 'Childhood', 1, 'standard', '₹0.88', NULL) <> '₹0.88 for “Childhood”.'
     OR public.mp_sale_words('paid', 'body', '{photo}: {amount} {day}', '{amount}', 1, 'standard', '₹5', NULL) <> '{amount}: ₹5 ' THEN
    RAISE EXCEPTION 'MP-8360-POST-001: the words are wrong';
  END IF;
  IF has_function_privilege('authenticated', 'public.mp_sale_words(text,text,text,text,bigint,text,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_mail_test(text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8360-POST-002: somebody can call what they should not';
  END IF;
END
$post$;

COMMIT;
