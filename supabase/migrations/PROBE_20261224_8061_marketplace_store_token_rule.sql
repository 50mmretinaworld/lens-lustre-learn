-- ═══════════════════════════════════════════════════════════
-- PROBE · 20261224_8061 marketplace Google token rule. WRITES NOTHING (one transaction, ROLLBACK). FAILS before apply.
-- PASS =
--   · neither the table check nor mp_store_paid holds the invalid '{20,700}' rule any more; the check has the length rule;
--   · Google token test answers (no regex error): 19 chars / 701 chars / a bad character → MP-PAY-021;
--     20 and 700 good characters → passes the token test (MP-PAY-007, no such order);
--   · Apple token test unchanged; members still cannot call mp_store_paid.
-- The full buy-in-app path is the 8060 PROBE (run it again after this one).
-- ═══════════════════════════════════════════════════════════
BEGIN;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;

CREATE FUNCTION pg_temp.mp_expect(_sql text, _code text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE _e text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS _e = MESSAGE_TEXT;
    IF _e LIKE _code || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'PROBE FAIL: [%] gave "%" (wanted %)', left(_sql, 100), _e, _code;
  END;
  RAISE EXCEPTION 'PROBE FAIL: [%] was accepted (wanted %)', left(_sql, 100), _code;
END
$f$;

DO $p$
DECLARE
  _def text;
  _fn text;
  _x uuid := gen_random_uuid();
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'PROBE REFUSED — p32.lane is not asserted';
  END IF;
  IF to_regprocedure('public.mp_store_paid(uuid, text, text, text, text, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL: 8060 is not applied (no mp_store_paid)';
  END IF;

  SELECT pg_get_constraintdef(c.oid) INTO _def FROM pg_constraint c
   WHERE c.conrelid = 'public.mp_orders'::regclass AND c.conname = 'mp_orders_gateway_ids';
  _fn := pg_get_functiondef('public.mp_store_paid(uuid, text, text, text, text, jsonb)'::regprocedure);
  IF _def IS NULL OR _def LIKE '%{20,700}%' OR _def NOT LIKE '%char_length%' THEN
    RAISE EXCEPTION 'PROBE FAIL: table check still has the invalid Google token rule (8061 not applied)';
  END IF;
  IF _fn LIKE '%{20,700}%' OR _fn NOT LIKE '%char_length(_token)%' THEN
    RAISE EXCEPTION 'PROBE FAIL: mp_store_paid still has the invalid Google token rule (8061 not applied)';
  END IF;

  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, %L)',
                                   _x, repeat('a', 19)), 'MP-PAY-021');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, %L)',
                                   _x, repeat('a', 701)), 'MP-PAY-021');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, %L)',
                                   _x, repeat('a', 20) || '!'), 'MP-PAY-021');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, %L)',
                                   _x, repeat('Ab9._-', 3) || 'zz'), 'MP-PAY-007');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''google_play'', ''mp_inr_199'', NULL, %L)',
                                   _x, repeat('Ab9_', 175)), 'MP-PAY-007');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''app_store'', ''mp_usd_500'', NULL, %L)',
                                   _x, 'abc123'), 'MP-PAY-021');
  PERFORM pg_temp.mp_expect(format('SELECT * FROM public.mp_store_paid(%L, ''app_store'', ''mp_usd_500'', NULL, %L)',
                                   _x, '2000000123456789'), 'MP-PAY-007');

  IF has_function_privilege('authenticated', 'public.mp_store_paid(uuid, text, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mp_store_paid(uuid, text, text, text, text, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'PROBE FAIL: a member can call mp_store_paid';
  END IF;

  RAISE NOTICE 'PROBE PASS: invalid rule gone (check + function), Google token 19/701/bad char refused, 20/700 accepted, Apple rule unchanged, server-only';
END
$p$;

ROLLBACK;
