-- 20261230_8380 · PHOTO MARKETPLACE: a sold photo is never deleted; On sale, Sold out, Hidden
-- (Owner, 30 Dec 2026, drawing "Sold photos: what changes", parts 1 to 8).   Lanes: staging, production.
-- Needs 8200, 8230, 8240, 8290, 8330, 8340, 8350.
--
--   1. The lock: a photo with a paid licence cannot be deleted or set to removed, and its original file cannot be marked
--      deleted, by anybody (trigger mp_photos_sold_lock). A refunded licence does not count: all refunded = never sold.
--   2. The photographer chooses On sale, Sold out or Hidden, and may stop the sale after a number of licences
--      (mp_photo_sale). The last licence sets Sold out by itself. Two payments at the same moment cannot pass the number:
--      mp_order_precheck locks the photo.
--   3. An admin has the same three choices, with a reason (admin_mp_photo_edit: state, reason). A photo our team hid is put
--      back by our team only. While it is hidden WITH a reason, money that was not paid out yet waits (as "Remove" did).
--   4. The buyer keeps the download: also of a photo taken down before today, and after the photographer closed the account.
--      When a photographer leaves (mp_sellers row deleted), sold photos stay without an owner, for their buyers only; photos
--      never sold are marked failed, so the usual sweep deletes their files, and then their rows.
--   5. The purchase e-mails carry a link per bought photo. One new line in the seller agreement: photographers accept again.
--
-- Shop cards say sold out inside the `card` value they already carry; no real number of sales reaches the shop.
-- The functions changed in place are kept, before and after, in mp_patch_8380 (private), for an exact rollback.
-- Rollback: supabase/rollback/20261230_8380_marketplace_sold_photos_stay_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261230_8380_marketplace_sold_photos_stay.sql
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
  IF to_regprocedure('public.mp_card_of(jsonb, jsonb)') IS NULL OR to_regprocedure('public.mp_my_team_news()') IS NULL
     OR to_regprocedure('public.mp_checkout_mail(uuid, text)') IS NULL OR to_regclass('public.mp_agreements') IS NULL THEN
    RAISE EXCEPTION 'MP-8380-PRE-001: apply 8200 to 8350 first';
  END IF;
  IF to_regclass('public.mp_patch_8380') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8380-PRE-002: already applied — roll back first';
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

-- ── 1 · the photo knows more ────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_photos
  ADD COLUMN sold_out_at timestamptz,
  ADD COLUMN sale_limit  integer CONSTRAINT mp_photos_sale_limit_ok CHECK (sale_limit BETWEEN 1 AND 100000),
  ADD COLUMN hidden_by   text    CONSTRAINT mp_photos_hidden_by_ok CHECK (hidden_by IN ('seller', 'team', 'left')),
  ADD COLUMN hidden_note text    CONSTRAINT mp_photos_hidden_note_ok CHECK (char_length(hidden_note) BETWEEN 1 AND 500),
  ADD COLUMN recheck     boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.mp_photos.sold_out_at IS '8380: shown in the shop as Sold out, cannot be bought. NULL = on sale (when status = live).';
COMMENT ON COLUMN public.mp_photos.sale_limit IS '8380: Sold out by itself after this many paid licences. NULL = no limit.';
COMMENT ON COLUMN public.mp_photos.hidden_by IS '8380: who hid it: the photographer (seller), our team, or left = the photographer closed the account.';
COMMENT ON COLUMN public.mp_photos.recheck IS '8380: words changed while it was hidden; our team checks it before it is on sale again.';

-- the photo outlives its photographer (only a sold one: see mp_sellers_leave)
DO $fk$
DECLARE _c text;
BEGIN
  SELECT c.conname INTO STRICT _c FROM pg_constraint c
   WHERE c.conrelid = 'public.mp_photos'::regclass AND c.confrelid = 'public.mp_sellers'::regclass AND c.contype = 'f';
  EXECUTE format('ALTER TABLE public.mp_photos DROP CONSTRAINT %I', _c);
END
$fk$;
ALTER TABLE public.mp_photos ALTER COLUMN seller_id DROP NOT NULL;
ALTER TABLE public.mp_photos ADD CONSTRAINT mp_photos_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.mp_sellers (user_id) ON DELETE SET NULL;

-- how many licences are sold now (a refunded one is not)
CREATE FUNCTION public.mp_licences_sold(_photo uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = _photo AND o.status IN ('paid', 'released')
$fn$;
REVOKE ALL ON FUNCTION public.mp_licences_sold(uuid) FROM PUBLIC, anon, authenticated;

-- what the photographer's page and Admin show about the sale of one photo
CREATE FUNCTION public.mp_sale_state(_p public.mp_photos)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT jsonb_build_object('state', CASE WHEN _p.status = 'hidden' THEN 'hidden' WHEN _p.sold_out_at IS NOT NULL THEN 'sold_out' ELSE 'on_sale' END,
                            'by', _p.hidden_by, 'note', _p.hidden_note, 'limit', _p.sale_limit, 'sold', public.mp_licences_sold(_p.id))
$fn$;
REVOKE ALL ON FUNCTION public.mp_sale_state(public.mp_photos) FROM PUBLIC, anon, authenticated;

-- ── 2 · photos of before today follow the rule too ──────────────────────────────────────────────────────────────
UPDATE public.mp_photos SET hidden_by = 'team' WHERE status = 'hidden';
-- sold and removed (by the photographer or by us): hidden, so its buyers keep it
UPDATE public.mp_photos p
   SET status = 'hidden', hidden_by = CASE WHEN p.removed_by_admin THEN 'team' ELSE 'seller' END,
       hidden_note = CASE WHEN p.removed_by_admin THEN coalesce(nullif(left(btrim(p.review_note), 500), ''), 'Taken down by our team') END,
       removed_by_admin = false, removed_at = NULL, updated_at = now()
 WHERE p.status = 'removed' AND p.original_deleted_at IS NULL AND public.mp_licences_sold(p.id) > 0;

-- ── 3 · the lock ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.tg_mp_photos_sold_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (
       (NEW.status = 'removed' AND OLD.status IS DISTINCT FROM 'removed')
    OR (NEW.original_deleted_at IS NOT NULL AND OLD.original_deleted_at IS NULL)
    OR NEW.original_key IS DISTINCT FROM OLD.original_key) THEN
    RETURN NEW;
  END IF;
  IF public.mp_licences_sold(OLD.id) > 0 THEN
    RAISE EXCEPTION 'MP-LOCK-001: this photo was sold, so it cannot be deleted. Set it to Sold out or Hidden. Its buyers keep it'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_photos_sold_lock() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_photos_sold_lock BEFORE DELETE OR UPDATE OF status, original_deleted_at, original_key ON public.mp_photos
  FOR EACH ROW EXECUTE FUNCTION public.tg_mp_photos_sold_lock();

-- the last licence of the number the photographer chose
CREATE FUNCTION public.tg_mp_orders_sold_out()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  UPDATE public.mp_photos p SET sold_out_at = now(), updated_at = now()
   WHERE p.id = NEW.photo_id AND p.sold_out_at IS NULL AND p.sale_limit <= public.mp_licences_sold(p.id);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_orders_sold_out() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_orders_sold_out AFTER UPDATE OF status ON public.mp_orders
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid') EXECUTE FUNCTION public.tg_mp_orders_sold_out();

-- the photographer leaves: sold photos stay for their buyers, the others go (files first, by the usual sweep)
CREATE FUNCTION public.tg_mp_sellers_leave()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
BEGIN
  DELETE FROM public.mp_cart c USING public.mp_photos p WHERE p.id = c.photo_id AND p.seller_id = OLD.user_id;
  UPDATE public.mp_photos p SET seller_id = NULL, status = 'hidden', hidden_by = 'left', hidden_note = NULL, sold_out_at = NULL, choice = false, pin = false, updated_at = now()
   WHERE p.seller_id = OLD.user_id AND public.mp_licences_sold(p.id) > 0;
  DELETE FROM public.mp_photos p WHERE p.seller_id = OLD.user_id AND p.original_deleted_at IS NOT NULL;
  UPDATE public.mp_photos p SET seller_id = NULL, status = 'failed', fail_code = 'account_closed', updated_at = now() WHERE p.seller_id = OLD.user_id;
  RETURN OLD;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_mp_sellers_leave() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mp_sellers_leave BEFORE DELETE ON public.mp_sellers FOR EACH ROW EXECUTE FUNCTION public.tg_mp_sellers_leave();

-- ── 4 · the photographer's choice ───────────────────────────────────────────────────────────────────────────────
-- _state NULL = leave it. _set_limit true = write _limit too (NULL = no limit). Answers what mp_sale_state says, and the status.
CREATE FUNCTION public.mp_photo_sale(_id uuid, _state text, _limit integer DEFAULT NULL, _set_limit boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_seller(); _p public.mp_photos; _n public.mp_photos; _sold bigint;
BEGIN
  IF _state IS NOT NULL AND _state NOT IN ('on_sale', 'sold_out', 'hidden') THEN
    RAISE EXCEPTION 'MP-SALE-001: choose On sale, Sold out or Hidden' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _p FROM public.mp_photos WHERE id = _id AND seller_id = _uid AND status <> 'removed' FOR UPDATE;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'MP-PHOTO-040: photo not found' USING ERRCODE = 'no_data_found'; END IF;
  _sold := public.mp_licences_sold(_id);
  _n := _p;
  IF coalesce(_set_limit, false) THEN
    IF _limit NOT BETWEEN 1 AND 100000 THEN
      RAISE EXCEPTION 'MP-SALE-002: write a number from 1 to 100000, or leave it empty' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _n.sale_limit := _limit;
  END IF;
  IF _state IS NOT NULL THEN
    IF _p.status NOT IN ('live', 'hidden') THEN
      RAISE EXCEPTION 'MP-SALE-003: this photo is not on sale yet' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF _p.status = 'hidden' AND _p.hidden_by IS DISTINCT FROM 'seller' THEN
      IF _state <> 'hidden' THEN
        RAISE EXCEPTION 'MP-SALE-004: our team took this photo out of the shop. Only our team can put it back' USING ERRCODE = 'insufficient_privilege';
      END IF;
    ELSIF _state = 'hidden' THEN
      _n.status := 'hidden'; _n.hidden_by := 'seller'; _n.sold_out_at := NULL;
    ELSE
      _n.status := CASE WHEN _p.status = 'hidden' AND _p.recheck THEN 'review' ELSE 'live' END;
      _n.hidden_by := NULL; _n.recheck := false;
      _n.sold_out_at := CASE WHEN _state = 'sold_out' THEN coalesce(_p.sold_out_at, now()) END;
    END IF;
  END IF;
  IF _n.status <> 'hidden' AND _n.sold_out_at IS NULL AND _n.sale_limit <= _sold THEN
    IF _state = 'on_sale' THEN
      RAISE EXCEPTION 'MP-SALE-005: % are sold already. Write a larger number, or choose Sold out', _sold USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _n.sold_out_at := now();
  END IF;
  UPDATE public.mp_photos SET status = _n.status, hidden_by = _n.hidden_by, sold_out_at = _n.sold_out_at, sale_limit = _n.sale_limit,
         recheck = _n.recheck, updated_at = now() WHERE id = _id RETURNING * INTO _n;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_sale', _uid, jsonb_build_object('photo', _id, 'title', _p.title, 'old', public.mp_sale_state(_p), 'new', public.mp_sale_state(_n)));
  RETURN public.mp_sale_state(_n) || jsonb_build_object('status', _n.status);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_photo_sale(uuid, text, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_photo_sale(uuid, text, integer, boolean) TO authenticated;

-- the account delete box: how many photos go, how many stay for their buyers
CREATE FUNCTION public.mp_my_leave_counts()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT jsonb_build_object('sold', count(*) FILTER (WHERE x.sold), 'unsold', count(*) FILTER (WHERE NOT x.sold))
    FROM (SELECT public.mp_licences_sold(p.id) > 0 AS sold FROM public.mp_photos p
           WHERE p.seller_id = (SELECT auth.uid()) AND p.status NOT IN ('removed', 'failed')) x
$fn$;
REVOKE ALL ON FUNCTION public.mp_my_leave_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_leave_counts() TO authenticated;

-- ── 5 · the functions that already exist ────────────────────────────────────────────────────────────────────────
CREATE TABLE public.mp_patch_8380 (f text PRIMARY KEY, before text NOT NULL, after text NOT NULL);
COMMENT ON TABLE public.mp_patch_8380 IS 'Photo Marketplace (20261230_8380): the functions changed in place, before and after. Read only by the rollback.';
ALTER TABLE public.mp_patch_8380 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_patch_8380 FROM PUBLIC, anon, authenticated;

DO $patch$
DECLARE _f text; _drop boolean; _r record; _d text; _was text; _n integer;
BEGIN
  FOR _f, _drop IN SELECT * FROM (VALUES
    ('public.mp_order_place(uuid, text, text, text, text)', false), ('public.mp_cart_put(uuid, text)', false),
    ('public.mp_coupon_quote(uuid, text, text, text)', false), ('public.mp_basket_lines(uuid, jsonb, text, text)', false),
    ('public.mp_cart_list()', false), ('public.mp_cart_mail_compose(uuid)', false), ('public.mp_order_precheck(uuid)', false),
    ('public.mp_checkout_paid(uuid, text, text, bigint, bigint, bigint, jsonb)', false),
    ('public.mp_photo_update(uuid, text, text, text[], integer, integer, boolean, boolean, integer, integer)', false),
    ('public.admin_mp_photo_edit(uuid, jsonb)', false), ('public.admin_mp_photos_bulk(uuid[], jsonb)', false), ('public.mp_download_claim(uuid, text, text)', false),
    ('public.mp_release_run(jsonb)', false), ('public.mp_preview_sweep_list(integer)', false), ('public.mp_preview_sweep_done(uuid[])', false),
    ('public.mp_sweep_list(integer)', false), ('public.mp_sweep_done(uuid[])', false), ('public.mp_licence_paper(text)', false),
    ('public.mp_my_team_news()', false), ('public.mp_buyer_mail(uuid, text)', false), ('public.mp_checkout_mail(uuid, text)', false),
    ('public.mp_shop_cards(uuid[], bigint)', false), ('public.mp_shop_find(text, integer)', false),
    ('public.mp_my_photos()', true), ('public.mp_my_purchases()', true),
    ('public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date)', true)
  ) AS v(f, d) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    _was := _d; _n := 0;
    FOR _r IN SELECT * FROM (VALUES
      -- a sold out photo cannot be bought, put into a cart or get a coupon
      ('public.mp_order_place(', $a$WHERE ph.id = _photo AND ph.status = 'live'$a$, $b$WHERE ph.id = _photo AND ph.status = 'live' AND ph.sold_out_at IS NULL$b$),
      ('public.mp_cart_put(', $a$WHERE ph.id = _photo AND ph.status = 'live'$a$, $b$WHERE ph.id = _photo AND ph.status = 'live' AND ph.sold_out_at IS NULL$b$),
      ('public.mp_coupon_quote(', $a$WHERE ph.id = _photo AND ph.status = 'live'$a$, $b$WHERE ph.id = _photo AND ph.status = 'live' AND ph.sold_out_at IS NULL$b$),
      ('public.mp_basket_lines(', $a$p.status = 'live' AND s.user_id IS NOT NULL$a$, $b$p.status = 'live' AND p.sold_out_at IS NULL AND s.user_id IS NOT NULL$b$),
      ('public.mp_cart_list(', $a$pr.is_banned THEN 'gone'$a$, $b$pr.is_banned THEN 'gone' WHEN p.sold_out_at IS NOT NULL THEN 'sold_out'   -- 8380$b$),
      ('public.mp_cart_mail_compose(', $a$ph.seller_id = cs.seller_id AND ph.status = 'live'$a$, $b$ph.seller_id = cs.seller_id AND ph.status = 'live' AND ph.sold_out_at IS NULL$b$),
      ('public.mp_cart_mail_compose(', $a$ph.id = k.photo_id AND ph.status = 'live'$a$, $b$ph.id = k.photo_id AND ph.status = 'live' AND ph.sold_out_at IS NULL$b$),
      -- the moment of payment: the photo is locked, so two buyers cannot both get the last licence
      ('public.mp_order_precheck(', $a$FROM public.mp_photos ph WHERE ph.id = _o.photo_id;$a$, $b$FROM public.mp_photos ph WHERE ph.id = _o.photo_id FOR UPDATE;   -- 8380$b$),
      ('public.mp_order_precheck(', $a$_p.status <> 'live' THEN$a$,
       $b$_p.status <> 'live' OR _p.sold_out_at IS NOT NULL
     OR (_p.sale_limit IS NOT NULL AND public.mp_licences_sold(_p.id) >= _p.sale_limit) THEN$b$),
      -- all photos of a cart in one order, so two carts never wait for each other
      ('public.mp_checkout_paid(', $a$  FOR _r IN SELECT o.* FROM public.mp_orders o WHERE o.checkout_id = _checkout ORDER BY o.id FOR UPDATE LOOP$a$,
       $b$  PERFORM 1 FROM public.mp_photos ph WHERE ph.id IN (SELECT o.photo_id FROM public.mp_orders o WHERE o.checkout_id = _checkout) ORDER BY ph.id FOR UPDATE;   -- 8380
  FOR _r IN SELECT o.* FROM public.mp_orders o WHERE o.checkout_id = _checkout ORDER BY o.id FOR UPDATE LOOP$b$),
      -- a hidden photo can be edited; changed words are checked before it is on sale again
      ('public.mp_photo_update(', $a$NOT IN ('review', 'rejected', 'live')$a$, $b$NOT IN ('review', 'rejected', 'live', 'hidden')$b$),
      ('public.mp_photo_update(', $a$IF _p.status = 'live' AND (btrim(_title)$a$, $b$IF _p.status IN ('live', 'hidden') AND (btrim(_title)$b$),
      ('public.mp_photo_update(', $a$WHEN _p.status = 'rejected' OR _back THEN 'review'$a$, $b$WHEN _p.status = 'rejected' OR (_back AND _p.status = 'live') THEN 'review'$b$),
      ('public.mp_photo_update(', $a$         status = _new,$a$, $b$         status = _new, recheck = recheck OR (_back AND _p.status = 'hidden'),   -- 8380$b$),
      -- the admin's three choices, with a reason
      ('public.admin_mp_photo_edit(', $a$'choice', 'pin', 'hidden')$a$, $b$'choice', 'pin', 'hidden', 'state', 'reason')$b$),
      ('public.admin_mp_photo_edit(', $a$  IF char_length(coalesce(_n.title, '')) NOT BETWEEN$a$,
       $b$  IF _patch ? 'state' THEN                                             -- 8380
    IF _p.status NOT IN ('live', 'hidden') OR coalesce(_patch ->> 'state', '') NOT IN ('on_sale', 'sold_out', 'hidden') THEN
      RAISE EXCEPTION 'MP-EDIT-010: choose On sale, Sold out or Hidden' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    _n.status := CASE WHEN _patch ->> 'state' = 'hidden' THEN 'hidden' ELSE 'live' END;
    _n.sold_out_at := CASE WHEN _patch ->> 'state' = 'sold_out' THEN coalesce(_p.sold_out_at, now()) END;
  END IF;
  IF _patch ? 'reason' THEN
    _n.hidden_note := nullif(btrim(coalesce(_patch ->> 'reason', '')), '');
    IF _n.status <> 'hidden' OR char_length(_n.hidden_note) > 500 THEN
      RAISE EXCEPTION 'MP-EDIT-011: a reason belongs to a hidden photo (500 letters at most)' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;
  IF _n.status = 'live' AND _p.status = 'hidden' AND _p.hidden_by = 'left' THEN
    RAISE EXCEPTION 'MP-EDIT-012: the photographer closed the account. The photo is kept for its buyers only' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _n.status = 'live' THEN
    IF _p.status = 'hidden' OR _patch ? 'state' THEN
      IF _n.sold_out_at IS NULL AND _p.sale_limit <= public.mp_licences_sold(_id) THEN
        RAISE EXCEPTION 'MP-EDIT-013: the photographer stops the sale at % and they are sold. Choose Sold out', _p.sale_limit USING ERRCODE = 'invalid_parameter_value';
      END IF;
    END IF;
    _n.hidden_by := NULL; _n.hidden_note := NULL; _n.recheck := false;
  ELSIF _n.status = 'hidden' AND _p.hidden_by IS DISTINCT FROM 'left' AND (_p.status <> 'hidden' OR _patch ?| ARRAY['state', 'reason', 'hidden']) THEN
    _n.hidden_by := 'team'; _n.sold_out_at := NULL;
  END IF;
  IF char_length(coalesce(_n.title, '')) NOT BETWEEN$b$),
      ('public.admin_mp_photo_edit(', $a$status = _n.status, updated_at = now() WHERE id = _id;$a$,
       $b$status = _n.status, sold_out_at = _n.sold_out_at, hidden_by = _n.hidden_by, hidden_note = _n.hidden_note, recheck = _n.recheck,
         reviewed_at = CASE WHEN _n.status = 'live' THEN coalesce(reviewed_at, now()) ELSE reviewed_at END, updated_at = now() WHERE id = _id;$b$),
      ('public.admin_mp_photo_edit(', $a$CASE k WHEN 'hidden' THEN to_jsonb(_p.status = 'hidden')$a$,
       $b$CASE k WHEN 'hidden' THEN to_jsonb(_p.status = 'hidden') WHEN 'state' THEN public.mp_sale_state(_p) -> 'state' WHEN 'reason' THEN to_jsonb(_p.hidden_note)$b$),
      -- Undo of a bulk Hide gives back Sold out too
      ('public.admin_mp_photos_bulk(', $a$'status', p.status)$a$, $b$'status', p.status, 'state', public.mp_sale_state(p) -> 'state', 'reason', p.hidden_note)$b$),
      -- the buyer keeps the download: also after a take-down, and when the photographer is gone (the key names the photographer)
      ('public.mp_download_claim(', $a$  IF _ph.status = 'removed' AND _ph.removed_by_admin THEN           -- an admin takedown (8080); a seller's own withdrawal is not
    RAISE EXCEPTION 'MP-DL-010: this photo was taken down — contact support' USING ERRCODE = 'insufficient_privilege';
  END IF;
$a$, ''),
      ('public.mp_download_claim(', $a$RETURN QUERY SELECT _ph.seller_id, _ph.id,$a$, $b$RETURN QUERY SELECT split_part(_ph.original_key, '/', 3)::uuid, _ph.id,$b$),
      -- hidden by our team with a reason: the money waits, as it did after "Remove"
      ('public.mp_release_run(', $a$ph.status = 'removed' AND ph.removed_by_admin)$a$,
       $b$((ph.status = 'removed' AND ph.removed_by_admin)
                               OR (ph.status = 'hidden' AND ph.hidden_by = 'team' AND ph.hidden_note IS NOT NULL)))$b$),
      -- no sweep touches a sold photo; a photographer who left: the row goes after the files
      ('public.mp_preview_sweep_list(', $a$WHERE p.preview_key IS NOT NULL$a$, $b$WHERE p.preview_key IS NOT NULL AND public.mp_licences_sold(p.id) = 0$b$),
      ('public.mp_preview_sweep_done(', $a$AND preview_key IS NOT NULL$a$, $b$AND preview_key IS NOT NULL AND public.mp_licences_sold(id) = 0$b$),
      ('public.mp_sweep_list(', $a$WHERE p.original_deleted_at IS NULL$a$, $b$WHERE p.original_deleted_at IS NULL AND public.mp_licences_sold(p.id) = 0$b$),
      ('public.mp_sweep_done(', $a$AND original_deleted_at IS NULL$a$, $b$AND original_deleted_at IS NULL AND public.mp_licences_sold(id) = 0$b$),
      ('public.mp_sweep_done(', $a$  GET DIAGNOSTICS _n = ROW_COUNT;$a$, $b$  GET DIAGNOSTICS _n = ROW_COUNT;
  DELETE FROM public.mp_photos p WHERE p.id = ANY (coalesce(_ids, '{}')) AND p.seller_id IS NULL AND p.status = 'failed' AND p.original_deleted_at IS NOT NULL;   -- 8380$b$),
      ('public.mp_licence_paper(', $a$coalesce(ph.status = 'live', false)$a$, $b$coalesce(ph.status = 'live' AND ph.sold_out_at IS NULL, false)$b$),
      ('public.mp_my_team_news(', $a$d.detail ->> 'note', NULL, NULL, NULL$a$, $b$coalesce(d.detail ->> 'note', d.detail #>> '{new,reason}'), NULL, NULL, NULL$b$),
      ('public.mp_my_team_news(', $a$d.detail #>> '{new,hidden}' = 'true'$a$, $b$(d.detail #>> '{new,hidden}' = 'true' OR d.detail #>> '{new,state}' = 'hidden')$b$),
      -- the e-mail of one photo: its own link
      ('public.mp_buyer_mail(', $a$  _url constant text := 'https://www.50mmretina.com/marketplace/purchases';$a$, $b$  _url constant text := 'https://www.50mmretina.com/marketplace/purchases?order=' || _order;   -- 8380$b$),
      ('public.mp_buyer_mail(', $a$text-decoration:none;">Open my purchases</a>$a$, $b$text-decoration:none;">Open my photo</a>$b$),
      ('public.mp_buyer_mail(', $a$'>Open my purchases</a>', '>Download the photo</a>'$a$, $b$'>Open my photo</a>', '>Download the photo</a>'$b$),
      ('public.mp_buyer_mail(', $a$The licence and its rules are kept there.$a$, $b$Keep this e-mail. The link stays yours, also if the photo leaves the shop.$b$),
      ('public.mp_buyer_mail(', $a$Open my purchases: '$a$, $b$Open my photo: '$b$),
      -- the e-mail of a cart: a link under every photo
      ('public.mp_checkout_mail(', $a$' licence, number ' || o.licence_no || '</p>'$a$,
       $b$' licence, number ' || o.licence_no || '<br/><a href="https://www.50mmretina.com/marketplace/purchases?order=' || o.id || '" style="color:#b3300c;">Open this photo</a></p>'$b$),
      ('public.mp_checkout_mail(', $a$': licence number ' || o.licence_no$a$, $b$': licence number ' || o.licence_no || ', https://www.50mmretina.com/marketplace/purchases?order=' || o.id$b$),
      ('public.mp_checkout_mail(', $a$The licences and their rules are kept there.$a$, $b$Keep this e-mail. The links stay yours, also if a photo leaves the shop.$b$),
      -- the shop's cards and the search box say it; never how many were sold
      ('public.mp_shop_cards(', $a$public.mp_card_of(p.card_view, p.card_auto)$a$,
       $b$CASE WHEN p.sold_out_at IS NULL THEN public.mp_card_of(p.card_view, p.card_auto)
              ELSE coalesce(public.mp_card_of(p.card_view, p.card_auto), '{}'::jsonb) || '{"sold_out": true}'::jsonb END$b$),
      ('public.mp_shop_find(', $a$p.price_std_usd, p.price_ext_usd,$a$, $b$p.price_std_usd, p.price_ext_usd, p.sold_out_at IS NOT NULL AS sold_out,$b$),
      -- the lists
      ('public.mp_my_photos(', $a$price_ask jsonb, card jsonb)$a$, $b$price_ask jsonb, card jsonb, sale jsonb)$b$),
      ('public.mp_my_photos(', $a$public.mp_card_of(p.card_view, p.card_auto)$a$, $b$public.mp_card_of(p.card_view, p.card_auto), public.mp_sale_state(p)$b$),
      ('public.mp_my_purchases(', $a$licence_words jsonb, asks jsonb)$a$, $b$licence_words jsonb, asks jsonb, shop text)$b$),
      ('public.mp_my_purchases(', $a$a.done_at IS NULL)$a$, $b$a.done_at IS NULL),
           CASE WHEN ph.id IS NULL OR ph.original_deleted_at IS NOT NULL THEN 'lost' WHEN ph.seller_id IS NULL THEN 'left'      -- 8380
                WHEN ph.status <> 'live' THEN 'gone' WHEN ph.sold_out_at IS NOT NULL THEN 'sold_out' ELSE 'on_sale' END$b$),
      ('public.admin_mp_photos(', $a$price_asked boolean)$a$, $b$price_asked boolean, sale jsonb)$b$),
      ('public.admin_mp_photos(', $a$WHERE a.photo_id = p.id AND a.status = 'open')$a$, $b$WHERE a.photo_id = p.id AND a.status = 'open'), public.mp_sale_state(p)$b$)
    ) AS w(f, a, b) WHERE starts_with(_f, w.f) LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8380-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 70);
      END IF;
      _d := replace(_d, _r.a, _r.b);
      _n := _n + 1;
    END LOOP;
    IF _n = 0 THEN RAISE EXCEPTION 'MP-8380-PATCH: nothing to change in %', _f; END IF;
    IF _drop THEN EXECUTE 'DROP FUNCTION ' || _f; END IF;
    EXECUTE _d;
    INSERT INTO public.mp_patch_8380 (f, before, after) VALUES (_f, _was, pg_get_functiondef(_f::regprocedure));
  END LOOP;
END
$patch$;

-- made new (their answer has one more column): the privileges as they were
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;
REVOKE ALL ON FUNCTION public.mp_my_purchases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_purchases() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[], date, date) TO authenticated;

-- ── 6 · the new line of the seller agreement (before the last point); photographers accept again ────────────────
DO $agree$
DECLARE
  _cur public.mp_agreements; _month text; _n integer; _new text; _c integer;
  _line constant text := 'A photo that was sold cannot be deleted. You can stop its sale or hide it. Its buyers keep it, also if you close your account.';
BEGIN
  PERFORM 1 FROM public.mp_settings WHERE id FOR UPDATE;
  SELECT a.* INTO STRICT _cur FROM public.mp_agreements a JOIN public.mp_settings s ON s.agreement_version = a.version WHERE s.id;
  IF _line = ANY (_cur.points) THEN RETURN; END IF;
  _c := cardinality(_cur.points);
  IF _c >= 40 THEN RAISE EXCEPTION 'MP-8380-AGREE: the agreement has 40 points already'; END IF;
  _month := to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM');
  SELECT coalesce(max(substring(a.version FROM '-v([0-9]{1,6})$')::integer), 0) + 1 INTO _n FROM public.mp_agreements a WHERE a.version ~ ('^' || _month || '-v[0-9]{1,6}$');
  _new := _month || '-v' || _n;
  INSERT INTO public.mp_agreements (version, points, is_draft) VALUES (_new, _cur.points[1:_c - 1] || _line || _cur.points[_c:_c], _cur.is_draft);
  UPDATE public.mp_settings SET agreement_version = _new, updated_at = now() WHERE id;
  INSERT INTO public.mp_audit (actor, action, detail)
  VALUES (NULL, 'agreement_save', jsonb_build_object('version', _new, 'before', _cur.version, 'points', _c + 1, 'by', '20261230_8380'));
END
$agree$;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.mp_photo_sale(uuid,text,integer,boolean)', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_my_photos()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_my_purchases()', 'EXECUTE') OR has_function_privilege('anon', 'public.mp_my_leave_counts()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_photos(text,text,text,text,uuid,boolean,integer,integer,uuid[],date,date)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_licences_sold(uuid)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_sale_state(public.mp_photos)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.mp_patch_8380', 'SELECT')
     OR NOT has_function_privilege('authenticated', 'public.mp_my_photos()', 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.mp_my_purchases()', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8380-POST-001: somebody can call what they should not, or cannot call what they need';
  END IF;
  IF EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.status = 'hidden' AND p.hidden_by IS NULL)
     OR EXISTS (SELECT 1 FROM public.mp_photos p WHERE p.status = 'removed' AND p.original_deleted_at IS NULL AND public.mp_licences_sold(p.id) > 0) THEN
    RAISE EXCEPTION 'MP-8380-POST-002: a photo of before today does not follow the rule';
  END IF;
END
$post$;

COMMIT;
