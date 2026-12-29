-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8250 · PHOTO MARKETPLACE — cart reminder emails (Owner, 29 Dec 2026).   Lanes: staging, production. Needs 8240.
--
--   mp_cart_mail         one row: on or off, every how many days, how many photos in one email, the words of the three
--                        kinds (price drop · new offer · cart is waiting). Edited in Admin, Marketplace, Cart emails.
--   mp_cart_mail_people  per member: when the last one went out, the key of the "Stop these emails" link, stopped or not.
--   mp_cart_mail_run     once a day (10:50 in India): members with photos in the cart whose last email (or whose oldest
--                        photo in the cart) is that many days old get ONE email with all the news in it. At most 80 a day,
--                        the longest waiting first; the rest go out the next day (free mail plan).
--   Nobody gets one who stopped them, who may not buy now, or whose cart holds nothing that is on sale.
--
-- Words may hold {photos} ("2 photos"), {Photos} ("Two photos"), {code} and {percent}.
--
-- Rollback: supabase/rollback/20261229_8250_marketplace_cart_mails_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8250_marketplace_cart_mails.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regprocedure('public.mp_mail_queue(uuid, text, text, text, text, text)') IS NULL OR to_regclass('public.mp_cart_mail') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8250-PRE-001: 8240 is not applied, or 8250 already is';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

-- ── 1 · settings, people, and what the last email told ─────────────────────────────────────────────────────────
CREATE TABLE public.mp_cart_mail (
  id          boolean     PRIMARY KEY DEFAULT true CHECK (id),
  is_on       boolean     NOT NULL DEFAULT true,
  days        integer     NOT NULL DEFAULT 15 CHECK (days BETWEEN 1 AND 90),
  photos      integer     NOT NULL DEFAULT 3 CHECK (photos BETWEEN 1 AND 6),
  words       jsonb       NOT NULL,
  site        text        NOT NULL,                                  -- this lane's own addresses, for the links and pictures
  cdn         text        NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid
);
COMMENT ON TABLE public.mp_cart_mail IS 'Photo Marketplace (8250): settings and words of the cart reminder emails, one row.';
ALTER TABLE public.mp_cart_mail ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_cart_mail FROM PUBLIC, anon, authenticated;
INSERT INTO public.mp_cart_mail (words, site, cdn)
SELECT '{"drop":  {"subject": "Price dropped on {photos} in your cart", "line": "{Photos} you kept cost less now."},
         "offer": {"subject": "{code}: {percent}% off the photos in your cart", "line": "A new coupon works on photos in your cart."},
         "wait":  {"subject": "Your cart is waiting", "line": "You kept these photos. They are still on sale."}}'::jsonb,
       CASE current_setting('p32.lane') WHEN 'production' THEN 'https://www.50mmretina.com' ELSE 'https://staging.50mmretina.com' END,
       CASE current_setting('p32.lane') WHEN 'production' THEN 'https://cdn.50mmretina.com/' ELSE 'https://cdn-staging.50mmretina.com/' END;

CREATE TABLE public.mp_cart_mail_people (
  user_id     uuid        PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  stop_key    uuid        NOT NULL DEFAULT gen_random_uuid(),
  last_at     timestamptz,
  stopped_at  timestamptz
);
COMMENT ON TABLE public.mp_cart_mail_people IS 'Photo Marketplace (8250): last cart email of a member, and whether they stopped them.';
-- P28: mp_cart_mail_people · one row per member who got a cart email · the link "Stop these emails" looks up by its key.
CREATE UNIQUE INDEX mp_cart_mail_people_key_uidx ON public.mp_cart_mail_people (stop_key);
ALTER TABLE public.mp_cart_mail_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_cart_mail_people FROM PUBLIC, anon, authenticated;

-- the prices of the last email: the same price drop is news only once
ALTER TABLE public.mp_cart
  ADD COLUMN told_std     integer,
  ADD COLUMN told_ext     integer,
  ADD COLUMN told_std_usd integer,
  ADD COLUMN told_ext_usd integer;

-- ── 2 · the email ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_money_text(_minor bigint, _currency text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT CASE _currency WHEN 'inr' THEN '₹' ELSE '$' END
         || CASE WHEN _minor % 100 = 0 THEN to_char(_minor / 100, 'FM999,999,990') ELSE to_char(_minor / 100.0, 'FM999,999,990.00') END
$fn$;
REVOKE ALL ON FUNCTION public.mp_money_text(bigint, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_cart_mail_words(_t text, _photos bigint, _code text, _pct integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT replace(replace(replace(replace(_t, '{photos}', _photos || CASE WHEN _photos = 1 THEN ' photo' ELSE ' photos' END),
                 '{Photos}', coalesce((ARRAY['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'])[_photos], _photos::text) || CASE WHEN _photos = 1 THEN ' photo' ELSE ' photos' END),
                 '{code}', coalesce(_code, '')), '{percent}', coalesce(_pct::text, ''))
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_words(text, bigint, text, integer) FROM PUBLIC, anon, authenticated;

-- _rows: [{title, by, preview, currency, was (old price or null), now}]; _more: a second piece of news, or NULL.
-- Answers {html, text}.
CREATE FUNCTION public.mp_cart_mail_html(_line text, _more text, _rows jsonb, _stop_key uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _s public.mp_cart_mail; _r record; _h text := ''; _t text := ''; _cart text; _stop text;
BEGIN
  SELECT * INTO _s FROM public.mp_cart_mail WHERE id;
  _cart := _s.site || '/marketplace/purchases';
  _stop := _s.site || '/marketplace/cart-emails?key=' || _stop_key;
  FOR _r IN SELECT x.title, x."by" AS seller, x.preview, x.currency, x.was, x.now FROM jsonb_to_recordset(_rows) AS x(title text, "by" text, preview text, currency text, was bigint, now bigint) LOOP
    _h := _h || '<tr><td width="88" style="padding:10px 0;border-bottom:1px solid #e4eae6;">'
      || CASE WHEN _r.preview ~ '^market/preview/[0-9a-f-]{36}\.webp$'
              THEN '<img src="' || _s.cdn || _r.preview || '" width="76" height="57" alt="" style="display:block;border-radius:8px;object-fit:cover;"/>' ELSE '' END
      || '</td><td style="padding:10px 12px 10px 0;border-bottom:1px solid #e4eae6;font-size:16px;line-height:1.4;"><b>' || public.mp_html(_r.title) || '</b><br/><span style="color:#55605a;font-size:14px;">'
      || public.mp_html(_r.seller) || '</span></td><td align="right" style="padding:10px 0;border-bottom:1px solid #e4eae6;font-size:16px;line-height:1.4;font-weight:700;white-space:nowrap;">'
      || CASE WHEN _r.was IS NOT NULL THEN '<s style="display:block;color:#55605a;font-weight:400;font-size:14px;">' || public.mp_money_text(_r.was, _r.currency) || '</s>' ELSE '' END
      || public.mp_money_text(_r.now, _r.currency) || '</td></tr>';
    _t := _t || E'\n' || _r.title || ', ' || coalesce(_r.seller, '') || ': ' || public.mp_money_text(_r.now, _r.currency)
      || CASE WHEN _r.was IS NOT NULL THEN ' (before ' || public.mp_money_text(_r.was, _r.currency) || ')' ELSE '' END;
  END LOOP;
  RETURN jsonb_build_object(
    'html', '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width"/></head><body style="margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,sans-serif;"><div style="padding:20px 18px;max-width:520px;margin:0 auto;color:#111513;"><h1 style="font-size:24px;line-height:1.15;letter-spacing:-0.02em;margin:0 0 6px;">'
      || public.mp_html(_line) || '</h1>' || CASE WHEN _more IS NULL THEN '' ELSE '<p style="font-size:16px;line-height:1.5;margin:6px 0;">' || public.mp_html(_more) || '</p>' END
      || '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">' || _h || '</table><a href="' || _cart
      || '" style="display:block;text-align:center;background:#0b7a4b;color:#ffffff;font-size:16px;font-weight:700;border-radius:12px;padding:14px;margin-top:16px;text-decoration:none;">Open my cart</a><p style="font-size:13px;color:#55605a;line-height:1.5;margin:14px 0 0;">You get this because photos wait in your cart. <a href="'
      || _stop || '" style="color:#55605a;">Stop these emails.</a></p></div></body></html>',
    'text', _line || coalesce(E'\n\n' || _more, '') || E'\n' || _t || E'\n\nOpen my cart: ' || _cart
      || E'\n\nYou get this because photos wait in your cart. Stop these emails: ' || _stop);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_html(text, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;

-- What one member would read now: {kind, subject, html, text}. NULL = nothing in the cart is on sale.
CREATE FUNCTION public.mp_cart_mail_compose(_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _s public.mp_cart_mail; _p public.mp_cart_mail_people; _all bigint; _drops bigint; _rows jsonb; _c record; _new boolean; _k text; _w jsonb; _more text; _out jsonb;
BEGIN
  SELECT * INTO _s FROM public.mp_cart_mail WHERE id;
  SELECT * INTO _p FROM public.mp_cart_mail_people m WHERE m.user_id = _user;

  -- the best coupon that is shown to buyers and that a photographer of this cart takes; new = since the last email
  SELECT c.id, c.code, c.pct, greatest(c.starts_at, c.created_at, min(cs.decided_at)) > coalesce(_p.last_at, '-infinity') AS fresh INTO _c
    FROM public.mp_coupons c JOIN public.mp_coupon_sellers cs ON cs.coupon_id = c.id AND cs.accepted
    JOIN public.mp_photos ph ON ph.seller_id = cs.seller_id AND ph.status = 'live'
    JOIN public.mp_cart k ON k.photo_id = ph.id AND k.user_id = _user
   WHERE c.listed AND c.ended_at IS NULL AND now() >= c.starts_at AND now() < c.ends_at
     AND (c.max_uses IS NULL OR c.max_uses > (SELECT count(*) FROM public.mp_orders o WHERE o.coupon_id = c.id AND o.status IN ('paid', 'released')))
   GROUP BY c.id ORDER BY 4 DESC, c.pct DESC, c.ends_at LIMIT 1;
  _new := coalesce(_c.fresh, false);

  WITH x AS (
    SELECT ph.id, ph.title, pr.full_name AS by, ph.preview_key AS preview, k.added_at,
           CASE WHEN ph.price_std IS NOT NULL THEN 'inr' ELSE 'usd' END AS currency,
           CASE WHEN ph.price_std IS NOT NULL THEN (CASE k.licence WHEN 'standard' THEN ph.price_std ELSE ph.price_ext END)::bigint * 100
                ELSE (CASE k.licence WHEN 'standard' THEN ph.price_std_usd ELSE ph.price_ext_usd END)::bigint END AS price,
           CASE WHEN ph.price_std IS NOT NULL THEN (CASE k.licence WHEN 'standard' THEN coalesce(k.told_std, k.seen_std) ELSE coalesce(k.told_ext, k.seen_ext) END)::bigint * 100
                ELSE (CASE k.licence WHEN 'standard' THEN coalesce(k.told_std_usd, k.seen_std_usd) ELSE coalesce(k.told_ext_usd, k.seen_ext_usd) END)::bigint END AS before,
           EXISTS (SELECT 1 FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = _c.id AND cs.seller_id = ph.seller_id AND cs.accepted) AS coupon
      FROM public.mp_cart k
      JOIN public.mp_photos ph ON ph.id = k.photo_id AND ph.status = 'live'
      JOIN public.mp_sellers s ON s.user_id = ph.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = ph.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE k.user_id = _user AND NOT EXISTS (SELECT 1 FROM public.mp_orders o WHERE o.buyer_id = _user AND o.photo_id = k.photo_id
             AND o.licence = k.licence AND o.status IN ('paid', 'released'))
  ), y AS (SELECT count(*) AS n, count(*) FILTER (WHERE before > price) AS d FROM x)
  SELECT y.n, y.d, (SELECT jsonb_agg(jsonb_build_object('title', z.title, 'by', z.by, 'preview', z.preview, 'currency', z.currency,
                       'was', CASE WHEN y.d > 0 THEN CASE WHEN z.before > z.price THEN z.before END WHEN _new AND z.coupon THEN z.price END,
                       'now', CASE WHEN y.d = 0 AND _new AND z.coupon THEN z.price - (z.price * _c.pct) / 100 ELSE z.price END) ORDER BY z.first DESC, z.added_at DESC, z.id)
                      FROM (SELECT x.*, CASE WHEN y.d > 0 THEN x.before > x.price WHEN _new THEN x.coupon ELSE false END AS first FROM x
                             ORDER BY first DESC NULLS LAST, x.added_at DESC, x.id LIMIT _s.photos) z)
    INTO _all, _drops, _rows FROM y;
  IF coalesce(_all, 0) = 0 THEN RETURN NULL; END IF;

  _k := CASE WHEN _drops > 0 THEN 'drop' WHEN _new THEN 'offer' ELSE 'wait' END;
  _w := _s.words -> _k;
  -- one email carries all the news: a price drop and a new coupon together
  IF _k = 'drop' AND _new THEN _more := public.mp_cart_mail_words(_s.words #>> '{offer,subject}', _all, _c.code, _c.pct); END IF;
  _out := public.mp_cart_mail_html(public.mp_cart_mail_words(_w ->> 'line', CASE _k WHEN 'drop' THEN _drops ELSE _all END, _c.code, _c.pct), _more, _rows, coalesce(_p.stop_key, gen_random_uuid()));
  RETURN _out || jsonb_build_object('kind', _k, 'subject', public.mp_cart_mail_words(_w ->> 'subject', CASE _k WHEN 'drop' THEN _drops ELSE _all END, _c.code, _c.pct));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_compose(uuid) FROM PUBLIC, anon, authenticated;

-- the daily task: answers how many went to the queue
CREATE FUNCTION public.mp_cart_mail_run(_payload jsonb DEFAULT '{}'::jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _s public.mp_cart_mail; _buy text; _r record; _m jsonb; _n integer := 0;
BEGIN
  SELECT * INTO _s FROM public.mp_cart_mail WHERE id;
  SELECT coalesce(g.live #>> '{who,buy}', 'all') INTO _buy FROM public.mp_page g WHERE g.id;
  IF NOT _s.is_on OR _buy = 'off' THEN RETURN 0; END IF;
  FOR _r IN
    SELECT k.user_id, coalesce(max(m.last_at), min(k.added_at)) AS since
      FROM public.mp_cart k LEFT JOIN public.mp_cart_mail_people m ON m.user_id = k.user_id
      JOIN public.profiles p ON p.id = k.user_id AND NOT p.is_suspended AND NOT p.is_banned
     WHERE m.stopped_at IS NULL AND public.feature_allowed('marketplace', k.user_id)
       AND (_buy = 'all' OR public.has_role(k.user_id, 'admin'::public.app_role)
            OR EXISTS (SELECT 1 FROM public.feature_access_members f WHERE f.feature = 'marketplace' AND f.user_id = k.user_id))
     GROUP BY k.user_id
    HAVING coalesce(max(m.last_at), min(k.added_at)) <= now() - make_interval(days => _s.days)
     ORDER BY 2, 1 LIMIT 80
  LOOP
    BEGIN                                                            -- one bad cart never stops the others
      INSERT INTO public.mp_cart_mail_people (user_id) VALUES (_r.user_id) ON CONFLICT (user_id) DO NOTHING;
      _m := public.mp_cart_mail_compose(_r.user_id);
      IF _m IS NULL THEN CONTINUE; END IF;
      IF public.mp_mail_queue(_r.user_id, _m ->> 'subject', _m ->> 'html', _m ->> 'text', 'marketplace-cart',
                              'mp-cart-' || _r.user_id || '-' || to_char(now(), 'YYYYMMDD')) THEN _n := _n + 1; END IF;
      UPDATE public.mp_cart_mail_people m SET last_at = now() WHERE m.user_id = _r.user_id;
      UPDATE public.mp_cart k SET told_std = ph.price_std, told_ext = ph.price_ext, told_std_usd = ph.price_std_usd, told_ext_usd = ph.price_ext_usd
        FROM public.mp_photos ph WHERE k.user_id = _r.user_id AND ph.id = k.photo_id;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'MP-CARTMAIL-001: % not mailed: % / %', _r.user_id, SQLSTATE, SQLERRM;
    END;
  END LOOP;
  RETURN _n;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_run(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_cart_mail_run(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.marketplace-cart-mail', 'sql:public.mp_cart_mail_run', 1, ARRAY[60], 60, 1,
        '8250: Photo Marketplace, cart reminder emails; daily 05:20 UTC (10:50 India), at most 80; 1 try (the next day catches up)');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('marketplace-cart-mail', 31, '20 5 * * *', 'SELECT public.cron_run(''marketplace-cart-mail'');',
        public.cron_next_due('20 5 * * *', now()));

-- ── 3 · "Stop these emails" — the link of the email, without signing in ────────────────────────────────────────
-- _stop NULL: only look. Answers 'on', 'stopped', or NULL when the key is unknown.
CREATE FUNCTION public.mp_cart_mail_choice(_key uuid, _stop boolean DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _m public.mp_cart_mail_people;
BEGIN
  IF _stop IS NOT NULL THEN
    UPDATE public.mp_cart_mail_people m SET stopped_at = CASE WHEN _stop THEN coalesce(m.stopped_at, now()) END WHERE m.stop_key = _key;
  END IF;
  SELECT * INTO _m FROM public.mp_cart_mail_people m WHERE m.stop_key = _key;
  RETURN CASE WHEN _m.user_id IS NULL THEN NULL WHEN _m.stopped_at IS NULL THEN 'on' ELSE 'stopped' END;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_choice(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_cart_mail_choice(uuid, boolean) TO anon, authenticated;

-- The newest photos on sale, with the prices each kind of email would show: for the preview in Admin and the test.
CREATE FUNCTION public.mp_cart_mail_samples()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT coalesce(jsonb_agg(jsonb_build_object('title', x.title, 'by', x.full_name, 'preview', x.preview_key, 'currency', x.cur, 'price', x.price,
                    'before', ((x.price / 100 * 5 + 3) / 4) * 100, 'coupon', x.price - x.price * 20 / 100) ORDER BY x.reviewed_at DESC NULLS LAST, x.id), '[]'::jsonb)
    FROM (SELECT p.id, p.title, pr.full_name, p.preview_key, p.reviewed_at, CASE WHEN p.price_std IS NOT NULL THEN 'inr' ELSE 'usd' END AS cur,
                 coalesce(p.price_std::bigint * 100, p.price_std_usd) AS price
            FROM public.mp_photos p JOIN public.profiles pr ON pr.id = p.seller_id
           WHERE p.status = 'live' ORDER BY p.reviewed_at DESC NULLS LAST, p.id LIMIT 6) x
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_samples() FROM PUBLIC, anon, authenticated;

-- ── 4 · Admin ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.admin_mp_cart_mail()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN (SELECT jsonb_build_object('on', s.is_on, 'days', s.days, 'photos', s.photos, 'words', s.words, 'samples', public.mp_cart_mail_samples()) FROM public.mp_cart_mail s WHERE s.id);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_cart_mail() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_cart_mail() TO authenticated;

CREATE FUNCTION public.mp_cart_mail_check(_doc jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $fn$
DECLARE _k text; _f text; _v text;
BEGIN
  IF jsonb_typeof(_doc) IS DISTINCT FROM 'object' OR jsonb_typeof(_doc -> 'on') IS DISTINCT FROM 'boolean'
     OR coalesce(_doc ->> 'days', '') !~ '^[0-9]{1,2}$' OR (_doc ->> 'days')::integer NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'MP-CARTMAIL-002: every 1 to 90 days' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(_doc ->> 'photos', '') !~ '^[1-6]$' THEN
    RAISE EXCEPTION 'MP-CARTMAIL-003: 1 to 6 photos in one email' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOREACH _k IN ARRAY ARRAY['drop', 'offer', 'wait'] LOOP
    FOREACH _f IN ARRAY ARRAY['subject', 'line'] LOOP
      _v := btrim(coalesce(_doc #>> ARRAY['words', _k, _f], ''));
      IF _v = '' OR char_length(_v) > (CASE _f WHEN 'subject' THEN 90 ELSE 140 END) OR _v ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'MP-CARTMAIL-004: write a subject (up to 90 letters) and a first line (up to 140)' USING ERRCODE = 'invalid_parameter_value';
      END IF;
    END LOOP;
  END LOOP;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_cart_mail_check(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_mp_cart_mail_save(_doc jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  PERFORM public.mp_cart_mail_check(_doc);
  UPDATE public.mp_cart_mail s SET is_on = (_doc ->> 'on')::boolean, days = (_doc ->> 'days')::integer, photos = (_doc ->> 'photos')::integer,
         words = (SELECT jsonb_object_agg(k, jsonb_build_object('subject', btrim(_doc #>> ARRAY['words', k, 'subject']), 'line', btrim(_doc #>> ARRAY['words', k, 'line'])))
                    FROM unnest(ARRAY['drop', 'offer', 'wait']) k),
         updated_at = now(), updated_by = _uid WHERE s.id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'cart_mail_save', NULL, jsonb_build_object('on', _doc -> 'on', 'days', _doc -> 'days', 'photos', _doc -> 'photos'));
  RETURN public.admin_mp_cart_mail();
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_cart_mail_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_cart_mail_save(jsonb) TO authenticated;

-- the words as they stand in the boxes, with the newest photos of the shop, to the admin's own address
CREATE FUNCTION public.admin_mp_cart_mail_test(_kind text, _doc jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _rows jsonb; _m jsonb; _n bigint; _key uuid;
BEGIN
  PERFORM public.mp_cart_mail_check(_doc);
  IF _kind IS NULL OR _kind NOT IN ('drop', 'offer', 'wait') THEN
    RAISE EXCEPTION 'MP-CARTMAIL-005: choose a kind of email' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO public.mp_cart_mail_people (user_id) VALUES (_uid) ON CONFLICT (user_id) DO NOTHING;
  SELECT m.stop_key INTO _key FROM public.mp_cart_mail_people m WHERE m.user_id = _uid;
  SELECT jsonb_agg(x.v || jsonb_build_object('was', CASE _kind WHEN 'drop' THEN x.v -> 'before' WHEN 'offer' THEN x.v -> 'price' END,
                                             'now', CASE _kind WHEN 'offer' THEN x.v -> 'coupon' ELSE x.v -> 'price' END) ORDER BY x.n), count(*)
    INTO _rows, _n FROM jsonb_array_elements(public.mp_cart_mail_samples()) WITH ORDINALITY x(v, n) WHERE x.n <= (_doc ->> 'photos')::integer;
  IF coalesce(_n, 0) = 0 THEN
    RAISE EXCEPTION 'MP-CARTMAIL-006: a test needs one photo on sale' USING ERRCODE = 'no_data_found';
  END IF;
  _m := public.mp_cart_mail_html(public.mp_cart_mail_words(_doc #>> ARRAY['words', _kind, 'line'], _n, 'SPRING20', 20), NULL, _rows, _key);
  IF NOT public.mp_mail_queue(_uid, public.mp_cart_mail_words(_doc #>> ARRAY['words', _kind, 'subject'], _n, 'SPRING20', 20), _m ->> 'html', _m ->> 'text',
                              'marketplace-cart-test', 'mp-cart-test-' || gen_random_uuid()) THEN
    RAISE EXCEPTION 'MP-CARTMAIL-007: your own address does not take our emails' USING ERRCODE = 'check_violation';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_cart_mail_test(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_cart_mail_test(text, jsonb) TO authenticated;

COMMIT;
