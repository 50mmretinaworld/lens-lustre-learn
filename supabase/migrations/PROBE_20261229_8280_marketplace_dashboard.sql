-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- PROBE · 20261229_8280 marketplace: one count for menu, bell and Dashboard; the search box; the tiles.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply. Everything it needs is made inside and rolled back.
-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _a uuid; _b uuid; _s uuid; _o uuid := '27a04e91-0000-4000-8000-000000008280'; _j jsonb; _k jsonb; _n bigint; _t text;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  FOREACH _t IN ARRAY ARRAY['admin_work_counts()', 'admin_mp_find(text,integer)', 'admin_mp_dashboard()'] LOOP
    IF has_function_privilege('anon', 'public.' || _t, 'EXECUTE') OR NOT has_function_privilege('authenticated', 'public.' || _t, 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: who may call %', _t; END IF;
  END LOOP;
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  SELECT p.id INTO _b FROM public.profiles p WHERE p.id <> _a AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id NOT IN (_a, _b) AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  IF _a IS NULL OR _b IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  _j := public.admin_mp_dashboard() -> 'tiles';
  IF _j IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: 8280 is not applied'; END IF;
  _k := public.admin_work_counts();

  -- one paid order today, and the buyer asks for the money back
  INSERT INTO public.mp_orders (id, buyer_id, seller_id, title, licence, currency, shown_minor, commission_pct, status, gateway_order_id, gateway_payment_id,
                                paid_minor, fee_minor, commission_minor, photographer_minor, licence_no, paid_at, hold_until)
  VALUES (_o, _b, _s, 'Zqprobe harbour', 'standard', 'inr', 49900, 10, 'paid', 'order_probe8280a', 'pay_probe8280a', 49900, 1178, 4990, 43732,
          '50MM-2026-998280', now(), now() + interval '7 days');
  INSERT INTO public.mp_order_asks (order_id, kind, words) VALUES (_o, 'refund', 'Zqprobe wrong photo');
END
$p$;

DO $q$
DECLARE _a uuid; _b uuid; _t jsonb; _j jsonb; _n bigint; _q text;
BEGIN
  SELECT r.user_id INTO _a FROM public.user_roles r WHERE r.role::text = 'admin' LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _a, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _a::text, true);
  _t := public.admin_mp_dashboard() -> 'tiles';
  SELECT count(*) INTO _n FROM public.mp_orders o WHERE o.status IN ('paid', 'released') AND (o.paid_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date;
  IF (_t ->> 'today')::bigint <> _n OR _n < 1 OR (_t ->> 'today_inr')::bigint < 49900 THEN RAISE EXCEPTION 'PROBE FAIL: orders today %', _t; END IF;
  IF (_t ->> 'held_inr')::bigint < 43732 OR (_t ->> 'next') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: held %', _t; END IF;
  IF (_t ->> 'refunds')::bigint < 1 OR (_t ->> 'failed') IS NULL OR (_t ->> 'late') IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: tiles %', _t; END IF;

  _j := public.admin_work_counts();
  SELECT count(*) INTO _n FROM public.mp_order_asks WHERE done_at IS NULL;
  IF NOT _j @> jsonb_build_array(jsonb_build_object('key', 'shop_asks', 'tab', 'marketplace', 'n', _n)) THEN RAISE EXCEPTION 'PROBE FAIL: requests of buyers are not counted'; END IF;
  SELECT count(*) INTO _n FROM public.mp_reports WHERE status IN ('new', 'in_review');
  IF coalesce((SELECT (x ->> 'n')::bigint FROM jsonb_array_elements(_j) x WHERE x ->> 'key' = 'shop_reports'), 0) <> _n THEN RAISE EXCEPTION 'PROBE FAIL: shop reports'; END IF;
  SELECT count(*) INTO _n FROM public.admin_report_cases WHERE status = 'open' AND kind <> 'shop';
  IF coalesce((SELECT (x ->> 'n')::bigint FROM jsonb_array_elements(_j) x WHERE x ->> 'key' = 'reports'), 0) <> _n THEN RAISE EXCEPTION 'PROBE FAIL: a shop report is counted twice'; END IF;

  FOREACH _q IN ARRAY ARRAY['#27a0', '27a0-4e91', '27a04e91-0000-4000-8000-000000008280', 'pay_probe8280a', '50mm-2026-998280'] LOOP
    IF NOT (public.admin_mp_find(_q, 8) -> 'orders') @> '[{"title": "Zqprobe harbour", "minor": 49900, "currency": "inr", "pay": "pay_probe8280a"}]' THEN RAISE EXCEPTION 'PROBE FAIL: the search box does not find %', _q; END IF;
  END LOOP;
  IF jsonb_array_length(public.admin_mp_find('#', 8) -> 'orders') <> 0 THEN RAISE EXCEPTION 'PROBE FAIL: # alone brings orders'; END IF;

  -- a member who is no admin gets nothing
  SELECT p.id INTO _b FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role::text = 'admin') LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _b, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', _b::text, true);
  FOREACH _q IN ARRAY ARRAY['SELECT public.admin_work_counts()', 'SELECT public.admin_mp_find(''27a0'')', 'SELECT public.admin_mp_dashboard()'] LOOP
    BEGIN
      EXECUTE _q;
      RAISE EXCEPTION 'PROBE-OPEN';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'PROBE-OPEN' THEN RAISE EXCEPTION 'PROBE FAIL: a member may call %', _q; END IF;
    END;
  END LOOP;
  RAISE NOTICE 'PROBE PASS: 8280 one count, search box, tiles';
END
$q$;

ROLLBACK;
