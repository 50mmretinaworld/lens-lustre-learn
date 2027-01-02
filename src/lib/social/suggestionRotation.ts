/**
 * People You May Know — NEW NAMES ON EVERY REFRESH (Owner 11 Dec 2026:
 * "on each refresh new names will come that not in … web both").
 *
 * ONE place, for the web sidebar AND the app's feed row:
 *   · every refresh (web reload, app open, pull-to-refresh, the new-posts pill)
 *     sends a new `suggestion_seed`, so the database deals a new mix
 *     (SQL 20261211_7960 — md5(viewer ‖ person ‖ seed));
 *   · the people the member was SHOWN on the last few refreshes are kept on the
 *     device and sent as `suggestion_skip`; the database puts them at the END of
 *     its ranking, so they come back only when nobody else is left — and as soon
 *     as they leave this window (a few refreshes later), the best matches return.
 *
 * The list lives in React Query under `peopleSuggestionsKey(uid)`: dashboard-init
 * seeds it on load (`preSeedCaches`), `refreshPeopleSuggestions` replaces it on a
 * pull — one small call (`suggestions_only`), not the whole sidebar payload.
 */
import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** How many "just shown" ids are kept and sent: ~3 app refreshes (12 each) or ~7 web reloads (5 each). */
export const SUGGESTION_SKIP_CAP = 36;
const STORE_PREFIX = "pymk-shown:v1:";

/** One person as dashboard-init sends them (get_people_suggestions columns). */
export interface SuggestedPerson {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
  custom_url: string | null;
  mutual_count: number;
}

export interface PeopleSuggestions {
  /** The seed this list was dealt with ("" = a lane or build without per-refresh dealing). */
  seed: string;
  people: SuggestedPerson[];
}

export interface SuggestionAsk {
  suggestion_seed: string;
  suggestion_skip: string[];
}

interface ShownBatch {
  seed: string;
  ids: string[];
}

export const peopleSuggestionsKey = (uid: string) => ["people-suggestions", uid] as const;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function load(uid: string): ShownBatch[] {
  const s = storage();
  if (!s || !uid) return [];
  try {
    const raw = JSON.parse(s.getItem(STORE_PREFIX + uid) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((b) => b && typeof b.seed === "string" && Array.isArray(b.ids))
      .map((b) => ({ seed: b.seed, ids: b.ids.filter((x: unknown) => typeof x === "string") }));
  } catch {
    return [];
  }
}

function save(uid: string, batches: ShownBatch[]): void {
  const s = storage();
  if (!s || !uid) return;
  try {
    s.setItem(STORE_PREFIX + uid, JSON.stringify(batches));
  } catch {
    /* storage full or blocked: the next refresh simply skips nobody */
  }
}

/** Newest-first ids shown on the last refreshes, without repeats, at most SUGGESTION_SKIP_CAP. */
export function recentlyShownSuggestions(uid: string): string[] {
  const out: string[] = [];
  const batches = load(uid);
  for (let i = batches.length - 1; i >= 0 && out.length < SUGGESTION_SKIP_CAP; i--) {
    for (const id of batches[i].ids) {
      if (!out.includes(id)) out.push(id);
      if (out.length >= SUGGESTION_SKIP_CAP) break;
    }
  }
  return out;
}

/**
 * Record the people the member actually saw from the list dealt with `seed`.
 * The same seed seen twice (the sidebar re-rendering, a card ✕) adds to the
 * same batch; a new seed starts a new batch. Oldest batches drop off first.
 */
export function rememberShownSuggestions(uid: string, seed: string, ids: string[]): void {
  if (!uid || ids.length === 0) return;
  const batches = load(uid);
  const last = batches[batches.length - 1];
  if (last && last.seed === seed) {
    const add = ids.filter((id) => !last.ids.includes(id));
    if (add.length === 0) return;
    last.ids = [...last.ids, ...add];
  } else {
    batches.push({ seed, ids: Array.from(new Set(ids)) });
  }
  // keep the newest batches whose ids fit the cap
  let total = 0;
  let from = batches.length;
  while (from > 0 && total + batches[from - 1].ids.length <= SUGGESTION_SKIP_CAP) {
    total += batches[from - 1].ids.length;
    from--;
  }
  let kept = batches.slice(from);
  if (kept.length === 0) {
    const newest = batches[batches.length - 1];
    kept = [{ seed: newest.seed, ids: newest.ids.slice(0, SUGGESTION_SKIP_CAP) }];
  }
  save(uid, kept);
}

export function newSuggestionSeed(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** What one refresh sends to dashboard-init: a new seed + the people just shown. */
export function suggestionAsk(uid: string | undefined): SuggestionAsk | null {
  if (!uid) return null;
  return { suggestion_seed: newSuggestionSeed(), suggestion_skip: recentlyShownSuggestions(uid) };
}

/** The pull-to-refresh call: ONLY People You May Know, never the whole sidebar. */
export async function fetchFreshSuggestions(uid: string): Promise<PeopleSuggestions> {
  const ask = suggestionAsk(uid)!;
  const { data, error } = await supabase.functions.invoke("dashboard-init", {
    body: { suggestions_only: true, ...ask },
  });
  if (error) throw error;
  // A dashboard-init build without `suggestions_only` answers with the full
  // payload — read the list from wherever it is.
  const d = (data ?? {}) as { suggestions?: unknown[]; sidebar?: { suggestions?: unknown[] } };
  return { seed: ask.suggestion_seed, people: (d.suggestions ?? d.sidebar?.suggestions ?? []) as SuggestedPerson[] };
}

/**
 * Deal a new People You May Know list (pull-to-refresh, the new-posts pill).
 * A refresh that fails keeps the list on screen — never an empty row.
 */
export async function refreshPeopleSuggestions(qc: QueryClient, uid: string | undefined): Promise<void> {
  if (!uid) return;
  try {
    const fresh = await fetchFreshSuggestions(uid);
    qc.setQueryData(peopleSuggestionsKey(uid), fresh);
  } catch (e) {
    console.warn("people suggestions refresh:", (e as Error)?.message ?? e);
  }
}
