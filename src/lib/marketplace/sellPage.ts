/**
 * "Sell your photos" (drawing s-sell, Owner 29 Dec 2026, SQL 20261229_8340): the photographer's own numbers, the money
 * strip, messages from the team and the My photos tools (search, state, order, many at once).
 *
 *   numbers   mp_my_photo_stats — views, hearts, sold, share earned (₹ and $ apart), views of the last 5 weeks.
 *             Real numbers: only this page shows them, never the shop.
 *   views     mp_photo_seen — the photo page counts one view; this browser asks at most once a day per photo.
 *   messages  mp_my_team_news — price questions, turned down, removed, taken out, new seller agreements.
 * Everything else here is plain work on lists the page already has.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { CURRENCIES, formatMinor, formatPrice, licencePrice, type Currency, type PricePairs } from "./money";
import type { Sale } from "./orders";
import { saleOf, type MyPhoto, type PhotoDetails, type PhotoStatus } from "./photos";

const db = supabase as unknown as SupabaseClient;
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

/* ── numbers per photo ─────────────────────────────────────────────────────────────────────────────────────────── */

export interface PhotoStats { views: number; hearts: number; sold: number; earned: Record<Currency, number>; weeks: number[] }

export async function myPhotoStats(): Promise<Map<string, PhotoStats>> {
  const { data, error } = await db.rpc("mp_my_photo_stats");
  fail(error);
  const out = new Map<string, PhotoStats>();
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    out.set(String(r.photo_id), {
      views: Number(r.views ?? 0), hearts: Number(r.hearts ?? 0), sold: Number(r.sold ?? 0),
      earned: { inr: Number(r.earned_inr ?? 0), usd: Number(r.earned_usd ?? 0) },
      weeks: Array.isArray(r.weeks) ? (r.weeks as unknown[]).map(Number) : [],
    });
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** "412 views, 18 hearts, 6 sold, ₹1,420 earned". ₹ and $ are never added: "₹1,420 and $12 earned". */
export function statsLine(s: PhotoStats, prices: PricePairs): string {
  const curs = CURRENCIES.filter((c) => s.earned[c] > 0);
  const shown = curs.length ? curs : [licencePrice(prices, "inr", "standard") == null && licencePrice(prices, "usd", "standard") != null ? "usd" as const : "inr" as const];
  return `${plural(s.views, "view", "views")}, ${plural(s.hearts, "heart", "hearts")}, ${s.sold.toLocaleString("en-IN")} sold, ${shown.map((c) => formatMinor(s.earned[c], c)).join(" and ")} earned`;
}

/** Shown for photos that were ever on sale, and for any photo that has a number. */
export const hasStats = (status: PhotoStatus, s: PhotoStats | undefined) =>
  !!s && (status === "live" || status === "hidden" || s.views + s.hearts + s.sold > 0);

/* ── views ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

const SEEN = "mp-seen-v1";
const today = (now: number) => new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);   // the day in India, as the database counts

/** The photo page opened: one view for this photo today, from this browser at most once. The database skips the
 *  photographer and admins. A failure costs nothing but one view. */
export async function countView(photoId: string, now = Date.now(), store: Pick<Storage, "getItem" | "setItem"> | null = safeStore()): Promise<boolean> {
  const day = today(now);
  let seen: Record<string, string> = {};
  try { seen = JSON.parse(store?.getItem(SEEN) ?? "{}") as Record<string, string>; } catch { seen = {}; }
  if (seen[photoId] === day) return false;
  // keep only today's marks, so the list never grows
  const kept = Object.fromEntries(Object.entries(seen).filter(([, d]) => d === day));
  kept[photoId] = day;
  try { store?.setItem(SEEN, JSON.stringify(kept)); } catch { /* private window: counted anyway */ }
  const { error } = await db.rpc("mp_photo_seen", { _id: photoId });
  return !error;
}

function safeStore(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

/* ── the money strip ───────────────────────────────────────────────────────────────────────────────────────────── */

export interface MoneyStripData {
  held: Partial<Record<Currency, number>>;
  /** The next day held money becomes free, and how much of it (each currency apart). */
  next: { day: string; amount: Partial<Record<Currency, number>> } | null;
  sent: Partial<Record<Currency, number>>;
  sold: number;
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA");   // yyyy-mm-dd on this device

export function moneyStrip(sales: Sale[]): MoneyStripData {
  const held: Partial<Record<Currency, number>> = {}, sent: Partial<Record<Currency, number>> = {};
  let next: MoneyStripData["next"] = null;
  const paid = sales.filter((s) => s.status === "paid");
  for (const s of paid) held[s.currency] = (held[s.currency] ?? 0) + s.photographer_minor;
  for (const s of sales) if (s.status === "released") sent[s.currency] = (sent[s.currency] ?? 0) + s.photographer_minor;
  const days = paid.filter((s) => s.hold_until).map((s) => dayOf(s.hold_until)).sort();
  if (days.length) {
    const amount: Partial<Record<Currency, number>> = {};
    for (const s of paid) if (s.hold_until && dayOf(s.hold_until) === days[0]) amount[s.currency] = (amount[s.currency] ?? 0) + s.photographer_minor;
    next = { day: days[0], amount };
  }
  return { held, next, sent, sold: sales.filter((s) => s.status === "paid" || s.status === "released").length };
}

/** "₹2,150" · "₹2,150 · $12" — rupees and dollars side by side, never added. Nothing = "₹0". */
export function moneyText(t: Partial<Record<Currency, number>>): string {
  const parts = CURRENCIES.filter((c) => (t[c] ?? 0) > 0).map((c) => formatMinor(t[c]!, c));
  return parts.length ? parts.join(" · ") : formatMinor(0, "inr");
}

/** "4 Jan" */
export const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** "held, ₹480 free on 4 Jan" */
export function heldLine(m: MoneyStripData): string {
  return m.next ? `held, ${moneyText(m.next.amount)} free on ${shortDay(m.next.day)}` : "held";
}

/* ── messages from the team ────────────────────────────────────────────────────────────────────────────────────── */

export type NewsKind = "price_asked" | "turned_down" | "removed" | "hidden" | "agreement";
export interface TeamNews {
  at: string; kind: NewsKind; photo_id: string | null; title: string | null; note: string | null; state: string | null;
  ask_id: string | null; ask: { asked: (number | null)[]; was: (number | null)[] } | null;
}

export async function myTeamNews(): Promise<TeamNews[]> {
  const { data, error } = await db.rpc("mp_my_team_news");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const a = r.ask as { asked?: unknown[]; was?: unknown[] } | null;
    const nums = (l?: unknown[]) => (Array.isArray(l) ? l.map((x) => (x == null ? null : Number(x))) : []);
    return { ...(r as unknown as TeamNews), ask: a ? { asked: nums(a.asked), was: nums(a.was) } : null };
  });
}

const pairs = (l: (number | null)[]): PricePairs => ({ price_std: l[0] ?? null, price_ext: l[1] ?? null, price_std_usd: l[2] ?? null, price_ext_usd: l[3] ?? null });

/** "We ask for ₹799 in place of ₹1,499." — the Standard price, each currency the question has. */
function askWords(n: TeamNews): string {
  if (!n.ask) return "";
  const asked = pairs(n.ask.asked), was = pairs(n.ask.was);
  const parts = CURRENCIES.flatMap((c) => {
    const a = licencePrice(asked, c, "standard"), w = licencePrice(was, c, "standard");
    if (a == null) return [];
    return [w != null && w !== a ? `${formatPrice(a, c)} in place of ${formatPrice(w, c)}` : formatPrice(a, c)];
  });
  const open = n.state === "open";
  const head = `${open ? "We ask" : "We asked"} for ${parts.join(", ")}.`;
  return n.state === "yes" ? `${head} You said yes.` : n.state === "no" ? `${head} You kept your price.` : head;
}

/** The two lines of a message, as drawn: "Desert wind: another price asked" / "29 Dec. We ask for ₹799 in place of ₹1,499."
 *  onSale: the photo is in the shop now, so an older "taken out" or "turned down" says that it is over. */
export function newsWords(n: TeamNews, onSale = false): { head: string; line: string } {
  const day = new Date(n.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const t = n.title ?? "A photo";
  const say = (s: string | null | undefined) => (s ? `${day}. ${s}` : `${day}.`);
  const over = [n.note, onSale ? "It is on sale now." : null].filter(Boolean).join(" ");
  switch (n.kind) {
    case "price_asked": return { head: `${t}: another price asked`, line: say(askWords(n)) };
    case "turned_down": return { head: `${t}: turned down`, line: say(over) };
    case "removed": return { head: `${t}: removed`, line: say(n.note) };
    case "hidden": return { head: `${t}: taken out of the shop`, line: say(over) };
    default: return {
      head: "The agreement changed",
      line: say(n.state === "accepted" ? "You accepted it." : n.state === "open" ? "Please read and accept it." : "A newer one followed."),
    };
  }
}

/* ── My photos: search, state, order ───────────────────────────────────────────────────────────────────────────── */

export type StateTab = "all" | "live" | "sold_out" | "hidden" | "review" | "rejected";
export const TAB_WORDS: Record<StateTab, string> = { all: "All", live: "On sale", sold_out: "Sold out", hidden: "Hidden", review: "In review", rejected: "Turned down" };
const TAB_OF: Partial<Record<PhotoStatus, StateTab>> = { live: "live", hidden: "hidden", review: "review", queued: "review", processing: "review", uploading: "review", rejected: "rejected" };
export const tabOf = (p: Pick<MyPhoto, "status" | "sale">): StateTab | null => (saleOf(p) === "sold_out" ? "sold_out" : TAB_OF[p.status] ?? null);

export type SortKey = "best" | "views" | "new" | "old";
export const SORT_WORDS: Record<SortKey, string> = { best: "Best selling", views: "Most viewed", new: "Newest", old: "Oldest" };

export function tabCounts(photos: MyPhoto[]): Record<StateTab, number> {
  const c: Record<StateTab, number> = { all: photos.length, live: 0, sold_out: 0, hidden: 0, review: 0, rejected: 0 };
  for (const p of photos) { const t = tabOf(p); if (t) c[t] += 1; }
  return c;
}

/** The photos to show: in the tab, matching the words (title or tags), in the chosen order. */
export function pickPhotos(photos: MyPhoto[], o: { q: string; tab: StateTab; sort: SortKey; stats: Map<string, PhotoStats> }): MyPhoto[] {
  const words = o.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = photos.filter((p) => (o.tab === "all" || tabOf(p) === o.tab)
    && words.every((w) => p.title.toLowerCase().includes(w) || p.tags.some((t) => t.includes(w))));
  const st = (p: MyPhoto) => o.stats.get(p.id);
  const time = (p: MyPhoto) => Date.parse(p.created_at) || 0;
  const by: Record<SortKey, (a: MyPhoto, b: MyPhoto) => number> = {
    best: (a, b) => (st(b)?.sold ?? 0) - (st(a)?.sold ?? 0) || (st(b)?.views ?? 0) - (st(a)?.views ?? 0) || time(b) - time(a),
    views: (a, b) => (st(b)?.views ?? 0) - (st(a)?.views ?? 0) || time(b) - time(a),
    new: (a, b) => time(b) - time(a),
    old: (a, b) => time(a) - time(b),
  };
  return [...list].sort(by[o.sort]);
}

/* ── many photos at once ───────────────────────────────────────────────────────────────────────────────────────── */

/** The details of a photo as mp_photo_update takes them. */
export const detailsOf = (p: MyPhoto): PhotoDetails => ({
  title: p.title, description: p.description, tags: p.tags, price_std: p.price_std, price_ext: p.price_ext,
  price_std_usd: p.price_std_usd, price_ext_usd: p.price_ext_usd, model_release: p.model_release, property_release: p.property_release,
});

/** Tags after "add these" and "take these away" (the database cleans them again, 20 at most). */
export function changeTags(tags: string[], add: string[], take: string[]): string[] {
  const gone = new Set(take);
  return [...new Set([...tags.filter((t) => !gone.has(t)), ...add.filter((t) => !gone.has(t))])].slice(0, 20);
}

/** Can a photo in this state be edited (same list as mp_photo_update)? */
export const canEdit = (s: PhotoStatus) => s === "review" || s === "rejected" || s === "live" || s === "hidden";

/* ── On sale, Sold out, Hidden (drawing "Sold photos: what changes", parts 2 and 3; SQL 20261230_8380) ─────────────── */

/** A photo with a licence that was not refunded can never be deleted. */
export const isSold = (p: Pick<MyPhoto, "sale">) => (p.sale?.sold ?? 0) > 0;
const its = (n: number) => (n === 1 ? "Its buyer keeps it." : `Its ${n} buyers keep it.`);

/** The line under a photo that is or was on sale; null when the database does not say yet (before 8380) or it is not that far. */
export function saleLine(p: Pick<MyPhoto, "status" | "sale">): string | null {
  const s = p.sale, state = saleOf(p);
  if (!s || !state) return null;
  if (state === "sold_out") return `People see it with a Sold out mark. Nobody can buy it.${s.sold ? ` ${its(s.sold)}` : ""}`;
  if (state === "hidden") {
    if (s.by === "team") return `Our team took it out of the shop.${s.note ? ` Reason: ${s.note}` : ""}${s.sold ? ` ${its(s.sold)}` : ""}`;
    return s.sold ? `Not in the shop. Only its ${s.sold === 1 ? "buyer" : `${s.sold} buyers`} can still open it.` : "Not in the shop. Not sold yet, so you can delete it.";
  }
  return s.sold ? `Sold ${s.sold === 1 ? "once" : `${s.sold} times`}. It cannot be deleted: its ${s.sold === 1 ? "buyer keeps" : "buyers keep"} it.` : "Not sold yet, so you can delete it.";
}

/** May the photographer change the choice? Not of a photo our team hid. */
export const mayChoose = (p: Pick<MyPhoto, "status" | "sale">) => !!p.sale && saleOf(p) !== null && !(p.status === "hidden" && p.sale.by !== "seller");

/** "1st", "2nd", "10th", "22nd". */
export function nth(n: number): string {
  const d = n % 10, t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? "th" : d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`;
}
/** "Stop selling after": the typed number; null = no limit, "bad" = not a number from 1 to 100000. */
export function limitOf(text: string): number | null | "bad" {
  const t = text.trim();
  if (!t) return null;
  return /^\d{1,6}$/.test(t) && Number(t) >= 1 && Number(t) <= 100_000 ? Number(t) : "bad";
}
/** The line under the number: "6 are sold. After the 10th sale it shows Sold out by itself." */
export function limitLine(sold: number, limit: number | null | "bad"): string {
  if (limit === "bad") return "Write a number from 1 to 100000, or leave it empty.";
  const head = sold === 0 ? "None is sold yet." : sold === 1 ? "1 is sold." : `${sold} are sold.`;
  return limit === null ? head : limit <= sold ? `${head} With this number it shows Sold out now.` : `${head} After the ${nth(limit)} sale it shows Sold out by itself.`;
}

/** Runs one change per photo, one after the other; one that fails does not stop the others. */
export async function eachPhoto<T>(items: T[], run: (x: T) => Promise<unknown>): Promise<{ done: number; failed: { item: T; why: string }[] }> {
  let done = 0;
  const failed: { item: T; why: string }[] = [];
  for (const x of items) {
    try { await run(x); done += 1; } catch (e) { failed.push({ item: x, why: e instanceof Error ? e.message : String(e) }); }
  }
  return { done, failed };
}
