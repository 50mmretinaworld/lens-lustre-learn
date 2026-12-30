/**
 * Photo Marketplace step 2 — the seller's photos and the admin review queue, in ONE place (20261224_8010).
 *
 *   upload   ./uploadJobs (goes on without the page) → /api/market/upload-start (mp_photo_start) → upload-file
 *            (private bucket, checks size + first bytes → mp_photo_uploaded). The preview job (market-preview.yml) then makes the watermarked preview; the photo waits for review.
 *   seller   mp_my_photos · mp_photo_update · mp_photo_remove · mp_photo_sale (SQL 20261230_8380)
 *   card     mp_photo_card · mp_photo_card_all · mp_card_auto_fill · mp_my_card · admin_mp_card_missing (SQL 20261229_8230)
 *   admin    admin_mp_photos · admin_mp_photo_decide
 * The database decides everything; these wrappers only type the answers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { CDN_PREFIX } from "@/lib/env";
import { numOrNull, type Currency, type PricePairs } from "./money";
import { asCardData, asView, type CardAuto, type CardData, type CardView } from "./cardView";

const db = supabase as unknown as SupabaseClient;

export type PhotoStatus = "uploading" | "queued" | "processing" | "review" | "live" | "hidden" | "rejected" | "failed" | "removed";
export type PhotoDecision = "approve" | "reject" | "remove";

/** On sale, Sold out or Hidden (Owner, 30 Dec 2026; SQL 20261230_8380). A sold photo is never deleted: its buyers keep it. */
export type SaleChoice = "on_sale" | "sold_out" | "hidden";
export const SALE_CHOICES: readonly (readonly [SaleChoice, string])[] = [["on_sale", "On sale"], ["sold_out", "Sold out"], ["hidden", "Hidden"]];
/** `by`: who hid it (left = the photographer closed the account); `limit`: Sold out by itself after so many licences; `sold`: licences sold and not refunded. */
export interface SaleState { state: SaleChoice; by: "seller" | "team" | "left" | null; note: string | null; limit: number | null; sold: number }

/** Prices: ₹ pair in whole rupees and/or $ pair in cents (SQL 8030) — a missing pair is null. */
export interface PhotoDetails extends PricePairs {
  title: string;
  description: string;
  tags: string[];
  model_release: boolean;
  property_release: boolean;
}

export interface MyPhoto extends PhotoDetails {
  id: string;
  status: PhotoStatus;
  preview_key: string | null;
  preview_w: number | null;
  preview_h: number | null;
  width: number | null;
  height: number | null;
  fail_code: string | null;
  review_note: string | null;
  created_at: string;
  ready_at: string | null;
  reviewed_at: string | null;
  /** SQL 20261228_8170 */
  category: string | null;
  price_ask?: PriceAsk | null;
  /** How the photo sits in its card, and its Auto (SQL 20261229_8230). Empty = Auto, the middle until measured. */
  card?: CardData;
  /** SQL 20261230_8380 */
  sale?: SaleState | null;
}

/** Another price our team asks for; the photographer says yes or no. */
export interface PriceAsk { id: string; price_std: number | null; price_ext: number | null; price_std_usd: number | null; price_ext_usd: number | null; note: string | null }

export interface AdminPhotoRow extends MyPhoto {
  seller_id: string;
  seller_name: string | null;
  seller_handle: string | null;
  original_bytes: number;
  dup_of: string | null;
  /** SQL 20261228_8170 */
  choice: boolean;
  pin: boolean;
  loves: number;
  sold: number;
  orders_paid: number;
  orders_refunded: number;
  past_sales: number;
  price_asked: boolean;
}

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/tiff"] as const;

/** Plain words for every status a seller can see. */
export const STATUS_WORDS: Record<PhotoStatus, string> = {
  uploading: "Uploading",
  queued: "Waiting for preview",
  processing: "Making preview",
  review: "Waiting for review",
  live: "On sale",
  hidden: "Hidden",
  rejected: "Not accepted",
  failed: "Could not use",
  removed: "Removed",
};

/** The choice of a photo that is or was on sale; null for a photo that is not that far. */
export function saleOf(p: Pick<MyPhoto, "status" | "sale">): SaleChoice | null {
  return p.status === "hidden" ? "hidden" : p.status !== "live" ? null : p.sale?.state === "sold_out" ? "sold_out" : "on_sale";
}
/** "Waiting for review", "On sale", "Sold out", "Hidden". */
export const stateWord = (p: Pick<MyPhoto, "status" | "sale">) => (saleOf(p) === "sold_out" ? "Sold out" : STATUS_WORDS[p.status]);

/** Why a photo could not be used, in plain words. */
export const FAIL_WORDS: Record<string, string> = {
  too_small: "The photo is too small. The long side must be at least 2000 pixels.",
  not_an_image: "The file could not be opened as a photo.",
  metadata_unreadable: "The information stored inside this file is damaged. Open the photo in your editor, export it again and upload the new file.",
  unsupported: "This kind of file is not accepted. Use JPEG, PNG or TIFF.",
  too_many_pixels: "The photo is too large to process (over 150 megapixels).",
  download_failed: "The upload did not arrive in full. Please upload it again.",
  size_mismatch: "The upload did not arrive in full. Please upload it again.",
  timeout: "Making the preview failed three times. Please upload it again.",
  abandoned: "The upload was never finished.",
};

/** The public address of a watermarked preview (photo bucket, served by the CDN like feed photos). */
export function previewUrl(key: string | null): string | null {
  return key && /^market\/preview\/[0-9a-f-]{36}\.webp$/.test(key) ? `${CDN_PREFIX}${key}` : null;
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

const num = (v: unknown) => (v == null ? null : Number(v));

function toPhoto<T extends MyPhoto>(r: Record<string, unknown>): T {
  return {
    ...(r as unknown as T),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    description: (r.description as string | null) ?? "",
    price_std: numOrNull(r.price_std),
    price_ext: numOrNull(r.price_ext),
    price_std_usd: numOrNull(r.price_std_usd),
    price_ext_usd: numOrNull(r.price_ext_usd),
    preview_w: num(r.preview_w),
    preview_h: num(r.preview_h),
    width: num(r.width),
    height: num(r.height),
    card: asCardData(r.card),
  };
}

/* ── the card view (SQL 20261229_8230): changed at any time, also on sale, never sent to review again ──────────── */

/** One photo. `view` null = back to Auto. `auto` is kept only when the photo has none yet. `usual`: remember this kind of view (or forget it). */
export async function saveCard(id: string, view: CardView | null, o: { auto?: CardAuto | null; usual?: boolean } = {}): Promise<CardData> {
  const { data, error } = await db.rpc("mp_photo_card", { _id: id, _view: view, _auto: o.auto ?? null, _usual: o.usual ?? null });
  fail(error);
  return asCardData(data);
}

/** "Use for all my photos". Answers how many photos changed. */
export async function saveCardAll(view: CardView, usual?: boolean): Promise<number> {
  const { data, error } = await db.rpc("mp_photo_card_all", { _view: view, _usual: usual ?? null });
  fail(error);
  return Number(data ?? 0);
}

/** Auto of photos that have none yet: own photos, or any photo for an admin. */
export async function fillAuto(items: { id: string; auto: CardAuto }[]): Promise<number> {
  if (!items.length) return 0;
  const { data, error } = await db.rpc("mp_card_auto_fill", { _items: items.slice(0, 200) });
  fail(error);
  return Number(data ?? 0);
}

/** The kind of view the photographer keeps for the next photos (null = Auto). */
export async function myUsualView(): Promise<CardView | null> {
  const { data, error } = await db.rpc("mp_my_card");
  fail(error);
  return asView((data as { usual?: unknown } | null)?.usual);
}

/** Admin → Card Design: photos without Auto yet, photos on sale first. */
export async function adminCardMissing(limit = 100): Promise<{ id: string; preview_key: string | null; preview_w: number | null; preview_h: number | null }[]> {
  const { data, error } = await db.rpc("admin_mp_card_missing", { _limit: limit });
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ id: r.id as string, preview_key: (r.preview_key as string | null) ?? null, preview_w: num(r.preview_w), preview_h: num(r.preview_h) }));
}

export async function myPhotos(): Promise<MyPhoto[]> {
  const { data, error } = await db.rpc("mp_my_photos");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => toPhoto<MyPhoto>(r));
}

/** The photographer picks the category, also of a photo on sale (no new review: SQL 20261229_8340); our team may change it too. */
export async function setCategory(id: string, category: string): Promise<void> {
  const { error } = await db.rpc("mp_photo_category", { _id: id, _category: category });
  fail(error);
}

export async function answerPrice(id: string, yes: boolean): Promise<void> {
  const { error } = await db.rpc("mp_price_answer", { _id: id, _yes: yes });
  fail(error);
}

export async function updatePhoto(id: string, d: PhotoDetails): Promise<PhotoStatus> {
  const { data, error } = await db.rpc("mp_photo_update", {
    _id: id, _title: d.title, _description: d.description, _tags: d.tags, _price_std: d.price_std, _price_ext: d.price_ext,
    _price_std_usd: d.price_std_usd, _price_ext_usd: d.price_ext_usd, _model_release: d.model_release, _property_release: d.property_release,
  });
  fail(error);
  return data as PhotoStatus;
}

/** The photographer's choice, and the number of licences to stop after (`limit` left out = as it is, null = no limit). */
export async function photoSale(id: string, state: SaleChoice | null, limit?: number | null): Promise<SaleState & { status: PhotoStatus }> {
  const { data, error } = await db.rpc("mp_photo_sale", { _id: id, _state: state, _limit: limit ?? null, _set_limit: limit !== undefined });
  fail(error);
  return data as SaleState & { status: PhotoStatus };
}

export async function removePhoto(id: string): Promise<void> {
  const { error } = await db.rpc("mp_photo_remove", { _id: id });
  fail(error);
}

/** The number of a photo, as printed in its watermark. */
export const photoNo = (id: string) => `#${id.slice(0, 8)}`;

export type AdminSort = "new" | "old" | "price_low" | "price_high" | "sold";
/** `from`/`to`: upload days "YYYY-MM-DD" (India time), both included (SQL 20261229_8300). */
export interface AdminPhotoQuery { q?: string; category?: string | null; seller?: string | null; choice?: boolean; from?: string | null; to?: string | null }
// the days go only when chosen, so the page works on a database before 8300 until somebody picks days
const asked = (o: AdminPhotoQuery) => ({ _q: o.q?.trim() || null, _category: o.category || null, _seller: o.seller || null, _choice: o.choice === true,
  ...(o.from ? { _from: o.from } : {}), ...(o.to ? { _to: o.to } : {}) });

/** "Choose all": the ids of every photo of the tab that fits the search and filters, not only the loaded ones (5000 at most). */
export async function adminPhotoIds(o: AdminPhotoQuery & { status: PhotoStatus | "other" }): Promise<string[]> {
  const { data, error } = await db.rpc("admin_mp_photo_ids", { _status: o.status, ...asked(o) });
  fail(error);
  return (data ?? []) as string[];
}

/** "6000 × 4000 px, 14.2 MB": the size of the photographer's file. */
export function photoSize(r: { width: number | null; height: number | null; original_bytes: number }): string {
  const mb = r.original_bytes > 0 ? `${(r.original_bytes / 1_000_000).toFixed(1)} MB` : "";
  return [r.width && r.height ? `${r.width} × ${r.height} px` : "", mb].filter(Boolean).join(", ");
}

/** "28 Dec", or "28 Dec 2026" with `year` (India time). */
export const addedOn = (iso: string, year = false) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "Asia/Kolkata" });

/** How many photos each tab holds for this search ("other" = on the way, failed, removed). */
export async function adminPhotoCounts(o: AdminPhotoQuery): Promise<Record<string, number>> {
  const { data, error } = await db.rpc("admin_mp_photo_counts", asked(o));
  fail(error);
  return (data ?? {}) as Record<string, number>;
}

export interface AdminFound {
  photos: (PricePairs & { id: string; title: string; seller_name: string | null; status: PhotoStatus; preview_key: string | null })[];
  people: { id: string; name: string | null; handle: string | null; avatar: string | null; status: string; /** photos on sale (SQL 8280) */ live?: number }[];
  orders: { id: string; title: string; status: string; licence_no: string | null; created_at: string; buyer_name: string | null; buyer_id?: string | null; currency?: Currency; minor?: number | null; pay?: string | null }[];
  coupons: { id: string; code: string; pct: number; open: boolean; used?: number }[];
}
/** What fits while an admin types: photos of every state (number, title, photographer), photographers, orders, coupons. */
export async function adminFind(q: string): Promise<AdminFound> {
  const { data, error } = await db.rpc("admin_mp_find", { _q: q });
  fail(error);
  return { photos: [], people: [], orders: [], coupons: [], ...((data ?? {}) as Partial<AdminFound>) };
}

/** One page of photos in a state, or exactly the photos `ids` (any state). */
export async function adminPhotos(o: AdminPhotoQuery & { status?: PhotoStatus | "other" | null; sort?: AdminSort; limit?: number; offset?: number; ids?: string[] }): Promise<AdminPhotoRow[]> {
  if (o.ids && !o.ids.length) return [];
  const { data, error } = await db.rpc("admin_mp_photos", o.ids ? { _ids: o.ids.slice(0, 500) }
    : { _status: o.status ?? null, ...asked(o), _sort: o.sort ?? "new", _limit: o.limit ?? 60, _offset: o.offset ?? 0 });
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...toPhoto<AdminPhotoRow>(r), original_bytes: Number(r.original_bytes), category: (r.category as string | null) ?? null,
    choice: r.choice === true, pin: r.pin === true, price_asked: r.price_asked === true,
    loves: Number(r.loves ?? 0), sold: Number(r.sold ?? 0), orders_paid: Number(r.orders_paid ?? 0), orders_refunded: Number(r.orders_refunded ?? 0), past_sales: Number(r.past_sales ?? 0) }));
}

export async function adminDecidePhoto(id: string, decision: PhotoDecision, note: string, override = false): Promise<PhotoStatus> {
  const { data, error } = await db.rpc("admin_mp_photo_decide", {
    _id: id, _decision: decision, _note: note.trim() || null, ...(override ? { _override: true } : {}),
  });
  fail(error);
  return data as PhotoStatus;
}

/** Which decisions an admin may take from a status (same table as admin_mp_photo_decide, 8080: a hidden photo is put on sale first). */
export function photoDecisionsFor(status: PhotoStatus): PhotoDecision[] {
  switch (status) {
    case "review": return ["approve", "reject", "remove"];
    case "live": return ["reject", "remove"];
    case "rejected": return ["remove"];
    default: return [];
  }
}

/** Split "street, dusk , Kolkata" into clean tags (the database does the same again). */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}
