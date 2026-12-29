/**
 * The wish in an Admin address ("?seller=…&state=live", "?edit=…", "?person=…", "?code=…"), for a page that reads it once
 * and then takes it out of the address.
 *
 * Every page change is animated (PageTransition in Layout): for a quarter of a second the copy of the page that is LEAVING
 * stays on the screen, and it already shows the new address. It used to read the wish and take it away, so the page that
 * came found nothing: "3 on sale" at a photographer opened the empty Waiting tab. A leaving copy now sees no wish.
 */
import { useIsPresent } from "framer-motion";
import { useSearchParams } from "react-router-dom";

const NOTHING = new URLSearchParams();

export function useAskedParams() {
  const [params, setParams] = useSearchParams();
  const staying = useIsPresent();
  return [staying ? params : NOTHING, setParams] as const;
}
