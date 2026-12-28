-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261228_8190 · PHOTO MARKETPLACE — real counts never leave the database for the shop (Owner, 28 Dec 2026), and two
-- gaps of 8170. Lanes: staging, production.  Needs 8170.
--
--   COUNTS   the shop answered with the real number of hearts and sales next to each photo. The page did not print them,
--            but a browser's own tools could read them. The columns stay and are NULL now; a heart answers only "loved".
--            Admin → Marketplace → Photos (admin_mp_photos) keeps the real numbers.
--   HIDDEN   a hidden photo can be turned down or removed without going back on sale first, and it still counts when a
--            new photo is compared with the photos of the shop.
--   BLOCKED  a blocked search word blocks that word, not longer words that contain it.
--
-- Small changes in functions that stay as they are: each old text must be there exactly once, else nothing is applied.
-- No table and no privilege changes.
-- Rollback: supabase/rollback/20261228_8190_marketplace_shop_no_real_counts_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8190_marketplace_shop_no_real_counts.sql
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

DO $patch$
DECLARE _r record; _d text;
BEGIN
  FOR _r IN SELECT * FROM (VALUES
    ('public.mp_shop_cards(uuid[], bigint)',
     $a$(SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = p.id),$a$, $b$NULL::bigint,$b$),
    ('public.mp_shop_cards(uuid[], bigint)',
     $a$public.mp_sold_count(p.id)$a$, $b$NULL::bigint$b$),
    ('public.mp_photo_love(uuid, boolean)',
     $a$'loves', (SELECT count(*) FROM public.mp_photo_loves l WHERE l.photo_id = _id),$a$, $b$$b$),
    ('public.admin_mp_photo_decide(uuid, text, text, boolean)',
     $a$_p.status IN ('review', 'live')  $a$, $b$_p.status IN ('review', 'live', 'hidden')  $b$),
    ('public.admin_mp_photo_decide(uuid, text, text, boolean)',
     $a$_p.status IN ('review', 'live', 'rejected')$a$, $b$_p.status IN ('review', 'live', 'hidden', 'rejected')$b$),
    ('public.mp_theft_match(text, uuid, smallint, uuid, text)',
     $a$p.status IN ('review', 'live')$a$, $b$p.status IN ('review', 'live', 'hidden')$b$),
    ('public.mp_search_patterns(text)',
     $a$position(lower(btrim(b)) IN _w) > 0$a$,
     $b$position(' ' || btrim(regexp_replace(lower(b), '[[:punct:][:space:]]+', ' ', 'g')) || ' ' IN ' ' || regexp_replace(_w, '[[:punct:][:space:]]+', ' ', 'g') || ' ') > 0$b$)
  ) AS v(f, a, b)
  LOOP
    _d := pg_get_functiondef(_r.f::regprocedure);
    IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
      RAISE EXCEPTION 'MP-8190-PATCH: % does not hold the expected text exactly once: %', _r.f, left(_r.a, 60);
    END IF;
    EXECUTE replace(_d, _r.a, _r.b);
  END LOOP;
END
$patch$;

COMMIT;
