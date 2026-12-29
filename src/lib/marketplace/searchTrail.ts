/**
 * Sales after a search, for Admin → Search (SQL 20261229_8300). The page remembers in this tab only the last word that
 * found photos; when this tab pays within 3 hours after it, mp_search_sold counts one sale per photo of that payment for
 * the word. Only the word is sent, never who searched; the database counts each payment once. A failure changes nothing.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const KEY = "mp-searched";
export const SALE_WINDOW_MS = 3 * 3600_000;

/** A search that found photos: keep its word for this tab. Photo numbers are not words. */
export function rememberSearch(q: string, found: boolean, now = Date.now()): void {
  const w = q.trim().toLowerCase();
  if (!found || w.length < 2 || /^#[0-9a-f]/.test(w)) return;
  try { sessionStorage.setItem(KEY, JSON.stringify({ w, at: now })); } catch { /* private mode: no count */ }
}

/** The word searched in this tab in the last 3 hours, or null. */
export function lastSearch(now = Date.now()): string | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { w?: unknown; at?: unknown } | null;
    return s && typeof s.w === "string" && typeof s.at === "number" && now - s.at >= 0 && now - s.at <= SALE_WINDOW_MS ? s.w : null;
  } catch { return null; }
}

/** After a paid order or checkout (its id). */
export function noteSearchSale(ref: string): void {
  const w = lastSearch();
  if (!w || !ref) return;
  void (supabase as unknown as SupabaseClient).rpc("mp_search_sold", { _ref: ref, _word: w }).then(() => undefined, () => undefined);
}
