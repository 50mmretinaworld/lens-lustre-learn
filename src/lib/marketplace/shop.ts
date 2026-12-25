/**
 * Photo Marketplace step 3 — the shop, read only (SQL 20261224_8020).
 *
 * Every read goes through an mp_shop_* function: only live photos of approved sellers in good standing, only the
 * WATERMARKED preview. A closed shop answers MP-SHOP-001 → `ShopClosedError` (the page shows "not open yet").
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { numOrNull, type Currency, type PricePairs } from "./money";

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

export type ShopSort = "new" | "price_low" | "price_high";
export const SORT_WORDS: Record<ShopSort, string> = { new: "Newest", price_low: "Price: low to high", price_high: "Price: high to low" };
export const PAGE_SIZE = 24;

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
  bio: string | null;
  selling_since: string | null;
  photo_count: number;
}

export interface ShopQuery {
  q?: string;
  tag?: string | null;
  seller?: string | null;
  sort?: ShopSort;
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
  const { data, error } = await rpc("mp_shop_photos", {
    _q: q.q?.trim() || null,
    _tag: q.tag || null,
    _seller: q.seller || null,
    _sort: q.sort ?? "new",
    _limit: q.limit ?? PAGE_SIZE,
    _offset: q.offset ?? 0,
  });
  fail(error);
  const raw = (data as Record<string, unknown>[] | null) ?? [];
  return {
    rows: raw.map((r) => ({ ...(r as unknown as ShopPhoto), ...prices(r), tags: (r.tags as string[]) ?? [] })),
    total: raw.length ? n(raw[0].total) : 0,
  };
}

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
  };
}

export async function shopSeller(handle: string): Promise<ShopSeller | null> {
  const { data, error } = await rpc("mp_shop_seller", { _handle: handle });
  fail(error);
  const r = ((data as Record<string, unknown>[] | null) ?? [])[0];
  return r ? { ...(r as unknown as ShopSeller), photo_count: n(r.photo_count) } : null;
}

export async function shopTags(limit = 20): Promise<{ tag: string; photos: number }[]> {
  const { data, error } = await rpc("mp_shop_tags", { _limit: limit });
  fail(error);
  return ((data as { tag: string; photos: unknown }[] | null) ?? []).map((t) => ({ tag: t.tag, photos: n(t.photos) }));
}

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

/** What each licence lets a buyer do (plain words; the full licence text is reviewed by a lawyer before go-live). */
export const LICENCE_POINTS = {
  standard: [
    "Websites, blogs, social media and apps",
    "Print up to 5,000 copies (brochures, magazines, books)",
    "Advertising, but not on products for sale",
  ],
  extended: [
    "Everything in Standard, with no copy limit",
    "On products for sale (prints, mugs, T-shirts, cards)",
    "Large adverts, packaging and merchandise",
  ],
} as const;
