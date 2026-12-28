-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261228_8200 · PHOTO MARKETPLACE — the seller agreement is edited in Admin; a photographer hears about each photo
-- (Owner, 28 Dec 2026).  Lanes: staging, production.  Needs 8010, 8100, 8170.
--
-- 1 · AGREEMENT. mp_agreements keeps every version of the text for good, so what a photographer accepted can always be
--     shown. admin_mp_agreement_save() stores the new text, gives it the next version (2026-12-v2 …) and makes it the
--     current one in the same step: the number and the text can no longer differ. mp_settings.agreement_version now
--     points into that table.
--     Photographers accept again (Owner's choice): after a change an approved photographer keeps the photos on sale, but
--     must accept the new text (mp_seller_accept) before a new photo can be added.
-- 2 · PHOTO NEWS (Owner's choice: all four results), to the bell and the phone of the photographer:
--     preview ready · on sale · not accepted, with the reason · the file could not be used.
-- 3 · NO TIMER WAIT. The moment an upload is finished the preview job is started (mp_preview_wake_run, with its own
--     4-minute brake). Before, the photo waited for the 5-minute tick, which stays as the safety net.
-- 4 · ₹1. The ₹ price list may start at ₹1, Razorpay's own lowest payment (it was ₹10). The $ list still starts at $0.50.
-- 2 and 3 live in one trigger on mp_photos.status, and a fault in them never stops an upload or a decision.
--
-- Rollback: supabase/rollback/20261228_8200_marketplace_agreement_and_photo_news_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8200_marketplace_agreement_and_photo_news.sql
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
  IF to_regprocedure('public.mp_require_admin()') IS NULL OR to_regprocedure('public.mp_require_seller()') IS NULL
     OR to_regprocedure('public.mp_preview_wake_run(boolean)') IS NULL OR to_regclass('public.mp_price_asks') IS NULL
     OR to_regprocedure('public.notification_centre_emit(text,uuid,uuid,uuid,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8200-PRE-001: 8010, 8100, 8170 or the notification centre is not applied';
  END IF;
  IF to_regclass('public.mp_agreements') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8200-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1 · the agreement ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_agreements (
  version     text        PRIMARY KEY CHECK (version ~ '^[0-9A-Za-z._-]{1,40}$'),
  points      text[]      NOT NULL CHECK (cardinality(points) BETWEEN 1 AND 40),
  is_draft    boolean     NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid
);
COMMENT ON TABLE public.mp_agreements IS
  'Photo Marketplace (20261228_8200): every version of the seller agreement, kept for good. Written only by admin_mp_agreement_save().';
ALTER TABLE public.mp_agreements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read the seller agreement" ON public.mp_agreements FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.mp_agreements FROM PUBLIC, anon, authenticated;
GRANT SELECT (version, points, is_draft, created_at) ON public.mp_agreements TO authenticated;   -- not who wrote it

-- the text the website shows today (src/lib/marketplace/agreement.ts), under its own number and under the number in use
INSERT INTO public.mp_agreements (version, points)
SELECT v.version, ARRAY[
  'I took every photo I list, and I own its copyright, or I have written permission from the owner to sell licences for it.',
  'When a person can be recognised in a photo, I have their signed model release. When private property or artwork is the main subject, I have a property release where the law needs one.',
  'No photo I list copies someone else''s work, breaks any law, or uses a trademark or logo without permission.',
  '50mm Retina World sells licences to use my photo. The copyright stays with me.',
  'For each sale, the payment fee (Razorpay) is taken first. 50mm Retina World keeps its commission, a percentage of the price shown to the buyer. I receive the rest in my 50mm Wallet. It stays pending for the hold period in the settings, then I can withdraw it under the Wallet''s rules.',
  'A coupon is used only if I accept it. Its discount comes out of my share, not out of the commission.',
  'If a sale is refunded or the payment is reversed, my share of that sale is taken back.',
  '50mm Retina World may deduct any tax Indian law requires (for example TDS under section 194-O or GST TCS). I am responsible for my own taxes.',
  'If a photo is reported as stolen or unlawful, 50mm Retina World may remove it, hold the money from its sales, and suspend my seller account while it checks.',
  'I will help 50mm Retina World act under the Copyright Act, 1957 against anyone who uses my photos without a licence or removes the watermark or licence details.',
  '50mm Retina World may change this agreement. I will be asked to accept the new version before I can sell again.'
]
FROM (SELECT '2026-12-v1' AS version UNION SELECT s.agreement_version FROM public.mp_settings s WHERE s.id) v;

ALTER TABLE public.mp_settings ADD CONSTRAINT mp_settings_agreement_fk
  FOREIGN KEY (agreement_version) REFERENCES public.mp_agreements (version);

-- _base = the version the admin's screen was opened with. Only the "draft" line changed → no new version, nobody accepts again.
CREATE FUNCTION public.admin_mp_agreement_save(_points text[], _draft boolean, _base text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _cur public.mp_agreements; _p text[]; _month text; _n integer; _new text;
BEGIN
  PERFORM 1 FROM public.mp_settings WHERE id FOR UPDATE;
  SELECT a.* INTO _cur FROM public.mp_agreements a JOIN public.mp_settings s ON s.agreement_version = a.version WHERE s.id;
  IF _cur.version IS DISTINCT FROM _base THEN
    RAISE EXCEPTION 'MP-AGREE-004: somebody else changed the agreement. Open this page again' USING ERRCODE = 'serialization_failure';
  END IF;
  SELECT array_agg(btrim(x.t) ORDER BY x.o) INTO _p FROM unnest(_points) WITH ORDINALITY x(t, o) WHERE btrim(coalesce(x.t, '')) <> '';
  IF _p IS NULL OR cardinality(_p) > 40 THEN
    RAISE EXCEPTION 'MP-AGREE-002: the agreement needs 1 to 40 points' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_p) t WHERE char_length(t) > 1000) THEN
    RAISE EXCEPTION 'MP-AGREE-003: one point can have 1000 letters at most' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF _p = _cur.points THEN
    UPDATE public.mp_agreements SET is_draft = coalesce(_draft, is_draft) WHERE version = _cur.version;
    IF coalesce(_draft, _cur.is_draft) <> _cur.is_draft THEN
      INSERT INTO public.mp_audit (actor, action, detail)
      VALUES (_uid, 'agreement_draft_line', jsonb_build_object('version', _cur.version, 'draft', _draft));
    END IF;
    RETURN _cur.version;
  END IF;

  _month := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM');
  SELECT coalesce(max(substring(a.version FROM '-v([0-9]{1,6})$')::integer), 0) + 1 INTO _n
    FROM public.mp_agreements a WHERE a.version ~ ('^' || _month || '-v[0-9]{1,6}$');
  _new := _month || '-v' || _n;
  INSERT INTO public.mp_agreements (version, points, is_draft, created_by) VALUES (_new, _p, coalesce(_draft, _cur.is_draft), _uid);
  UPDATE public.mp_settings SET agreement_version = _new, updated_at = now(), updated_by = _uid WHERE id;
  INSERT INTO public.mp_audit (actor, action, detail)
  VALUES (_uid, 'agreement_save', jsonb_build_object('version', _new, 'before', _cur.version, 'points', cardinality(_p)));
  RETURN _new;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_agreement_save(text[], boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_agreement_save(text[], boolean, text) TO authenticated;

-- an approved photographer accepts the text on the screen; any other version than the current one is refused
CREATE FUNCTION public.mp_seller_accept(_version text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _cur text; _was text;
BEGIN
  SELECT agreement_version INTO _cur FROM public.mp_settings WHERE id;
  IF _version IS DISTINCT FROM _cur THEN
    RAISE EXCEPTION 'MP-SELLER-003: please read and accept the current seller agreement' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT agreement_version INTO _was FROM public.mp_sellers WHERE user_id = _uid FOR UPDATE;
  IF _was = _cur THEN RETURN; END IF;
  UPDATE public.mp_sellers SET agreement_version = _cur, agreement_accepted_at = now(), updated_at = now() WHERE user_id = _uid;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'seller_accept', _uid, jsonb_build_object('agreement_version', _cur, 'before', _was));
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_seller_accept(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_seller_accept(text) TO authenticated;

-- a new photo needs the current agreement; photos already there are not touched
CREATE FUNCTION public.tg_mp_photos_agreement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.mp_sellers s JOIN public.mp_settings t ON t.id AND t.agreement_version = s.agreement_version
                  WHERE s.user_id = NEW.seller_id) THEN
    RAISE EXCEPTION 'MP-AGREE-001: please read and accept the new seller agreement first' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_photos_agreement() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_photos_agreement BEFORE INSERT ON public.mp_photos
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_photos_agreement();

-- ── 4 · the ₹ price list from ₹1 (the 8090 function, two places changed: the lowest price and its message) ─────────
CREATE OR REPLACE FUNCTION public.admin_mp_settings_update(_patch jsonb)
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
   WHERE k NOT IN ('commission_pct', 'commission_pct_usd', 'store_fee_pct', 'coupon_max_pct', 'hold_days',
                   'max_original_mb', 'max_photos_per_seller', 'price_steps', 'price_steps_usd', 'agreement_version',
                   'remove_gps') LIMIT 1;
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'MP-SET-002: unknown setting %', _bad USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- 8090: the GPS switch takes JSON true / false only (not "true", 1 or null)
  IF _patch ? 'remove_gps' AND jsonb_typeof(_patch -> 'remove_gps') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'MP-SET-014: remove GPS must be true or false' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO _old FROM public.mp_settings WHERE id FOR UPDATE;
  _new := _old;
  BEGIN
    IF _patch ? 'commission_pct'        THEN _new.commission_pct        := (_patch ->> 'commission_pct')::numeric(5,2); END IF;
    IF _patch ? 'commission_pct_usd'    THEN _new.commission_pct_usd    := (_patch ->> 'commission_pct_usd')::numeric(5,2); END IF;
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
    IF _patch ? 'price_steps_usd' THEN
      IF jsonb_typeof(_patch -> 'price_steps_usd') <> 'array' THEN RAISE EXCEPTION 'x'; END IF;
      SELECT array_agg(v::integer ORDER BY o) INTO _steps FROM jsonb_array_elements_text(_patch -> 'price_steps_usd') WITH ORDINALITY AS e(v, o);
      _new.price_steps_usd := _steps;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'MP-SET-003: a value is not a number' USING ERRCODE = 'invalid_parameter_value';
  END;
  IF _patch ? 'remove_gps' THEN _new.remove_gps := (_patch -> 'remove_gps')::boolean; END IF;   -- 8090

  IF _new.commission_pct NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-005: ₹ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF _new.commission_pct_usd NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'MP-SET-013: $ commission must be 0%% to 50%%' USING ERRCODE = 'invalid_parameter_value'; END IF;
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
                 WHERE v IS NULL OR v < 1 OR v > 100000
                    OR (i > 1 AND v <= _new.price_steps[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-004: ₹ price list: 1 to 60 whole-rupee prices, ₹1 to ₹1,00,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _new.price_steps_usd IS NULL OR cardinality(_new.price_steps_usd) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM unnest(_new.price_steps_usd) WITH ORDINALITY a(v, i)
                 WHERE v IS NULL OR v < 50 OR v > 1000000
                    OR (i > 1 AND v <= _new.price_steps_usd[i - 1])) THEN
    RAISE EXCEPTION 'MP-SET-012: $ price list: 1 to 60 prices in cents, $0.50 to $10,000, each higher than the one before'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  UPDATE public.mp_settings
     SET commission_pct = _new.commission_pct, commission_pct_usd = _new.commission_pct_usd,
         store_fee_pct = _new.store_fee_pct, coupon_max_pct = _new.coupon_max_pct,
         hold_days = _new.hold_days, max_original_mb = _new.max_original_mb,
         max_photos_per_seller = _new.max_photos_per_seller, price_steps = _new.price_steps,
         price_steps_usd = _new.price_steps_usd, agreement_version = _new.agreement_version,
         remove_gps = _new.remove_gps,
         updated_at = now(), updated_by = _uid
   WHERE id
  RETURNING * INTO _new;   -- the table CHECKs refuse out-of-range values here

  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'settings_update', NULL, jsonb_build_object('old', to_jsonb(_old) - 'id', 'new', to_jsonb(_new) - 'id'));
  RETURN to_jsonb(_new) - 'id';
END
$fn$;

-- ── 2 + 3 · photo news, and the preview starts at once ─────────────────────────────────────────────────────────────
INSERT INTO public.notification_types
  (type, audience, group_key, wording_key, icon, channels, member_can_disable, pref_in_app, pref_push, pref_email, group_by, dedup_window, rate_per_hour)
SELECT t, 'member', 'account', 'notif.type.' || t, 'store', '{in_app,push}', false, NULL, NULL, NULL, 'none', interval '0', NULL
  FROM unnest(ARRAY['shop_photo_ready', 'shop_photo_live', 'shop_photo_rejected', 'shop_photo_failed']) t
ON CONFLICT (type) DO NOTHING;

CREATE FUNCTION public.tg_mp_photos_news()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE _type text; _title text; _text text; _name text := '“' || NEW.title || '”';
BEGIN
  IF NEW.status = 'queued' AND OLD.status IN ('uploading', 'rejected') THEN
    BEGIN
      PERFORM public.mp_preview_wake_run(false);
    EXCEPTION WHEN OTHERS THEN                                  -- the 5-minute tick starts it then
      RAISE LOG 'tg_mp_photos_news: preview of photo % not started at once: % / %', NEW.id, SQLSTATE, SQLERRM;
    END;
    RETURN NULL;
  END IF;

  IF NEW.status = 'review' AND OLD.status = 'processing' THEN
    _type := 'shop_photo_ready';    _title := 'Your photo is ready';
    _text := _name || ' has its preview. Our team checks it now, and we tell you the result.';
  ELSIF NEW.status = 'live' AND OLD.status = 'review' THEN
    _type := 'shop_photo_live';     _title := 'Your photo is on sale';
    _text := _name || ' is now in the Photo Marketplace.';
  ELSIF NEW.status = 'rejected' AND OLD.status IN ('review', 'live') THEN
    _type := 'shop_photo_rejected'; _title := 'Your photo was not accepted';
    _text := _name || coalesce(': ' || nullif(btrim(NEW.review_note), ''), ' was not accepted.');
  ELSIF NEW.status = 'failed' AND OLD.status = 'processing' THEN
    _type := 'shop_photo_failed';   _title := 'Your photo could not be used';
    _text := _name || ' could not be used. Open Sell your photos to see why, then upload it again.';
  ELSE
    RETURN NULL;
  END IF;

  BEGIN
    IF public.notification_centre_live('account', NEW.seller_id) THEN
      PERFORM public.notification_centre_emit(_type, NEW.seller_id, NULL, NEW.id, _title, _text, NULL);
    ELSE
      INSERT INTO public.user_notifications (user_id, type, title, message, reference_id)
      VALUES (NEW.seller_id, _type, _title, _text, NEW.id);
    END IF;
  EXCEPTION WHEN OTHERS THEN                                    -- a message problem never stops a preview or a decision
    RAISE LOG 'tg_mp_photos_news: % for photo % not sent: % / %', _type, NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_photos_news() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_photos_news AFTER UPDATE OF status ON public.mp_photos
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.tg_mp_photos_news();

DO $done$ BEGIN RAISE NOTICE 'MP-8200: agreement in Admin and photo news applied'; END $done$;

COMMIT;
