-- ROLLBACK of 20261228_8190_marketplace_shop_no_real_counts.sql: the functions read as 8170 / 8080 / 8070 left them.
-- After this the shop's answers carry the real counts again.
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

DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_shop_cards(uuid[], bigint)',
     $a$p.category, p.choice, NULL::bigint,$a$,
     $b$p.category, p.choice, (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id),$b$),
    ('public.mp_shop_cards(uuid[], bigint)',
     $a$NULL::bigint$a$, $b$public.mp_sold_count(p.id)$b$),
    ('public.mp_photo_love(uuid, boolean)',
     $a$jsonb_build_object($a$,
     $b$jsonb_build_object('loves', (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = _id),$b$),
    ('public.admin_mp_photo_decide(uuid, text, text, boolean)',
     $a$_p.status IN ('review', 'live', 'hidden')  $a$, $b$_p.status IN ('review', 'live')  $b$),
    ('public.admin_mp_photo_decide(uuid, text, text, boolean)',
     $a$_p.status IN ('review', 'live', 'hidden', 'rejected')$a$, $b$_p.status IN ('review', 'live', 'rejected')$b$),
    ('public.mp_theft_match(text, uuid, smallint, uuid, text)',
     $a$p.status IN ('review', 'live', 'hidden')$a$, $b$p.status IN ('review', 'live')$b$),
    ('public.mp_search_patterns(text)',
     $a$position(' ' || btrim(regexp_replace(lower(b), '[[:punct:][:space:]]+', ' ', 'g')) || ' ' IN ' ' || regexp_replace(_w, '[[:punct:][:space:]]+', ' ', 'g') || ' ') > 0$a$,
     $b$position(lower(btrim(b)) IN _w) > 0$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8190-ROLLBACK: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

COMMIT;
