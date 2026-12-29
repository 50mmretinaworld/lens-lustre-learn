-- PROBE · 20261229_8350: the check page finds a licence number with its four letter ending, and an older one without.
-- WRITES NOTHING: one transaction, ROLLBACK. FAILS before apply.
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';

DO $p$
DECLARE _b uuid; _s uuid; _o uuid := '8c35aa01-0000-4000-8000-000000008350'; _o2 uuid := '8c35aa02-0000-4000-8000-000000008350'; _no text := public.mp_licence_next(); _j jsonb;
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted'; END IF;
  SELECT p.id INTO _b FROM public.profiles p LIMIT 1;
  SELECT p.id INTO _s FROM public.profiles p WHERE p.id <> _b LIMIT 1;
  IF _b IS NULL OR _s IS NULL THEN RAISE EXCEPTION 'PROBE FAIL: not enough people to test with'; END IF;
  INSERT INTO public.mp_orders (id, buyer_id, seller_id, title, licence, currency, shown_minor, commission_pct, status, gateway_order_id, gateway_payment_id,
                                paid_minor, fee_minor, commission_minor, photographer_minor, licence_no, paid_at, hold_until)
  VALUES (_o, _b, _s, 'Zqprobe new', 'standard', 'inr', 49900, 10, 'paid', 'order_probe8350a', 'pay_probe8350a', 49900, 1178, 4990, 43732, _no, now(), now() + interval '7 days'),
         (_o2, _b, _s, 'Zqprobe old', 'standard', 'inr', 49900, 10, 'paid', 'order_probe8350b', 'pay_probe8350b', 49900, 1178, 4990, 43732, '50MM-2026-998350', now(), now() + interval '7 days');
  IF _no !~ '^50MM-[0-9]{4}-[0-9]{6,}-[A-HJ-NP-Z2-9]{4}$' THEN RAISE EXCEPTION 'PROBE FAIL: a new number has another shape'; END IF;
  _j := public.mp_licence_paper(_no || '-8c35aa01');
  IF _j ->> 'state' IS DISTINCT FROM 'valid' OR _j ->> 'title' IS DISTINCT FROM 'Zqprobe new' THEN RAISE EXCEPTION 'PROBE FAIL: a real new licence is not found (8350 is not applied)'; END IF;
  IF public.mp_licence_paper(lower(_no) || '-8C35AA01') ->> 'title' IS DISTINCT FROM 'Zqprobe new' THEN RAISE EXCEPTION 'PROBE FAIL: small and capital letters'; END IF;
  IF public.mp_licence_paper('50MM-2026-998350-8c35aa02') ->> 'title' IS DISTINCT FROM 'Zqprobe old' THEN RAISE EXCEPTION 'PROBE FAIL: an older number is not found'; END IF;
  IF public.mp_licence_paper(_no) IS NOT NULL OR public.mp_licence_paper(_no || '-00000000') IS NOT NULL OR public.mp_licence_paper(left(_no, 16) || '-8c35aa01') IS NOT NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: a number alone, or without its ending, opens a licence';
  END IF;
  IF NOT has_function_privilege('anon', 'public.mp_licence_paper(text)', 'EXECUTE') THEN RAISE EXCEPTION 'PROBE FAIL: the licence check is closed'; END IF;
  RAISE NOTICE 'PROBE PASS: 8350';
END
$p$;

ROLLBACK;
