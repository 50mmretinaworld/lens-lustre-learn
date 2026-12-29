-- ROLLBACK of 20261229_8230: Card Design (one card shape, a view per photo).
-- Lost: every saved card view, every measured Auto and each photographer's remembered kind of view. A card shape kept in
-- the shop page (card.shape) stays in the document: the page code without 8230 does not read it, and the old check
-- does not look at it. Photos, orders and the shop page stay.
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

-- the lists answer what they answered before 8230 (the same texts as the migration, the other way round)
DO $patch$
DECLARE _f text; _r record; _d text; _drop boolean;
BEGIN
  FOR _f, _drop IN SELECT * FROM (VALUES
    ('public.mp_shop_cards(uuid[], bigint)', true),
    ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)', true),
    ('public.mp_shop_similar(uuid, integer)', true),
    ('public.mp_shop_by_picture(text, text[], text, integer)', true),
    ('public.mp_shop_photo(uuid)', true),
    ('public.mp_my_photos()', true),
    ('public.mp_page_check(jsonb)', false)
  ) AS v(f, d) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      ('public.mp_shop_cards(uuid[], bigint)', $b$loved boolean, sold bigint, card jsonb)$b$, $a$loved boolean, sold bigint)$a$),
      ('public.mp_shop_cards(uuid[], bigint)', $b$, public.mp_card_of(p.card_view, p.card_auto)                -- 8230
    FROM unnest(_ids) WITH ORDINALITY AS u(pid, n)$b$, $a$FROM unnest(_ids) WITH ORDINALITY AS u(pid, n)$a$),
      ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)', $b$loved boolean, sold bigint, card jsonb)$b$, $a$loved boolean, sold bigint)$a$),
      ('public.mp_shop_similar(uuid, integer)', $b$loved boolean, sold bigint, card jsonb)$b$, $a$loved boolean, sold bigint)$a$),
      ('public.mp_shop_by_picture(text, text[], text, integer)', $b$loved boolean, sold bigint, card jsonb)$b$, $a$loved boolean, sold bigint)$a$),
      ('public.mp_shop_photo(uuid)', $b$loved boolean, sold bigint, card jsonb)$b$, $a$loved boolean, sold bigint)$a$),
      ('public.mp_shop_photo(uuid)', $b$c.loves, c.loved, c.sold, c.card$b$, $a$c.loves, c.loved, c.sold$a$),
      ('public.mp_my_photos()', $b$category text, price_ask jsonb, card jsonb)$b$, $a$category text, price_ask jsonb)$a$),
      ('public.mp_my_photos()', $b$WHERE a.photo_id = p.id AND a.status = 'open'),
           public.mp_card_of(p.card_view, p.card_auto)                -- 8230$b$, $a$WHERE a.photo_id = p.id AND a.status = 'open')$a$),
      ('public.mp_page_check(jsonb)', $b$
  IF _d #> '{card,shape}' IS NOT NULL AND (jsonb_typeof(_d #> '{card,shape}') <> 'string'      -- 8230
       OR (_d #>> '{card,shape}') NOT IN ('4/5', '1/1', '4/3', '3/4', '2/3', '3/2', '16/9')) THEN
    RAISE EXCEPTION 'MP-PAGE-011: the card shape is not one of the shapes' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$, $a$$a$)
    ) AS w(f, b, a) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.b, '')) <> length(_r.b) THEN
        RAISE EXCEPTION 'MP-8230-ROLLBACK: % does not hold the expected text exactly once: %', _f, left(_r.b, 60);
      END IF;
      _d := replace(_d, _r.b, _r.a);
    END LOOP;
    IF _drop THEN EXECUTE 'DROP FUNCTION ' || _f; END IF;
    EXECUTE _d;
  END LOOP;
END
$patch$;

REVOKE ALL ON FUNCTION public.mp_shop_cards(uuid[], bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_similar(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_similar(uuid, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photo(uuid) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_photos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mp_my_photos() TO authenticated;

-- the new functions: no one may call them any more, then they go
REVOKE ALL ON FUNCTION public.mp_photo_card(uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_photo_card_all(jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_card_auto_fill(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_my_card() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_card_missing(integer) FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.mp_photo_card(uuid, jsonb, jsonb, boolean);
DROP FUNCTION public.mp_photo_card_all(jsonb, boolean);
DROP FUNCTION public.mp_card_auto_fill(jsonb);
DROP FUNCTION public.mp_my_card();
DROP FUNCTION public.admin_mp_card_missing(integer);

ALTER TABLE public.mp_photos DROP COLUMN card_view, DROP COLUMN card_auto;
ALTER TABLE public.mp_sellers DROP COLUMN card_usual;

REVOKE ALL ON FUNCTION public.mp_card_of(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_card_view_ok(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.mp_card_auto_ok(jsonb) FROM PUBLIC, anon, authenticated, service_role;
DROP FUNCTION public.mp_card_of(jsonb, jsonb);
DROP FUNCTION public.mp_card_view_ok(jsonb);
DROP FUNCTION public.mp_card_auto_ok(jsonb);

DO $post$
BEGIN
  IF pg_get_function_result('public.mp_shop_photos(text,text,uuid,text,integer,integer,text,text,text,text,boolean)'::regprocedure) LIKE '%card jsonb%'
     OR to_regprocedure('public.mp_photo_card(uuid,jsonb,jsonb,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8230-ROLLBACK-POST: something of 8230 is still there';
  END IF;
  IF has_function_privilege('anon', 'public.mp_shop_cards(uuid[],bigint)', 'EXECUTE') OR NOT has_function_privilege('anon', 'public.mp_shop_photo(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8230-ROLLBACK-POST: the shop privileges are not as before';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
