/**
 * LAST PAGE + BOOKMARKS, ON THIS DEVICE ONLY (plan v3.3 §4.4).
 *
 * Kept in the browser's localStorage per issue, with the issue's live version written beside it: no sign-in, no
 * database cost. If Admin replaces the pages and the issue becomes shorter, bookmarks past the new last page are
 * removed (the reader shows a short note) and the last read page moves to the last page. Bookmarks from earlier
 * visits are kept; the most recent one is first.
 *
 * Every read and write is wrapped: a private window or blocked storage just means nothing is remembered.
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Bookmark {
  /** Page number, 1-based. */
  p: number;
  /** When it was made (ms since 1970). */
  t: number;
}

export interface ReadingState {
  /** Live version the state was last saved against (null = unknown). */
  v: string | null;
  /** Last page read, 1-based (1 = not started). */
  last: number;
  /** Most recent first. */
  bms: Bookmark[];
}

export const stateKey = (issueId: string) => `mag.rs.${issueId}`;

/** The browser's localStorage, or null when the browser refuses it. */
export function deviceStore(): KeyValueStore | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readRaw(store: KeyValueStore | null, key: string): unknown {
  if (!store) return null;
  try {
    const v = store.getItem(key);
    return v == null ? null : JSON.parse(v);
  } catch {
    return null;
  }
}

function writeRaw(store: KeyValueStore | null, key: string, value: unknown): void {
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    /* full or blocked: nothing is remembered */
  }
}

function cleanBookmarks(raw: unknown): Bookmark[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: Bookmark[] = [];
  for (const b of raw) {
    const p = Math.trunc(Number((b as Bookmark)?.p));
    const t = Number((b as Bookmark)?.t);
    if (!Number.isFinite(p) || p < 1 || seen.has(p)) continue;
    seen.add(p);
    out.push({ p, t: Number.isFinite(t) ? t : 0 });
  }
  return out.sort((a, b) => b.t - a.t);
}

export interface LoadedState {
  state: ReadingState;
  /** Bookmarked pages removed because the issue is now shorter. */
  removed: number[];
}

/** Read this issue's state and fit it to the current page count (saving the fitted state when it changed). */
export function loadReadingState(store: KeyValueStore | null, issueId: string, version: string | null, pageCount: number): LoadedState {
  const raw = readRaw(store, stateKey(issueId)) as Partial<ReadingState> | null;
  const n = Math.max(1, Math.trunc(pageCount));
  const bms = cleanBookmarks(raw?.bms);
  const kept = bms.filter((b) => b.p <= n);
  const removed = bms.filter((b) => b.p > n).map((b) => b.p).sort((a, b) => a - b);
  const lastRaw = Math.trunc(Number(raw?.last));
  const last = Number.isFinite(lastRaw) && lastRaw >= 1 ? Math.min(lastRaw, n) : 1;
  const state: ReadingState = { v: version, last, bms: kept };
  if (raw && (removed.length || last !== lastRaw || raw.v !== version)) writeRaw(store, stateKey(issueId), state);
  return { state, removed };
}

export function saveReadingState(store: KeyValueStore | null, issueId: string, state: ReadingState): void {
  writeRaw(store, stateKey(issueId), state);
}

export function withLast(state: ReadingState, page: number): ReadingState {
  return { ...state, last: Math.max(1, Math.trunc(page)) };
}

export function isBookmarked(state: ReadingState, page: number): boolean {
  return state.bms.some((b) => b.p === page);
}

/** Add (newest first) or remove a bookmark. */
export function toggleBookmark(state: ReadingState, page: number, now = Date.now()): ReadingState {
  if (isBookmarked(state, page)) return { ...state, bms: state.bms.filter((b) => b.p !== page) };
  return { ...state, bms: [{ p: page, t: now }, ...state.bms] };
}

export function removeBookmark(state: ReadingState, page: number): ReadingState {
  return { ...state, bms: state.bms.filter((b) => b.p !== page) };
}

/* ---------- reader choices remembered on the device (view, music, page sound, magnifier, text view) ---------- */

export function readPref<T>(store: KeyValueStore | null, key: string, fallback: T, ok: (v: unknown) => v is T): T {
  const v = readRaw(store, `mag.${key}`);
  return ok(v) ? v : fallback;
}

export function writePref(store: KeyValueStore | null, key: string, value: unknown): void {
  writeRaw(store, `mag.${key}`, value);
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" for the bookmarks list. */
export function ago(t: number, now = Date.now()): string {
  const m = Math.round((now - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}
