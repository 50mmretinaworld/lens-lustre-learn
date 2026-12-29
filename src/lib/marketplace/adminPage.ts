/**
 * Admin → Marketplace: the calls behind its pages (SQL 20261228_8160, 8170, 8180). The database checks the admin role and
 * every value again in each of them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency } from "./money";
import { fullFigureWords, fullPage, type FigureWords, type ShopPage } from "./page";
import type { Figures } from "./shop";

const db = supabase as unknown as SupabaseClient;
async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ── the page and its draft ──
export interface PageVersion { id: number; at: string; note: string | null; by: string | null }
export interface AdminPageState { live: ShopPage; doc: ShopPage; rev: number; version: number; publishedAt: string | null; versions: PageVersion[] }

export async function adminPage(): Promise<AdminPageState> {
  const r = await call<{ live: unknown; draft: unknown; rev: number; version: number; published_at: string | null; versions: PageVersion[] | null }>("admin_mp_page");
  return { live: fullPage(r.live), doc: fullPage(r.draft ?? r.live), rev: Number(r.rev), version: Number(r.version), publishedAt: r.published_at, versions: r.versions ?? [] };
}
/** null = throw the draft away. Answers the draft's new number; another admin's change in between is refused (MP-PAGE-009). */
export const savePage = async (doc: ShopPage | null, rev: number) => Number(await call<number>("admin_mp_page_save", { _doc: doc, _rev: rev }));
export const publishPage = (rev: number) => call<{ rev: number; version: number }>("admin_mp_page_publish", { _rev: rev, _note: null });
export const pageVersion = async (id: number) => fullPage(await call<unknown>("admin_mp_page_version", { _id: id }));

/** How many settings differ from the published page (what "3 changes not published" counts). */
export function countChanges(live: ShopPage, doc: ShopPage): number {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let n = 0;
  for (const k of Object.keys(doc) as (keyof ShopPage)[]) {
    const a = live[k] as unknown, b = doc[k] as unknown;
    if (same(a, b)) continue;
    if (typeof b !== "object" || b === null) { n++; continue; }
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b)]);
    for (const x of keys) if (!same((a as Record<string, unknown>)[x], (b as Record<string, unknown>)[x])) n++;
  }
  return n;
}

/** Rows left empty by the admin are not published (an empty question, rule or word). */
export function tidy(doc: ShopPage): ShopPage {
  const d = structuredClone(doc);
  d.words.faq = d.words.faq.filter(([q, a]) => q.trim() && a.trim());
  d.search.same = d.search.same.filter(([a, b]) => a.trim() && b.trim());
  for (const k of ["std", "ext"] as const) d.lic[k].yes = d.lic[k].yes.filter((x) => x.trim());
  return d;
}

// ── dashboard, search words ──
export interface Dashboard {
  photos: number; photos_oldest: string | null; sellers: number; copies: number; reports: number;
  days: { day: string; n: number; inr: number; usd: number }[];
  best: { id: string; title: string; preview_key: string | null; sold: number }[];
  /** SQL 20261229_8280; money in paise and cents. */
  tiles?: { today: number; today_inr: number; today_usd: number; held_inr: number; held_usd: number; next: string | null; refunds: number; failed: number; late: number };
}
export const dashboard = () => call<Dashboard>("admin_mp_dashboard");
export const searchedWords = async () => (await call<{ word: string; times: number; hits: number }[] | null>("admin_mp_searches")) ?? [];

/** Admin → Search (SQL 20261229_8300). `before`: the same number of days before (null for all time); `sales`: paid after the search. */
export interface SearchReport {
  since: string | null;
  top: { word: string; times: number; before: number | null; sales: number | null }[];
  nothing: { word: string; times: number }[];
  /** The database is older than 8300: the last 30 days only, no trend and no sales. */
  old?: boolean;
}
export type SearchPeriod = 7 | 30 | null;
export async function searchReport(days: SearchPeriod): Promise<SearchReport> {
  try {
    const r = await call<SearchReport>("admin_mp_search_report", { _days: days });
    const n = (v: unknown) => (v == null ? null : Number(v));
    return { since: r?.since ?? null, top: (r?.top ?? []).map((t) => ({ word: t.word, times: Number(t.times), before: n(t.before), sales: n(t.sales) })),
      nothing: (r?.nothing ?? []).map((t) => ({ word: t.word, times: Number(t.times) })) };
  } catch (e) {
    if (!/admin_mp_search_report/.test(e instanceof Error ? e.message : String(e))) throw e;
    const w = await searchedWords();
    return { since: null, old: true,
      top: w.filter((x) => Number(x.hits) > 0).sort((a, b) => Number(b.times) - Number(a.times)).slice(0, 20).map((x) => ({ word: x.word, times: Number(x.times), before: null, sales: null })),
      nothing: w.filter((x) => Number(x.hits) === 0).slice(0, 20).map((x) => ({ word: x.word, times: Number(x.times) })) };
  }
}
/** "up 30%", "down 5%", "same as before", "new" (nothing the time before). */
export function trendWords(times: number, before: number): string {
  if (before <= 0) return "new";
  const pct = Math.round(((times - before) / before) * 100);
  return pct === 0 ? "same as before" : pct > 0 ? `up ${pct}%` : `down ${-pct}%`;
}

// ── photos ──
export interface PhotoPatch { title?: string; description?: string; tags?: string[]; category?: string | null; choice?: boolean; pin?: boolean; hidden?: boolean }
export const editPhoto = (id: string, patch: PhotoPatch) => call<null>("admin_mp_photo_edit", { _id: id, _patch: patch });

/** A photo as it was before a bulk change (SQL 8300); a database before 8300 answers none. */
export interface PhotoWas { id: string; category: string | null; choice: boolean; pin: boolean; status: string }
export type BulkPatch = PhotoPatch | { approve: true } | { reject: string };
export interface BulkResult { done: number; failed: { id: string; why: string }[]; before: PhotoWas[] }
/** admin_mp_photos_bulk takes 200 photos at most: many more go in steps of 200, one after another. */
export const BULK_STEP = 200;
export async function editPhotos(ids: string[], patch: BulkPatch, onStep?: (done: number, all: number) => void): Promise<BulkResult> {
  const out: BulkResult = { done: 0, failed: [], before: [] };
  for (let i = 0; i < ids.length; i += BULK_STEP) {
    const part = ids.slice(i, i + BULK_STEP);
    try {
      const r = await call<{ done: number; failed?: { id: string; why: string }[]; before?: PhotoWas[] }>("admin_mp_photos_bulk", { _ids: part, _patch: patch });
      out.done += Number(r?.done ?? 0); out.failed.push(...(r?.failed ?? [])); out.before.push(...(r?.before ?? []));
    } catch (e) {
      // the rest is not sent: what is done stays done (and can be put back), the rest is marked
      const why = e instanceof Error ? e.message : String(e);
      out.failed.push(...ids.slice(i).map((id) => ({ id, why })));
      break;
    }
    onStep?.(Math.min(ids.length, i + BULK_STEP), ids.length);
  }
  return out;
}
export type UndoKind = "category" | "choice" | "pin" | "hidden";
/** The bulk calls that put photos back as they were: photos with the same earlier value go together. */
export function undoSteps(kind: UndoKind, before: PhotoWas[]): { ids: string[]; patch: PhotoPatch }[] {
  const groups = new Map<string, { ids: string[]; patch: PhotoPatch }>();
  for (const b of before) {
    const patch: PhotoPatch | null = kind === "category" ? { category: b.category ?? null } : kind === "choice" ? { choice: b.choice } : kind === "pin" ? { pin: b.pin }
      : b.status === "live" || b.status === "hidden" ? { hidden: b.status === "hidden" } : null;
    if (!patch) continue;
    const k = JSON.stringify(patch);
    const g = groups.get(k) ?? { ids: [], patch };
    g.ids.push(b.id);
    groups.set(k, g);
  }
  return [...groups.values()];
}

/** The true number of photos of each category, every state but removed (SQL 8300). null = the database cannot say yet. */
export async function categoryCounts(): Promise<Record<string, number> | null> {
  try { return (await call<Record<string, number> | null>("admin_mp_category_counts")) ?? {}; } catch { return null; }
}
/** A category name needs a letter (the database checks the same: an English letter or a letter of another script). */
export const nameHasLetter = (name: string) => /\p{L}/u.test(name);
/** What is wrong with a category name, in the words drawn; null = good. */
export function categoryNameProblem(name: string): string | null {
  if (!name.trim()) return "Give it a name.";
  if (!nameHasLetter(name)) return "A name needs letters.";
  return null;
}
export const askPrice = (photo: string, p: { std: number | null; ext: number | null; stdUsd: number | null; extUsd: number | null }, note: string) =>
  call<string>("admin_mp_price_ask", { _photo: photo, _std: p.std, _ext: p.ext, _std_usd: p.stdUsd, _ext_usd: p.extUsd, _note: note.trim() || null });

export interface FiguresState extends Figures { log: { at: string; by: string | null; old: Figures; new: Figures }[] }
export const photoFigures = (photo: string) => call<FiguresState>("admin_mp_figures", { _photo: photo });
export const setFigures = (photo: string, f: Figures, salesAreReal: boolean) =>
  call<null>("admin_mp_figures_set", { _photo: photo, _score: f.score, _sold: f.reported_sold, _real: salesAreReal });

/** The words around the figures (the pencil). Live at once for the whole shop. Without words it only reads them. */
export const figureWords = async (words: Partial<FigureWords> = {}) => fullFigureWords(await call<unknown>("admin_mp_figure_words", { _words: words }));

// ── sales made outside the site ──
export interface PastSale { id: string; photo_id: string; title: string; preview_key: string | null; buyer: string; sold_on: string; currency: Currency; amount_minor: number; bill_no: string; removed: boolean }
export const pastSales = async () => (await call<PastSale[] | null>("admin_mp_past_sales")) ?? [];
export const addPastSale = (s: { photo: string; buyer: string; soldOn: string; currency: Currency; amountMinor: number; bill: string }) =>
  call<string>("admin_mp_past_sale_add", { _photo: s.photo, _buyer: s.buyer, _sold_on: s.soldOn, _currency: s.currency, _amount_minor: s.amountMinor, _bill: s.bill });
export const removePastSale = (id: string) => call<null>("admin_mp_past_sale_remove", { _id: id });
export const mailBuyer = (order: string) => call<boolean>("admin_mp_order_mail", { _order: order });

// ── photographers, collections ──
export interface SellerTerms { star?: boolean; cover?: string; own_commission?: number | null; own_limit?: number | null }
export const setSeller = (user: string, patch: SellerTerms) => call<null>("admin_mp_seller_set", { _user: user, _patch: patch });
export const orderCollections = (ids: string[]) => call<null>("admin_mp_collections_order", { _ids: ids });
/** Views (the page views of its photos; null before SQL 8340) and licences sold of each collection (SQL 8300). {} when it cannot say. */
export async function collectionStats(): Promise<Record<string, { views: number | null; sold: number }>> {
  try {
    const r = (await call<Record<string, { views: number | null; sold: number }> | null>("admin_mp_collection_stats")) ?? {};
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { views: v?.views == null ? null : Number(v.views), sold: Number(v?.sold ?? 0) }]));
  } catch { return {}; }
}
