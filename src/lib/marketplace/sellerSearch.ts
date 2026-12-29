/**
 * Admin → Marketplace → Photographers: ONE search over every tab (design approved by the Owner, 29 Dec 2026,
 * photographer-search.html). Everything here is plain arithmetic on the rows of admin_mp_sellers(null), so the page
 * and its tests use the same rules:
 *
 *   search      every typed word must be found in some field; a close spelling counts only when nothing fits exactly
 *   filters     the chips (ID not checked, old agreement …) and three numbers (on sale, sold, commission)
 *   tabs        Waiting, Approved, Turned down, Suspended, All: each shows how many of the found people are in it
 *   twins       two accounts with the same legal name or PAN ending (checklist 65)
 *   bank name   the Wallet bank account holder against the legal name (checklist 31)
 */
import type { AdminSellerRow, SellerStatus } from "./api";

export type TabKey = SellerStatus | "all";
export const TABS: readonly (readonly [TabKey, string])[] = [["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Turned down"], ["suspended", "Suspended"], ["all", "All"]];
export const TAB_NAME = Object.fromEntries(TABS) as Record<TabKey, string>;

export type FieldKey = "name" | "handle" | "legal" | "pan" | "agr" | "work" | "note";
export const FIELD: Record<FieldKey, string> = { name: "Name", handle: "Handle", legal: "Legal name", pan: "PAN ending", agr: "Agreement", work: "Work", note: "Note" };
const FIELDS = Object.keys(FIELD) as FieldKey[];

export type FilterKey = "live" | "sold" | "kyc" | "old" | "own" | "star" | "week" | "month";
export const FILTERS: readonly (readonly [FilterKey, string])[] = [
  ["live", "Has photos on sale"], ["sold", "Sold something"], ["kyc", "ID and bank not checked"], ["old", "Old agreement"],
  ["own", "Own commission set"], ["star", "Starred"], ["week", "Applied in 7 days"], ["month", "Applied in 30 days"],
];
export const FILTER_NAME = Object.fromEntries(FILTERS) as Record<FilterKey, string>;
/** Other words that find a filter in the suggestions ("bank" → ID and bank not checked). */
const FILTER_WORDS: Record<FilterKey, string> = {
  live: "on sale listed", sold: "sold selling earning", kyc: "id bank kyc check unchecked", old: "agreement outdated version",
  own: "commission special", star: "star first favourite", week: "new week recent", month: "new month recent",
};

export type SortKey = "best" | "new" | "old" | "sold" | "live" | "az";
export const SORTS: readonly (readonly [SortKey, string])[] = [
  ["best", "Best match"], ["new", "Newest application"], ["old", "Oldest application"], ["sold", "Most sold"], ["live", "Most photos on sale"], ["az", "Name A to Z"],
];

export type MinKey = "live" | "sold" | "com";
export type Mins = Partial<Record<MinKey, number>>;
export const MIN_NAME: Record<MinKey, (v: number) => string> = {
  live: (v) => `${v} or more on sale`, sold: (v) => `${v} or more sold`, com: (v) => `Commission ${v}% or less`,
};

export interface SearchState { q: string; f: FilterKey[]; min: Mins; only: FieldKey | null; tab: TabKey; sort: SortKey }
export const EMPTY: SearchState = { q: "", f: [], min: {}, only: null, tab: "approved", sort: "best" };

/** What the rules need besides the rows: the agreement of today, the normal commission, and now. */
export interface Ctx { agreement: string | null; commission: number; now: number }

/** [start, length, close spelling] of one hit inside a field's text. */
export type Hit = readonly [number, number, boolean];
export type Hits = Partial<Record<FieldKey, Hit[]>>;
export interface Match { r: AdminSellerRow; score: number; hits: Hits }

const DAY = 86_400_000;
export const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const words = (q: string) => norm(q).split(/[\s,]+/).filter(Boolean);
export const daysAgo = (iso: string | null, now: number) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : Infinity);

export function fieldText(r: AdminSellerRow, k: FieldKey): string {
  switch (k) {
    case "name": return r.full_name ?? "";
    case "handle": return r.handle ? `@${r.handle}` : "";
    case "legal": return r.legal_name ?? "";
    case "pan": return r.pan_last4 ?? "";
    case "agr": return r.agreement_version ?? "";
    case "work": return r.about_work ?? "";
    case "note": return r.admin_note ?? "";
  }
}

export function filterTest(k: FilterKey, r: AdminSellerRow, c: Ctx): boolean {
  switch (k) {
    case "live": return r.photos_live > 0;
    case "sold": return r.sold > 0;
    case "kyc": return !r.kyc_checked;
    case "old": return r.agreement_version !== c.agreement;
    case "own": return r.own_commission != null;
    case "star": return r.star;
    case "week": return daysAgo(r.applied_at, c.now) <= 7;
    case "month": return daysAgo(r.applied_at, c.now) <= 30;
  }
}

/** Damerau–Levenshtein distance, stopping early when it cannot be `max` or less (9 = too far). */
export function far(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** A word of the text spelled close to `w` (1 letter off from 4 letters, 2 from 7), or its start. */
export function close(w: string, t: string): { f: number; i: number; n: number } | null {
  const m = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0;
  if (!m) return null;
  let best: { f: number; i: number; n: number } | null = null;
  for (const x of t.matchAll(/[a-z0-9]+/g)) {
    for (const n of [x[0], x[0].slice(0, w.length)]) {
      if (n.length < 3) continue;
      const f = far(w, n, m);
      if (f <= m && (!best || f < best.f)) best = { f, i: x.index ?? 0, n: x[0].length };
    }
  }
  return best;
}

const fieldsFor = (w: string, only: FieldKey | null): FieldKey[] => (only ? [only] : w[0] === "@" ? ["handle"] : FIELDS);

/** How well one row fits every word; null = a word is found nowhere. */
export function test(r: AdminSellerRow, ws: string[], loose: boolean, only: FieldKey | null = null): Match | null {
  let score = 0;
  const hits: Hits = {};
  for (const w of ws) {
    let top = 0;
    for (const k of fieldsFor(w, only)) {
      const t = norm(fieldText(r, k)), i = t.indexOf(w);
      let s = 0, h: Hit | null = null;
      if (i >= 0) {
        const start = i === 0 || /[^a-z0-9]/.test(t[i - 1]);
        s = (start ? 80 : 45) + (k === "name" ? 25 : k === "handle" || k === "legal" ? 12 : 0) + (t.length === w.length ? 20 : 0);
        h = [i, w.length, false];
      } else if (loose) {
        const c = close(w, t);
        if (c) { s = 30 - c.f * 8 + (k === "name" ? 6 : 0); h = [c.i, c.n, true]; }
      }
      if (h) { (hits[k] ??= []).push(h); top = Math.max(top, s); }
    }
    if (!top) return null;
    score += top;
  }
  return { r, score, hits };
}

/** Every row that fits the words; close spellings only when no row fits exactly (`loose`). */
export function find(rows: AdminSellerRow[], q: string, only: FieldKey | null = null): { m: Match[]; loose: boolean } {
  const ws = words(q);
  if (!ws.length) return { m: rows.map((r) => ({ r, score: 0, hits: {} })), loose: false };
  let m = rows.map((r) => test(r, ws, false, only)).filter((x): x is Match => !!x), loose = false;
  if (!m.length) { m = rows.map((r) => test(r, ws, true, only)).filter((x): x is Match => !!x); loose = m.length > 0; }
  return { m, loose };
}

export const inTab = (r: AdminSellerRow, t: TabKey) => t === "all" || r.status === t;

/** The filters and numbers of the search, one filter left out (`skip`) to count what it would add. */
export function passes(r: AdminSellerRow, st: Pick<SearchState, "f" | "min">, c: Ctx, skip?: FilterKey): boolean {
  return st.f.every((k) => k === skip || filterTest(k, r, c))
    && (!st.min.live || r.photos_live >= st.min.live)
    && (!st.min.sold || r.sold >= st.min.sold)
    && (st.min.com == null || (r.own_commission ?? c.commission) <= st.min.com);
}

const time = (s: string | null) => (s ? Date.parse(s) : 0);
const byName = (a: Match, b: Match) => (a.r.full_name ?? "").localeCompare(b.r.full_name ?? "");
export const ORDER: Record<SortKey, (a: Match, b: Match) => number> = {
  best: (a, b) => b.score - a.score || Number(b.r.star) - Number(a.r.star) || time(b.r.applied_at) - time(a.r.applied_at),
  new: (a, b) => time(b.r.applied_at) - time(a.r.applied_at),
  old: (a, b) => time(a.r.applied_at) - time(b.r.applied_at),
  sold: (a, b) => b.r.sold - a.r.sold,
  live: (a, b) => b.r.photos_live - a.r.photos_live,
  az: byName,
};

export const isActive = (st: Pick<SearchState, "q" | "f" | "min">) => !!(words(st.q).length || st.f.length || Object.keys(st.min).length);

export interface View {
  on: boolean;
  loose: boolean;
  /** found and passing every filter, all tabs */
  ok: Match[];
  /** what the open tab shows, in order */
  here: Match[];
  /** everybody in the open tab */
  total: number;
  tabs: Record<TabKey, number>;
  chips: Record<FilterKey, number>;
}

export function view(rows: AdminSellerRow[], st: SearchState, c: Ctx): View {
  const { m, loose } = find(rows, st.q, st.only);
  const ok = m.filter((x) => passes(x.r, st, c));
  const here = ok.filter((x) => inTab(x.r, st.tab)).sort((a, b) => ORDER[st.sort](a, b) || byName(a, b));
  const tabs = Object.fromEntries(TABS.map(([k]) => [k, ok.filter((x) => inTab(x.r, k)).length])) as Record<TabKey, number>;
  const chips = Object.fromEntries(FILTERS.map(([k]) => [k, m.filter((x) => inTab(x.r, st.tab) && passes(x.r, st, c, k) && filterTest(k, x.r, c)).length])) as Record<FilterKey, number>;
  return { on: isActive(st), loose, ok, here, total: rows.filter((r) => inTab(r, st.tab)).length, tabs, chips };
}

/** Nobody in the open tab: where they are instead, and what each filter left out would bring back. */
export function nothingHere(rows: AdminSellerRow[], st: SearchState, c: Ctx) {
  const { m } = find(rows, st.q, st.only);
  const ok = m.filter((x) => passes(x.r, st, c));
  const other = TABS.filter(([k]) => k !== "all" && k !== st.tab).map(([k, l]) => ({ tab: k, label: l, n: ok.filter((x) => inTab(x.r, k)).length })).filter((x) => x.n);
  const less = st.f.map((k) => ({ key: k, label: FILTER_NAME[k], n: m.filter((x) => inTab(x.r, st.tab) && passes(x.r, st, c, k)).length })).filter((x) => x.n);
  return { other, less };
}

/** The text of a field cut into plain and marked pieces. */
export function pieces(text: string, hits: Hit[] | undefined): { t: string; mark: 0 | 1 | 2 }[] {
  const hs = (hits ?? []).slice().sort((a, b) => a[0] - b[0]);
  const out: { t: string; mark: 0 | 1 | 2 }[] = [];
  let p = 0;
  for (const [i, n, near] of hs) {
    if (i < p) continue;
    if (i > p) out.push({ t: text.slice(p, i), mark: 0 });
    out.push({ t: text.slice(i, i + n), mark: near ? 2 : 1 });
    p = i + n;
  }
  if (p < text.length) out.push({ t: text.slice(p), mark: 0 });
  return out;
}

// ── suggestions under the search bar ──
export type Option =
  | { kind: "person"; x: Match; sub: FieldKey }
  | { kind: "recent"; text: string; n: number }
  | { kind: "only"; field: FieldKey; n: number }
  | { kind: "filter"; key: FilterKey; n: number };
export interface Suggestions { left: { title: string; options: Option[] } | null; right: { title: string; options: Option[] }[] }

export function suggest(rows: AdminSellerRow[], st: SearchState, c: Ctx, recent: string[]): Suggestions {
  const w = words(st.q);
  let left: Suggestions["left"] = null;
  const right: Suggestions["right"] = [];
  if (w.length) {
    const { m, loose } = find(rows, st.q, st.only);
    const p = m.filter((x) => passes(x.r, st, c)).sort(ORDER.best).slice(0, 5);
    left = p.length
      ? { title: loose ? "Did you mean" : "Photographers", options: p.map((x) => ({ kind: "person", x, sub: (["handle", "legal", "pan", "agr", "work", "note"] as FieldKey[]).find((k) => x.hits[k] && !x.hits.name) ?? "handle" })) }
      : { title: "No photographer fits", options: [] };
    if (!st.only && !loose) {
      const by = FIELDS.map((k) => ({ kind: "only" as const, field: k, n: m.filter((x) => x.hits[k]).length })).filter((x) => x.n);
      if (by.length) right.push({ title: "Look only in", options: by.slice(0, 4) });
    }
  } else if (recent.length) {
    left = { title: "Recent searches", options: recent.slice(0, 5).map((t) => ({ kind: "recent", text: t, n: find(rows, t).m.length })) };
  }
  const fs = FILTERS.filter(([k, l]) => !st.f.includes(k) && (!w.length || w.some((x) => x.length > 1 && `${norm(l)} ${FILTER_WORDS[k]}`.split(" ").some((y) => y.startsWith(x)))));
  if (fs.length) right.push({ title: "Filters", options: fs.slice(0, w.length ? 4 : 6).map(([k]) => ({ kind: "filter", key: k, n: rows.filter((r) => filterTest(k, r, c)).length })) });
  return { left, right };
}

// ── two accounts, one person? (checklist 65) ──
const nameKey = (s: string | null) => norm(s ?? "").replace(/[^a-z0-9]+/g, " ").trim();
export interface Twin { other: AdminSellerRow; legal: boolean; pan: boolean }

/** For each photographer: the other accounts with the same legal name or the same PAN ending. */
export function twins(rows: AdminSellerRow[]): Map<string, Twin[]> {
  const out = new Map<string, Twin[]>();
  const by = new Map<string, AdminSellerRow[]>();
  const add = (k: string, r: AdminSellerRow) => { const l = by.get(k); if (l) l.push(r); else by.set(k, [r]); };
  for (const r of rows) {
    const n = nameKey(r.legal_name);
    if (n) add(`n:${n}`, r);
    if (r.pan_last4) add(`p:${r.pan_last4.toUpperCase()}`, r);
  }
  for (const r of rows) {
    const seen = new Map<string, Twin>();
    for (const [k, legal] of [[`n:${nameKey(r.legal_name)}`, true], [`p:${(r.pan_last4 ?? "").toUpperCase()}`, false]] as const) {
      for (const o of by.get(k) ?? []) {
        if (o.user_id === r.user_id) continue;
        const t = seen.get(o.user_id) ?? { other: o, legal: false, pan: false };
        if (legal) t.legal = true; else t.pan = true;
        seen.set(o.user_id, t);
      }
    }
    if (seen.size) out.set(r.user_id, [...seen.values()]);
  }
  return out;
}
export const twinWords = (t: Twin) => (t.legal && t.pan ? "Same legal name and PAN ending as" : t.legal ? "Same legal name as" : "Same PAN ending as");
/** The search that puts both accounts side by side (Compare). */
export const compareSearch = (r: AdminSellerRow, t: Twin): SearchState => ({
  ...EMPTY, q: t.legal ? r.legal_name : r.pan_last4, only: t.legal ? "legal" : "pan", tab: "all",
});

// ── the Wallet bank name against the legal name (checklist 31) ──
const HONOUR = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "sri", "smt", "kumari"]);
/** "MIRA PAUL" and "Mira  Paul" are the same name; so is "Paul Mira". Titles (Mr, Smt …) do not count. */
export function sameName(legal: string | null, bank: string | null): "same" | "differ" | "none" {
  if (!bank || !bank.trim()) return "none";
  const w = (s: string) => nameKey(s).split(" ").filter((x) => x && !HONOUR.has(x)).sort().join(" ");
  return w(legal ?? "") === w(bank) && w(bank) !== "" ? "same" : "differ";
}

// ── money of one photographer (checklist 32) ──
const rupees = (p: number) => `₹${Math.round(p / 100).toLocaleString("en-IN")}`;
const dollars = (c: number) => `$${(c / 100).toLocaleString("en-US", { maximumFractionDigits: c % 100 ? 2 : 0, minimumFractionDigits: c % 100 ? 2 : 0 })}`;
/** "₹9,400" · "$12" · "₹9,400 + $12" · "₹0". */
export function moneyText(inr: number, usd: number): string {
  const parts = [inr ? rupees(inr) : "", usd ? dollars(usd) : ""].filter(Boolean);
  return parts.length ? parts.join(" + ") : "₹0";
}

/** Where a count of the row leads: Photos or Orders, for this photographer only (checklist 32). */
export function countLinks(r: AdminSellerRow) {
  const id = `seller=${encodeURIComponent(r.user_id)}`;
  return {
    live: `/admin/mp_photos?${id}&who=${encodeURIComponent(r.full_name ?? "")}&state=live`,
    sold: `/admin/mp_orders?${id}&dates=all`,
    earned: `/admin/mp_orders?${id}&dates=all&tab=paid`,
    held: `/admin/mp_orders?${id}&dates=all&tab=paid&held=1`,
  };
}

// ── kept in this browser ──
export interface Saved { n: string; s: Omit<SearchState, "sort"> }
export const DEFAULT_SAVED: Saved[] = [
  { n: "New and not checked", s: { q: "", f: ["kyc", "month"], min: {}, only: null, tab: "pending" } },
  { n: "Must accept again", s: { q: "", f: ["old"], min: {}, only: null, tab: "approved" } },
];
const KEY = "mp-people-";
export function recall<T>(k: "recent" | "saved", d: T): T {
  try { const v = localStorage.getItem(KEY + k); return v ? (JSON.parse(v) as T) ?? d : d; } catch { return d; }
}
export function keep(k: "recent" | "saved", v: unknown) {
  try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* private window: kept for this visit only */ }
}
/** The newest search first, the same words only once, six at most. */
export function remembered(recent: string[], q: string): string[] {
  const t = q.trim();
  if (t.length < 2) return recent;
  return [t, ...recent.filter((x) => norm(x) !== norm(t))].slice(0, 6);
}
/** The name a new saved search starts with: the words, then the filters. */
export const saveName = (st: SearchState) => [st.q.trim(), ...st.f.map((k) => FILTER_NAME[k])].filter(Boolean).join(", ").slice(0, 40);
