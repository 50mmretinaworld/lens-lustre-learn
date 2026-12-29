-- ROLLBACK of 20261229_8220: photo numbers, Admin photo pages, coupon list, figure words, button colours.
-- Lost: the benefit lines and "show to buyers" of coupons, and the words set with the pencil. Orders and coupons stay.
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

-- the drafts and the live page may hold look.buttons, which the old check does not look at: nothing to change there
DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$  _pats text[];$a$, $b$  _pats text[];
  _no text := public.mp_photo_no(_q);                                -- 8220$b$),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$  _pats := public.mp_search_patterns(_q);$a$, $b$  _pats := CASE WHEN _no IS NULL THEN public.mp_search_patterns(_q) ELSE '{}' END;$b$),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
     $a$       AND concat_ws(' ', p.title,$a$, $b$       AND (_no IS NULL OR position(_no IN left(p.id::text, 8)) > 0)
       AND concat_ws(' ', p.title,$b$),
    ('public.mp_shop_page()', $a$'version', _v, 'page', (_d #- $a$, $b$'version', _v, 'figureWords', (SELECT g.figure_words FROM public.mp_page g WHERE g.id), 'page', (_d #- $b$),
    ('public.mp_page_check(jsonb)', $a$    RAISE EXCEPTION 'MP-PAGE-006: the button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;$a$, $b$    RAISE EXCEPTION 'MP-PAGE-006: the button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_typeof(coalesce(_d #> '{look,buttons}', '{}')) <> 'object' OR EXISTS (   -- 8220; '' = the button colour above
       SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(_d #> '{look,buttons}') = 'object' THEN _d #> '{look,buttons}' ELSE '{}' END) b
        WHERE b.key NOT IN ('buy', 'cart', 'apply', 'coupon') OR jsonb_typeof(b.value) <> 'string' OR (b.value #>> '{}') !~ '^(|#[0-9a-fA-F]{6})$') THEN
    RAISE EXCEPTION 'MP-PAGE-006: a button colour is not a colour' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$),
    ('public.mp_order_place(uuid, text, text, text, text)',
     $a$  -- in the apps the store sells fixed price steps$a$,
     $b$  IF _c.id IS NOT NULL AND _channel = 'web' AND _currency = 'inr' AND _due < 100 THEN   -- 8220: Razorpay takes no less than ₹1
    RAISE EXCEPTION 'MP-ORDER-010: add one more photo to use this coupon' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- in the apps the store sells fixed price steps$b$)
  ) AS v(f, b, a)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8220-BACK: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

DROP FUNCTION public.mp_shop_find(text, integer);
DROP FUNCTION public.admin_mp_find(text, integer);
DROP FUNCTION public.admin_mp_photo_counts(text, text, uuid, boolean);
DROP FUNCTION public.admin_mp_photos(text, text, text, text, uuid, boolean, integer, integer, uuid[]);
DROP FUNCTION public.mp_admin_photo_hit(public.mp_photos, text, text, text, text, text, uuid, boolean);
DROP FUNCTION public.mp_photo_fit(uuid, text, text, text, text);
DROP FUNCTION public.mp_photo_no(text);
DROP FUNCTION public.mp_shop_coupons(uuid, text);
DROP FUNCTION public.admin_mp_coupon_set(uuid, jsonb);
DROP FUNCTION public.admin_mp_figure_words(jsonb);
DROP FUNCTION public.admin_mp_coupons();

CREATE FUNCTION public.admin_mp_photos(_status text DEFAULT 'review')
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, status text, title text, description text,
               tags text[], price_std integer, price_ext integer, model_release boolean, property_release boolean,
               preview_key text, preview_w integer, preview_h integer, width integer, height integer,
               original_bytes bigint, dup_of uuid, fail_code text, review_note text, created_at timestamptz,
               ready_at timestamptz, reviewed_at timestamptz, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, pin boolean, loves bigint, sold bigint, orders_paid bigint, orders_refunded bigint,
               past_sales bigint, price_asked boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN QUERY
    SELECT p.id, p.seller_id, pr.full_name, pr.custom_url, p.status, p.title, p.description, p.tags, p.price_std,
           p.price_ext, p.model_release, p.property_release, p.preview_key, p.preview_w, p.preview_h, p.width,
           p.height, p.original_bytes, p.dup_of, p.fail_code, p.review_note, p.created_at, p.ready_at, p.reviewed_at,
           p.price_std_usd, p.price_ext_usd, p.category, p.choice, p.pin,
           (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id), public.mp_sold_count(p.id),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status IN ('paid', 'released', 'refunded')),
           (SELECT count(*) FROM public.mp_orders o WHERE o.photo_id = p.id AND o.status = 'refunded'),
           (SELECT count(*) FROM public.mp_past_sales x WHERE x.photo_id = p.id AND x.removed_at IS NULL),
           EXISTS (SELECT 1 FROM public.mp_price_asks a WHERE a.photo_id = p.id AND a.status = 'open')
      FROM public.mp_photos p
      LEFT JOIN public.profiles pr ON pr.id = p.seller_id
     WHERE _status IS NULL OR p.status = _status
     ORDER BY coalesce(p.ready_at, p.created_at) DESC
     LIMIT 500;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_photos(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_photos(text) TO authenticated;

CREATE FUNCTION public.admin_mp_coupons()
RETURNS TABLE (id uuid, code text, pct integer, starts_at timestamptz, ends_at timestamptz, max_uses integer, note text,
               ended_at timestamptz, created_at timestamptz, accepted bigint, declined bigint, uses bigint)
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
  RETURN QUERY
    SELECT c.id, c.code, c.pct, c.starts_at, c.ends_at, c.max_uses, c.note, c.ended_at, c.created_at,
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND cs.accepted),
           (SELECT count(*) FROM public.mp_coupon_sellers cs WHERE cs.coupon_id = c.id AND NOT cs.accepted),
           (SELECT count(*) FROM public.mp_orders o WHERE o.coupon_id = c.id AND o.status IN ('paid', 'released'))
      FROM public.mp_coupons c
     ORDER BY c.created_at DESC
     LIMIT 200;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_coupons() TO authenticated;

ALTER TABLE public.mp_coupons DROP COLUMN offer, DROP COLUMN listed;
ALTER TABLE public.mp_page DROP COLUMN figure_words;

COMMIT;
