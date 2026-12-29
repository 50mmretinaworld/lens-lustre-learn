-- ROLLBACK of 20261229_8210_marketplace_picture_search_answers.sql: the 8170 function again (photos that share no colour are left out).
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

CREATE OR REPLACE FUNCTION public.mp_shop_by_picture(_phash text, _colours text[], _shape text, _limit integer DEFAULT 40)
RETURNS TABLE (id uuid, seller_id uuid, seller_name text, seller_handle text, seller_avatar text, title text,
               tags text[], price_std integer, price_ext integer, preview_key text, preview_w integer,
               preview_h integer, listed_at timestamptz, total bigint, price_std_usd integer, price_ext_usd integer,
               category text, choice boolean, loves bigint, loved boolean, sold bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _ids uuid[]; _same bigint;
BEGIN
  IF NOT public.mp_may('picture') THEN
    RAISE EXCEPTION 'MP-SHOP-006: search with a picture is switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(_phash, '') !~ '^[0-9a-f]{16}$' OR cardinality(coalesce(_colours, '{}')) > 3 THEN
    RAISE EXCEPTION 'MP-SHOP-007: this picture could not be read' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  WITH scored AS (
    SELECT p.id AS pid, p.reviewed_at AS at, public.mp_phash_distance(p.phash, _phash) AS far,
           2 * (SELECT count(*) FROM unnest(p.colours) c WHERE c = ANY (coalesce(_colours, '{}'))) AS col,
           (p.shape IS NOT DISTINCT FROM _shape)::integer AS shp
      FROM public.mp_photos p
      JOIN public.mp_sellers s ON s.user_id = p.seller_id AND s.status = 'approved'
      JOIN public.profiles pr ON pr.id = p.seller_id AND NOT pr.is_suspended AND NOT pr.is_banned
     WHERE p.status = 'live'
  ), best AS (
    SELECT z.pid, z.far <= public.mp_theft_max_distance() AS same,
           row_number() OVER (ORDER BY (z.far <= public.mp_theft_max_distance()) DESC,
                              CASE WHEN z.far <= public.mp_theft_max_distance() THEN z.far END, z.col + z.shp DESC, z.far, z.at DESC, z.pid) AS n
      FROM scored z WHERE z.far <= public.mp_theft_max_distance() OR z.col > 0
  )
  SELECT array_agg(b.pid ORDER BY b.n), count(*) FILTER (WHERE b.same) INTO _ids, _same FROM best b
   WHERE b.n <= least(greatest(coalesce(_limit, 40), 1), 60);
  RETURN QUERY SELECT c.* FROM public.mp_shop_cards(_ids, _same) c;
END
$fn$;

-- unchanged since 8170: guests and members may call it
REVOKE ALL ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_by_picture(text, text[], text, integer) TO anon, authenticated;

COMMIT;
