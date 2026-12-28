-- PROBE 20261228_8140 · read only. PASS = the saved menu is whole and Winners is not in the top menu.
DO $probe$
DECLARE v jsonb; n int; shown text;
BEGIN
  SELECT s.value::jsonb INTO v FROM public.site_settings s WHERE s.key = 'navigation_menu';
  IF v IS NULL THEN RAISE NOTICE 'PROBE 8140 PASS: no saved menu, the code default applies'; RETURN; END IF;
  IF jsonb_typeof(v) <> 'array' THEN RAISE EXCEPTION 'PROBE 8140 FAIL: the saved menu is not a list'; END IF;
  SELECT count(*), string_agg(x ->> 'label', ', ' ORDER BY (x ->> 'sort_order')::numeric) FILTER (WHERE x ->> 'show_in_nav' = 'true')
    INTO n, shown FROM jsonb_array_elements(v) x;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v) x WHERE x ->> 'path' = '/winners' AND x ->> 'show_in_nav' = 'true') THEN
    RAISE EXCEPTION 'PROBE 8140 FAIL: Winners is still in the top menu (%)', shown;
  END IF;
  RAISE NOTICE 'PROBE 8140 PASS: % saved items; top menu = %', n, shown;
END
$probe$;
