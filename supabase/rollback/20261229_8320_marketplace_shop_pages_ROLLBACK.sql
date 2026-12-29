-- ROLLBACK of 20261229_8320: the public shop pages (plurals, "Did you mean", one rate, the about text in the shop).
-- Lost: every about text an admin set for the shop (mp_sellers.shop_about). The full licence texts and the tax line stay
-- in the shop page document: the page code without 8320 does not read them, and the old check does not look at them.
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

-- the changed functions say what they said before 8320 (the same texts as the migration, the other way round)
DO $patch$
DECLARE _r record; _d text; _f text;
BEGIN
  FOR _f IN SELECT unnest(ARRAY['public.mp_search_patterns(text)',
                                'public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
                                'public.mp_page_check(jsonb)']) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      ('public.mp_search_patterns(text)',
       $b$                 FROM (SELECT public.mp_search_stem(x) AS t FROM regexp_split_to_table(_w, '\s+') x               -- 8320: plurals
                        WHERE x NOT IN ('and', 'the', 'of', 'a', 'in', '')) s);$b$,
       $a$                 FROM regexp_split_to_table(_w, '\s+') t WHERE t NOT IN ('and', 'the', 'of', 'a', 'in', ''));$a$),
      ('public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean)',
       $b$  _rate := public.mp_shop_rate();                                    -- 8320: one rate, also for the "about ₹" words$b$,
       $a$  BEGIN
    SELECT nullif((ss.value ->> 'rate')::numeric, 0) INTO _rate FROM public.site_settings ss WHERE ss.key = 'usd_to_inr_rate';
  EXCEPTION WHEN OTHERS THEN _rate := NULL;
  END;
  _rate := coalesce(_rate, 85);$a$),
      ('public.mp_page_check(jsonb)',
       $b$
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['{lic,std,full}', '{lic,ext,full}']::text[]) k                             -- 8320
              WHERE _d #> k::text[] IS NOT NULL AND (jsonb_typeof(_d #> k::text[]) <> 'string' OR char_length(_d #>> k::text[]) > 8000)) THEN
    RAISE EXCEPTION 'MP-PAGE-012: the full licence text is too long (8,000 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _d #> '{words,tax}' IS NOT NULL AND (jsonb_typeof(_d #> '{words,tax}') <> 'string' OR char_length(_d #>> '{words,tax}') > 120) THEN
    RAISE EXCEPTION 'MP-PAGE-015: the tax line is too long (120 letters at most)' USING ERRCODE = 'invalid_parameter_value';
  END IF;$b$, $a$$a$)
    ) AS w(f, b, a) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.b, '')) <> length(_r.b) THEN
        RAISE EXCEPTION 'MP-8320-ROLLBACK: % does not hold the expected text exactly once: %', _f, left(_r.b, 60);
      END IF;
      _d := replace(_d, _r.b, _r.a);
    END LOOP;
    EXECUTE _d;
  END LOOP;
END
$patch$;

REVOKE ALL ON FUNCTION public.mp_search_patterns(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_photos(text, text, uuid, text, integer, integer, text, text, text, text, boolean) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_page_check(jsonb) FROM PUBLIC, anon, authenticated;

-- the two lists answer what they answered before (8170 and 8020)
DROP FUNCTION public.mp_shop_people(integer);
CREATE FUNCTION public.mp_shop_people(_limit integer DEFAULT 5)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text, cover text, photos bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_shop_require_open();
  RETURN QUERY
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, left(pr.bio, 160),
           coalesce(s.cover, (array_agg(p.preview_key ORDER BY p.choice DESC, p.pin DESC, p.reviewed_at DESC))[1]), count(*)
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
     GROUP BY pr.id, s.user_id
     ORDER BY s.star DESC, count(*) DESC, pr.id
     LIMIT least(greatest(coalesce(_limit, 5), 1), 24);
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_people(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_people(integer) TO anon, authenticated;

DROP FUNCTION public.mp_shop_seller(text);
CREATE FUNCTION public.mp_shop_seller(_handle text)
RETURNS TABLE (seller_id uuid, seller_name text, seller_handle text, seller_avatar text, bio text,
               selling_since timestamptz, photo_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _h text := btrim(coalesce(_handle, ''));
BEGIN
  PERFORM public.mp_shop_require_open();
  IF _h = '' OR char_length(_h) > 80 THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT pr.id, pr.full_name, pr.custom_url, pr.avatar_url, pr.bio, s.reviewed_at,
           (SELECT count(*) FROM public.mp_photos p WHERE p.seller_id = pr.id AND p.status = 'live')
      FROM public.profiles pr
      JOIN public.mp_sellers s ON s.user_id = pr.id AND s.status = 'approved'
     WHERE NOT pr.is_suspended AND NOT pr.is_banned
       AND CASE WHEN _h ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN pr.id = _h::uuid
                ELSE pr.custom_url = _h END
     LIMIT 1;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_seller(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_seller(text) TO anon, authenticated;

-- the new functions: no one may call them any more, then they go
REVOKE ALL ON FUNCTION public.mp_shop_fix(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_rate() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_seller_about(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_shop_about(text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_search_stem(text) FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.mp_shop_fix(text);
DROP FUNCTION public.mp_shop_rate();
DROP FUNCTION public.admin_mp_seller_about(uuid, text);
DROP FUNCTION public.mp_shop_about(text, text, jsonb, integer);
DROP FUNCTION public.mp_search_stem(text);
ALTER TABLE public.mp_sellers DROP COLUMN shop_about;

DO $post$
BEGIN
  IF to_regprocedure('public.mp_shop_fix(text)') IS NOT NULL OR EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.mp_sellers'::regclass AND attname = 'shop_about' AND NOT attisdropped)
     OR position('mp_search_stem' IN pg_get_functiondef('public.mp_search_patterns(text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'MP-8320-ROLLBACK-POST: 8320 is still there';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
