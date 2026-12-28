-- ══════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261228_8180 · PHOTO MARKETPLACE — our own figures for a photo (Owner, 28 Dec 2026).
-- Lanes: staging, production.  Needs 8170.
--
--   score          a popularity score that our team gives. The shop prints it as "Score 82" / "Our score 82".
--   reported_sold  real sales as reported by our team, those outside the site included. Printed "9 sold, reported by us".
--
-- They live in their own table. Real hearts (mp_photo_loves), orders (mp_orders) and past sales (mp_past_sales) are never
-- read or changed here, and the photo page says that these figures are given by us and not counted from the site.
-- Only an admin can set them; every change is in mp_audit with the admin, the old and new numbers and the time.
--
-- Rollback: supabase/rollback/20261228_8180_marketplace_photo_figures_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261228_8180_marketplace_photo_figures.sql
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
  IF to_regprocedure('public.mp_require_admin()') IS NULL OR to_regclass('public.mp_photo_loves') IS NULL THEN
    RAISE EXCEPTION 'MP-8180-PRE-001: 20261228_8160 or 20261228_8170 is not applied';
  END IF;
  IF to_regclass('public.mp_photo_figures') IS NOT NULL THEN
    RAISE EXCEPTION 'MP-8180-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

CREATE TABLE public.mp_photo_figures (
  photo_id      uuid        PRIMARY KEY REFERENCES public.mp_photos (id) ON DELETE CASCADE,
  score         integer     CHECK (score BETWEEN 0 AND 1000000),
  reported_sold integer     CHECK (reported_sold BETWEEN 0 AND 1000000),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.mp_photo_figures IS 'Photo Marketplace (20261228_8180): figures given by our team, never counted hearts or orders. Written only by admin_mp_figures_set().';
ALTER TABLE public.mp_photo_figures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photo_figures FROM PUBLIC, anon, authenticated;

-- what the shop prints, for the photos on the screen
CREATE FUNCTION public.mp_shop_figures(_ids uuid[])
RETURNS TABLE (photo_id uuid, score integer, reported_sold integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
  SELECT f.photo_id, f.score, f.reported_sold
    FROM public.mp_photo_figures f JOIN public.mp_photos p ON p.id = f.photo_id
   WHERE public.mp_shop_open() AND p.status = 'live' AND f.photo_id = ANY (_ids[1:200]);
$fn$;
REVOKE ALL ON FUNCTION public.mp_shop_figures(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mp_shop_figures(uuid[]) TO anon, authenticated;

CREATE FUNCTION public.admin_mp_figures(_photo uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.mp_require_admin();
  RETURN jsonb_build_object(
    'score', (SELECT f.score FROM public.mp_photo_figures f WHERE f.photo_id = _photo),
    'reported_sold', (SELECT f.reported_sold FROM public.mp_photo_figures f WHERE f.photo_id = _photo),
    'log', coalesce((SELECT jsonb_agg(jsonb_build_object('at', l.at, 'by', l.full_name, 'old', l.detail -> 'old', 'new', l.detail -> 'new') ORDER BY l.at DESC)
                       FROM (SELECT a.at, a.detail, pr.full_name FROM public.mp_audit a LEFT JOIN public.profiles pr ON pr.id = a.actor
                              WHERE a.action = 'photo_figures' AND a.detail ->> 'photo' = _photo::text ORDER BY a.at DESC LIMIT 20) l), '[]'::jsonb));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_figures(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_figures(uuid) TO authenticated;

-- NULL = show no figure. A new sold figure needs _real = true: the admin confirms that these sales were really made.
CREATE FUNCTION public.admin_mp_figures_set(_photo uuid, _score integer, _sold integer, _real boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _p public.mp_photos; _o public.mp_photo_figures;
BEGIN
  SELECT * INTO _p FROM public.mp_photos WHERE id = _photo FOR UPDATE;
  IF _p.id IS NULL THEN
    RAISE EXCEPTION 'MP-FIG-001: this photo is not in the marketplace' USING ERRCODE = 'no_data_found';
  END IF;
  IF _score NOT BETWEEN 0 AND 1000000 OR _sold NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'MP-FIG-002: a whole number from 0 to 10,00,000, please' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT * INTO _o FROM public.mp_photo_figures WHERE photo_id = _photo;
  IF _o.score IS NOT DISTINCT FROM _score AND _o.reported_sold IS NOT DISTINCT FROM _sold THEN RETURN; END IF;
  IF _sold > 0 AND _sold IS DISTINCT FROM _o.reported_sold AND _real IS NOT TRUE THEN
    RAISE EXCEPTION 'MP-FIG-003: confirm that these sales were really made' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  INSERT INTO public.mp_photo_figures (photo_id, score, reported_sold) VALUES (_photo, _score, _sold)
  ON CONFLICT (photo_id) DO UPDATE SET score = excluded.score, reported_sold = excluded.reported_sold, updated_at = now();
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_uid, 'photo_figures', _p.seller_id, jsonb_build_object('photo', _photo, 'title', _p.title,
          'old', jsonb_build_object('score', _o.score, 'reported_sold', _o.reported_sold),
          'new', jsonb_build_object('score', _score, 'reported_sold', _sold), 'sales_confirmed', _real IS TRUE));
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_figures_set(uuid, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_figures_set(uuid, integer, integer, boolean) TO authenticated;

DO $post$
BEGIN
  IF has_table_privilege('anon', 'public.mp_photo_figures', 'SELECT') OR has_table_privilege('authenticated', 'public.mp_photo_figures', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'MP-8180-POST-001: mp_photo_figures is reachable from the API';
  END IF;
  IF has_function_privilege('anon', 'public.admin_mp_figures_set(uuid, integer, integer, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_figures(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8180-POST-002: visitors can call an admin function';
  END IF;
  RAISE NOTICE 'MP-8180: photo figures applied';
END
$post$;

COMMIT;
