/**
 * Photo Marketplace step 3 — the shop, read only (SQL 20261224_8020).
 *
 * Every read goes through an mp_shop_* function: only live photos of approved sellers in good standing, only the
 * WATERMARKED preview. A closed shop answers MP-SHOP-001 → `ShopClosedError` (the page shows "not open yet").
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { numOrNull, type Currency, type PricePairs } from "./money";
import { asCardData, type CardData } from "./cardView";
import { rememberSearch } from "./searchTrail";

type Rpc = (fn: string, a?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const rpc: Rpc = (fn, a) => (supabase.rpc as unknown as Rpc)(fn, a);

export class ShopClosedError extends Error {
  constructor() {
    super("The marketplace is not open yet.");
    this.name = "ShopClosedError";
  }
}

function fail(error: { message: string } | null): void {
  if (!error) return;
  if (/^MP-SHOP-001\b/.test(error.message)) throw new ShopClosedError();
  throw new Error(error.message);
}

export type ShopSort = "new" | "loved" | "price_low" | "price_high";
export const SORT_WORDS: Record<ShopSort, string> = { new: "Newest", loved: "Most loved", price_low: "Price: low to high", price_high: "Price: high to low" };
export const PAGE_SIZE = 24;

export type ShopShape = "landscape" | "portrait" | "square" | "panorama";
export const SHAPE_WORDS: Record<ShopShape, string> = { landscape: "Landscape", portrait: "Portrait", square: "Square", panorama: "Panorama" };

/** The 12 main colours (SQL 20261226_8120; found by tools/market-preview/colours.mjs). `swatch` = the sample dot. */
export const SHOP_COLOURS = [
  { key: "red", word: "Red", swatch: "#d92d2d" }, { key: "orange", word: "Orange", swatch: "#f08419" },
  { key: "yellow", word: "Yellow", swatch: "#f2c71b" }, { key: "green", word: "Green", swatch: "#2f9e44" },
  { key: "teal", word: "Teal", swatch: "#15a3a3" }, { key: "blue", word: "Blue", swatch: "#2b6ff0" },
  { key: "purple", word: "Purple", swatch: "#7c4be0" }, { key: "pink", word: "Pink", swatch: "#ee6fa8" },
  { key: "brown", word: "Brown", swatch: "#8a5a34" }, { key: "black", word: "Black", swatch: "#111111" },
  { key: "white", word: "White", swatch: "#ffffff" },
  { key: "bw", word: "Black and white", swatch: "linear-gradient(90deg,#111111 50%,#ffffff 50%)" },
] as const;
export type ShopColour = (typeof SHOP_COLOURS)[number]["key"];
export const asShape = (v: string | null): ShopShape | null => (v && Object.keys(SHAPE_WORDS).includes(v) ? (v as ShopShape) : null);
export const asColour = (v: string | null): ShopColour | null => SHOP_COLOURS.find((c) => c.key === v)?.key ?? null;

/** Prices: ₹ pair (whole rupees) and/or $ pair (cents), never a conversion (SQL 8030). */
export interface ShopPhoto extends PricePairs {
  id: string;
  seller_id: string;
  seller_name: string | null;
  seller_handle: string | null;
  seller_avatar: string | null;
  title: string;
  tags: string[];
  preview_key: string | null;
  preview_w: number | null;
  preview_h: number | null;
  listed_at: string | null;
  category: string | null;
  /** Editor's choice, set by an admin. */
  choice: boolean;
  /** Did I love it? How many did, and how often it was sold, never reaches the shop (Owner, 28 Dec 2026; SQL 20261228_8190). */
  loved: boolean;
  /** How the photo sits in its card (SQL 20261229_8230). The photo's own page always shows the whole photo. */
  card?: CardData;
}

export interface ShopPhotoDetail extends ShopPhoto {
  description: string | null;
  width: number | null;
  height: number | null;
  file_type: string;
  file_bytes: number;
  model_release: boolean;
  property_release: boolean;
}

export interface ShopSeller {
  seller_id: string;
  seller_name: string | null;
  seller_handle: string | null;
  seller_avatar: string | null;
  /** The about text the shop shows: an admin's, or the member's own when their profile shows it to everyone (SQL 8320). */
  bio: string | null;
  selling_since: string | null;
  photo_count: number;
  /** Town, only when the member's profile shows it to everyone (SQL 8320). */
  place?: string | null;
}

export interface ShopQuery {
  cat?: string | null;
  /** Only Editor's choice. */
  choice?: boolean;
  q?: string;
  tag?: string | null;
  seller?: string | null;
  sort?: ShopSort | "loved_month";
  shape?: ShopShape | null;
  colour?: ShopColour | null;
  /** A collection's address name. */
  collection?: string | null;
  offset?: number;
  limit?: number;
}

const n = (v: unknown) => (typeof v === "number" ? v : Number(v));
const prices = (r: Record<string, unknown>): PricePairs => ({
  price_std: numOrNull(r.price_std), price_ext: numOrNull(r.price_ext),
  price_std_usd: numOrNull(r.price_std_usd), price_ext_usd: numOrNull(r.price_ext_usd),
});

export async function shopOpen(): Promise<boolean> {
  const { data, error } = await rpc("mp_shop_open");
  fail(error);
  return data === true;
}

/** True only when the shop is open to EVERYONE (SQL 8021): then search engines may index the shop pages. */
export async function shopPublic(): Promise<boolean> {
  const { data, error } = await rpc("mp_shop_public");
  return !error && data === true;
}

/** Shop pages say "noindex" until the shop is open to everyone (Selected / admin preview stays out of Google). */
export function useShopNoindex(): boolean {
  const [pub, setPub] = useState(false);
  useEffect(() => { let live = true; void shopPublic().then((v) => { if (live) setPub(v); }); return () => { live = false; }; }, []);
  return !pub;
}

export async function shopPhotos(q: ShopQuery = {}): Promise<{ rows: ShopPhoto[]; total: number }> {
  // the filters are sent only when used, so the shop also works on a lane that does not know them yet (SQL 8120)
  const { data, error } = await rpc("mp_shop_photos", {
    ...(q.cat ? { _category: q.cat } : {}), ...(q.choice ? { _choice: true } : {}), ...(q.shape ? { _shape: q.shape } : {}), ...(q.colour ? { _colour: q.colour } : {}), ...(q.collection ? { _collection: q.collection } : {}),
    _q: q.q?.trim() || null,
    _tag: q.tag || null,
    _seller: q.seller || null,
    _sort: q.sort ?? "new",
    _limit: q.limit ?? PAGE_SIZE,
    _offset: q.offset ?? 0,
  });
  fail(error);
  const raw = (data as Record<string, unknown>[] | null) ?? [];
  return { rows: raw.map(toShopPhoto), total: raw.length ? n(raw[0].total) : 0 };
}

const marks = (r: Record<string, unknown>) => ({ loved: Boolean(r.loved), category: (r.category as string | null) ?? null, choice: r.choice === true, card: asCardData(r.card) });
const toShopPhoto = (r: Record<string, unknown>): ShopPhoto =>
  ({ ...(r as unknown as ShopPhoto), ...prices(r), tags: (r.tags as string[]) ?? [], ...marks(r) });

/** 999 → "999", 1,250 → "1.2k", 12,500 → "12.5k", 2,000,000 → "2M". Rounded down, never up. */
export function shortCount(v: number): string {
  if (v < 1000) return String(Math.max(0, Math.floor(v)));
  const [d, u] = v < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
  const x = Math.floor((v / (d as number)) * 10) / 10;
  return `${x >= 100 ? Math.floor(x) : x}${u}`;
}

/**
 * Figures that OUR TEAM gives a photo (SQL 20261228_8180), never counted hearts or orders. They are always printed with
 * words (the admin's, or the usual "Score 82", "9 sold, reported by us") and the note on the photo page (figuresNote: the admin's wording, never blank).
 */
export interface Figures { score: number | null; reported_sold: number | null }
export { FIGURES_NOTE, figuresNote, figureText } from "./page";

export async function shopFigures(ids: string[]): Promise<Record<string, Figures>> {
  if (!ids.length) return {};
  const { data, error } = await rpc("mp_shop_figures", { _ids: ids.slice(0, 200) });
  fail(error);
  return Object.fromEntries(((data as (Figures & { photo_id: string })[] | null) ?? []).map((r) => [r.photo_id, { score: r.score, reported_sold: r.reported_sold }]));
}

/** The team's figures for the photos on the screen; a failure only leaves them out. */
export function useFigures(rows: { id: string }[]): Record<string, Figures> {
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  return useQuery({ queryKey: ["marketplace", "figures", ids.join()], queryFn: () => shopFigures(ids), enabled: ids.length > 0, staleTime: 60_000, retry: false, placeholderData: (old) => old }).data ?? {};
}

export async function setLove(id: string, on: boolean): Promise<{ loved: boolean }> {
  const { data, error } = await rpc("mp_photo_love", { _id: id, _on: on });
  fail(error);
  return { loved: Boolean((data as { loved?: boolean } | null)?.loved) };
}

/** Search by picture: the same photo first (`same` = how many of them), then photos that look like it. Only measurements are sent. */
export async function shopByPicture(c: { phash: string; colours: string[]; shape: string }, limit = 40): Promise<{ rows: ShopPhoto[]; same: number }> {
  const { data, error } = await rpc("mp_shop_by_picture", { _phash: c.phash, _colours: c.colours, _shape: c.shape, _limit: limit });
  fail(error);
  const raw = (data as Record<string, unknown>[] | null) ?? [];
  return { rows: raw.map(toShopPhoto), same: raw.length ? n(raw[0].total) : 0 };
}

/** Photos by other photographers with the same tags, colours or shape (SQL 20261226_8120). */
export async function shopSimilar(id: string, limit = 8): Promise<ShopPhoto[]> {
  const { data, error } = await rpc("mp_shop_similar", { _id: id, _limit: limit });
  fail(error);
  return ((data as Record<string, unknown>[] | null) ?? []).map(toShopPhoto);
}

/** A named group of photos on sale, made by an admin. `covers` = up to 3 preview keys, the first is the cover. */
export interface ShopCollection { slug: string; name: string; blurb: string | null; photos: number; covers: string[] }

export async function shopCollections(o: { slug?: string; limit?: number } = {}): Promise<ShopCollection[]> {
  const { data, error } = await rpc("mp_shop_collections", { _slug: o.slug ?? null, _limit: o.limit ?? 60 });
  fail(error);
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    ...(r as unknown as ShopCollection), photos: n(r.photos), covers: (r.covers as string[]) ?? [],
  }));
}

export const COLLECTIONS_PATH = "/marketplace/collections";
export const collectionPath = (slug: string) => `${COLLECTIONS_PATH}/${encodeURIComponent(slug)}`;

export async function shopPhoto(id: string): Promise<ShopPhotoDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data, error } = await rpc("mp_shop_photo", { _id: id });
  fail(error);
  const r = ((data as Record<string, unknown>[] | null) ?? [])[0];
  if (!r) return null;
  return {
    ...(r as unknown as ShopPhotoDetail),
    ...prices(r),
    file_bytes: n(r.file_bytes),
    tags: (r.tags as string[]) ?? [],
    ...marks(r),
  };
}

export async function shopSeller(handle: string): Promise<ShopSeller | null> {
  const { data, error } = await rpc("mp_shop_seller", { _handle: handle });
  fail(error);
  const r = ((data as Record<string, unknown>[] | null) ?? [])[0];
  return r ? { ...(r as unknown as ShopSeller), photo_count: n(r.photo_count), place: (r.place as string | null | undefined) ?? null } : null;
}

export async function shopTags(limit = 20): Promise<{ tag: string; photos: number }[]> {
  const { data, error } = await rpc("mp_shop_tags", { _limit: limit });
  fail(error);
  return ((data as { tag: string; photos: unknown }[] | null) ?? []).map((t) => ({ tag: t.tag, photos: n(t.photos) }));
}

/** Photos on sale in each Marketplace category (its id), with the newest photo's preview. */
export interface CatCount { category: string; photos: number; preview_key: string | null }
export async function shopCats(): Promise<CatCount[]> {
  const { data, error } = await rpc("mp_shop_cats");
  fail(error);
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({ ...(r as unknown as CatCount), photos: n(r.photos) }));
}

/** `cover` = the card picture an admin chose, else the best photo; `best` = the best photo on sale (SQL 8320). */
export interface ShopPerson { seller_id: string; name: string | null; handle: string | null; avatar: string | null; bio: string | null; cover: string | null; best: string | null; photos: number }
export async function shopPeople(limit = 5): Promise<ShopPerson[]> {
  const { data, error } = await rpc("mp_shop_people", { _limit: limit });
  fail(error);
  return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    seller_id: r.seller_id as string, name: (r.seller_name as string | null) ?? null, handle: (r.seller_handle as string | null) ?? null,
    avatar: (r.seller_avatar as string | null) ?? null, bio: (r.bio as string | null) ?? null, cover: (r.cover as string | null) ?? null,
    best: (r.best as string | null) ?? null, photos: n(r.photos),
  }));
}

/** The about text a photographer has in the shop, set by an admin: words, "" = none, null = their own profile text (SQL 8320). */
export async function setShopAbout(seller: string, about: string | null): Promise<void> {
  const { error } = await rpc("admin_mp_seller_about", { _user: seller, _about: about });
  fail(error);
}

/**
 * "Did you mean …?" for a search that found nothing: `fix` = the search with each unknown word replaced by the closest word
 * of the photos on sale (null = nothing to correct), `close` = up to 4 close words (SQL 8320). A failure answers nothing.
 */
export async function shopFix(q: string): Promise<{ fix: string | null; close: string[] }> {
  const { data, error } = await rpc("mp_shop_fix", { _q: q });
  if (error) return { fix: null, close: [] };
  const d = (data ?? {}) as { fix?: unknown; close?: unknown };
  return { fix: typeof d.fix === "string" && d.fix ? d.fix : null, close: Array.isArray(d.close) ? d.close.filter((x): x is string => typeof x === "string") : [] };
}

/** ₹ for $1: the one rate the price order uses too (SQL 8320). Only for showing "about ₹425"; nothing is paid with it. */
export async function shopRate(): Promise<number | null> {
  const { data, error } = await rpc("mp_shop_rate");
  const v = Number(data);
  return error || !Number.isFinite(v) || v <= 1 ? null : v;
}
export function useShopRate(enabled = true): number | null {
  return useQuery({ queryKey: ["marketplace", "rate"], queryFn: shopRate, enabled, staleTime: 3_600_000, retry: false }).data ?? null;
}

/** "about ₹425" under a photo sold in dollars only, for a buyer whose device is set to India time. Rounded to the rupee. */
export function aboutRupees(p: PricePairs, rate: number | null): string | null {
  if (!rate || p.price_std != null || p.price_std_usd == null || defaultCurrency(["inr", "usd"]) !== "inr") return null;
  return `about ₹${Math.round((p.price_std_usd * rate) / 100).toLocaleString("en-IN")}`;
}

/** The words people search most (Admin: "Choose topics by themselves"). */
export async function shopTopWords(limit = 7): Promise<string[]> {
  const { data, error } = await rpc("mp_shop_top_words", { _limit: limit });
  fail(error);
  return (data as string[] | null) ?? [];
}

/** What fits while somebody types: photos on sale (by number "#27df", title) and photographers (SQL 20261229_8220). */
export interface FoundPhoto extends PricePairs { /** SQL 20261230_8380 */ sold_out?: boolean; id: string; title: string; seller_name: string | null; preview_key: string | null }
export interface FoundPerson { id: string; name: string | null; handle: string | null; avatar: string | null; photos: number }
export async function shopFind(q: string): Promise<{ photos: FoundPhoto[]; people: FoundPerson[] }> {
  const { data, error } = await rpc("mp_shop_find", { _q: q });
  fail(error);
  const d = (data ?? {}) as { photos?: Record<string, unknown>[]; people?: FoundPerson[] };
  return { photos: (d.photos ?? []).map((r) => ({ ...(r as unknown as FoundPhoto), ...prices(r) })), people: d.people ?? [] };
}

/** Counts a finished search for Admin → Marketplace → Search. The word only, never who; a failure changes nothing. */
export const noteSearch = (q: string, found: boolean) => { rememberSearch(q, found); void (/^#[0-9a-f]/i.test(q.trim()) ? Promise.resolve() : rpc("mp_search_note", { _q: q, _found: found })).then(() => undefined, () => undefined); };

/** The shop address of a photographer: their name-URL when they have one, else their id. */
export function sellerShopPath(s: { seller_handle: string | null; seller_id: string }): string {
  return `/marketplace/by/${encodeURIComponent(s.seller_handle || s.seller_id)}`;
}

export const photoShopPath = (id: string) => `/marketplace/photo/${id}`;

/** When a photo is sold in both currencies: ₹ for a visitor whose device is set to India time, else $. */
export function defaultCurrency(list: Currency[]): Currency {
  if (list.length < 2) return list[0] ?? "inr";
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ""; } catch { /* keep ₹ */ }
  return tz === "Asia/Kolkata" || tz === "Asia/Calcutta" || tz === "" ? "inr" : "usd";
}

/** Spread on a preview's box: no right-click menu, no drag. A courtesy only — the original never reaches a browser. */
export const noSave = {
  onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  onDragStart: (e: { preventDefault: () => void }) => e.preventDefault(),
};

export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1000)} KB`;
}

/** Megapixels, e.g. 6000×4000 → "24 MP". */
export function megapixels(w: number | null, h: number | null): string | null {
  if (!w || !h) return null;
  const mp = (w * h) / 1_000_000;
  return `${mp >= 10 ? Math.round(mp) : mp.toFixed(1)} MP`;
}
