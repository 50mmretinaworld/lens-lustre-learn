-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8280 · PHOTO MARKETPLACE — Admin Dashboard (Owner, 29 Dec 2026, checklist 21 25 58 76).
-- Lanes: staging, production.   Needs 8130, 8170, 8220, 8270, 8330.
--
--   1  admin_work_counts: the numbers in the menu, on the bell and on the Dashboard are one count. Reports about shop
--      photos stand under Marketplace now (before: under Moderation), and what buyers ask about a purchase is counted too.
--   2  admin_mp_find: the one search box also finds an order by the number on the screen (27a0-4e91), the payment id and the
--      buyer's e-mail; each line says what it is (photos on sale, price and buyer, how often a coupon was used).
--   3  admin_mp_dashboard: the tiles (orders today, money held for photographers and its next day, money back asked,
--      failed uploads, late reports).
--
-- Three functions are changed in place; nothing else. Admins only, checked inside, as before.
--
-- Rollback: supabase/rollback/20261229_8280_marketplace_dashboard_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8280_marketplace_dashboard.sql
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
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
  IF to_regclass('public.mp_order_asks') IS NULL OR to_regprocedure('public.admin_work_counts()') IS NULL
     OR to_regprocedure('public.admin_mp_find(text,integer)') IS NULL OR to_regprocedure('public.admin_mp_dashboard()') IS NULL THEN
    RAISE EXCEPTION 'MP-8280-PRE-001: 8130, 8170, 8220 or 8330 is not applied';
  END IF;
  IF pg_get_functiondef('public.admin_mp_dashboard()'::regprocedure) LIKE '%''tiles''%' THEN
    RAISE EXCEPTION 'MP-8280-PRE-002: 8280 is applied already';
  END IF;
END
$pre$;

DO $patch$
DECLARE _f text; _r record; _d text;
BEGIN
  FOREACH _f IN ARRAY ARRAY['public.admin_work_counts()', 'public.admin_mp_find(text, integer)', 'public.admin_mp_dashboard()'] LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      ('public.admin_work_counts()', $a0$FROM public.admin_report_cases WHERE status = 'open'$a0$, $b0$FROM public.admin_report_cases WHERE status = 'open' AND kind <> 'shop'$b0$),
      ('public.admin_work_counts()', $a1$FROM public.mp_theft_flags WHERE status = 'open'$a1$, $b1$FROM public.mp_theft_flags WHERE status = 'open'
    UNION ALL SELECT 7.1, 'shop_reports', 'marketplace', count(*), min(created_at), false FROM public.mp_reports WHERE status IN ('new', 'in_review')   -- 8280
    UNION ALL SELECT 7.2, 'shop_asks', 'marketplace', count(*), min(created_at), false FROM public.mp_order_asks WHERE done_at IS NULL$b1$),
      ('public.admin_mp_find(text, integer)', $a2$pr.avatar_url AS avatar, s.status
$a2$, $b2$pr.avatar_url AS avatar, s.status,
               (SELECT count(*) FROM public.mp_photos x WHERE x.seller_id = s.user_id AND x.status = 'live') AS live   -- 8280
$b2$),
      ('public.admin_mp_find(text, integer)', $a3$CASE WHEN left(_w, 1) = '#' OR char_length(_w) < 4 THEN '[]'::jsonb$a3$, $b3$CASE WHEN char_length(ltrim(_w, '#')) < 2 THEN '[]'::jsonb$b3$),
      ('public.admin_mp_find(text, integer)', $a4$SELECT o.id, o.title, o.status, o.licence_no, o.created_at, b.full_name AS buyer_name
$a4$, $b4$SELECT o.id, o.title, o.status, o.licence_no, o.created_at, b.full_name AS buyer_name, o.buyer_id, o.currency,
               CASE WHEN o.status IN ('paid', 'released', 'refunded') THEN o.paid_minor ELSE o.due_minor END AS minor, o.gateway_payment_id AS pay
$b4$),
      ('public.admin_mp_find(text, integer)', $a5$WHERE starts_with(o.id::text, _w) OR position(_w IN lower(concat_ws(' ', o.licence_no, o.gateway_order_id, o.gateway_payment_id, b.full_name))) > 0
         ORDER BY o.created_at DESC LIMIT 5) x) END$a5$, $b5$WHERE (ltrim(_w, '#') ~ '^[0-9a-f-]{2,36}$' AND (left(_w, 1) = '#' OR _w ~ '[0-9]')
                AND starts_with(replace(o.id::text, '-', ''), replace(ltrim(_w, '#'), '-', '')))
            OR (left(_w, 1) <> '#' AND char_length(_w) >= 3
                AND (position(_w IN lower(concat_ws(' ', o.licence_no, o.gateway_order_id, o.gateway_payment_id, b.full_name))) > 0
                     OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = o.buyer_id AND position(_w IN lower(coalesce(u.email, ''))) > 0)))
         ORDER BY o.created_at DESC LIMIT 5) x) END$b5$),
      ('public.admin_mp_find(text, integer)', $a6$(c.ended_at IS NULL AND c.ends_at > now()) AS open
$a6$, $b6$(c.ended_at IS NULL AND c.ends_at > now()) AS open,
               (SELECT count(*) FROM public.mp_orders o WHERE o.coupon_id = c.id AND o.status IN ('paid', 'released')) AS used   -- 8280
$b6$),
      ('public.admin_mp_dashboard()', $a7$  RETURN jsonb_build_object(
    'photos',$a7$, $b7$  RETURN jsonb_build_object(
    -- 8280: the five tiles. "Late" = nobody looked at the report within 24 hours, or it is not decided within 15 days (IT Rules 2021).
    'tiles', (SELECT jsonb_build_object(
        'today', count(*) FILTER (WHERE (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date = _today),
        'today_inr', coalesce(sum(o.paid_minor) FILTER (WHERE o.currency = 'inr' AND (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date = _today), 0),
        'today_usd', coalesce(sum(o.paid_minor) FILTER (WHERE o.currency = 'usd' AND (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date = _today), 0),
        'held_inr', coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'inr' AND o.status = 'paid'), 0),
        'held_usd', coalesce(sum(o.photographer_minor) FILTER (WHERE o.currency = 'usd' AND o.status = 'paid'), 0),
        'next', min(o.hold_until) FILTER (WHERE o.status = 'paid'),
        'refunds', (SELECT count(*) FROM public.mp_order_asks a WHERE a.kind = 'refund' AND a.done_at IS NULL),
        'failed', (SELECT count(*) FROM public.mp_photos p WHERE p.status = 'failed'),
        'late', (SELECT count(*) FROM public.mp_reports r WHERE (r.status = 'new' AND r.created_at < now() - interval '24 hours')
                                                             OR (r.status = 'in_review' AND r.created_at < now() - interval '15 days')))
      FROM public.mp_orders o WHERE o.status IN ('paid', 'released')),
    'photos',$b7$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8280-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 60);
      END IF;
      _d := replace(_d, _r.a, _r.b);
    END LOOP;
    EXECUTE _d;
  END LOOP;
END
$patch$;

-- the same callers as before
REVOKE ALL ON FUNCTION public.admin_work_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_work_counts() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_find(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_find(text, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_dashboard() TO authenticated;

COMMIT;
