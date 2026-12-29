/**
 * Photo Marketplace step 2 — the seller's photos and the admin review queue, in ONE place (20261224_8010).
 *
 *   upload   /api/market/upload-start (Pages Function → mp_photo_start, signs ONE PUT) → PUT the file straight to
 *            the private bucket → /api/market/upload-done (checks size + first bytes → mp_photo_uploaded).
 *            The preview job (market-preview.yml) then makes the watermarked preview; the photo waits for review.
 *   seller   mp_my_photos · mp_photo_update · mp_photo_remove
 *   admin    admin_mp_photos · admin_mp_photo_decide
 * The database decides everything; these wrappers only type the answers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { SITE_API, siteFetch } from "@/lib/net/siteApi";
import { CDN_PREFIX } from "@/lib/env";
import { numOrNull, type PricePairs } from "./money";

const db = supabase as unknown as SupabaseClient;

export type PhotoStatus = "uploading" | "queued" | "processing" | "review" | "live" | "hidden" | "rejected" | "failed" | "removed";
export type PhotoDecision = "approve" | "reject" | "remove";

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
  hidden: "Hidden by our team",
  rejected: "Not accepted",
  failed: "Could not use",
  removed: "Removed",
};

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
  };
}

export async function myPhotos(): Promise<MyPhoto[]> {
  const { data, error } = await db.rpc("mp_my_photos");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => toPhoto<MyPhoto>(r));
}

/** Until a photo is on sale its photographer picks the category; after that our team does. */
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

export async function removePhoto(id: string): Promise<void> {
  const { error } = await db.rpc("mp_photo_remove", { _id: id });
  fail(error);
}

/** The number of a photo, as printed in its watermark. */
export const photoNo = (id: string) => `#${id.slice(0, 8)}`;

export type AdminSort = "new" | "old" | "price_low" | "price_high" | "sold";
export interface AdminPhotoQuery { q?: string; category?: string | null; seller?: string | null; choice?: boolean }
const asked = (o: AdminPhotoQuery) => ({ _q: o.q?.trim() || null, _category: o.category || null, _seller: o.seller || null, _choice: o.choice === true });

/** How many photos each tab holds for this search ("other" = on the way, failed, removed). */
export async function adminPhotoCounts(o: AdminPhotoQuery): Promise<Record<string, number>> {
  const { data, error } = await db.rpc("admin_mp_photo_counts", asked(o));
  fail(error);
  return (data ?? {}) as Record<string, number>;
}

export interface AdminFound {
  photos: (PricePairs & { id: string; title: string; seller_name: string | null; status: PhotoStatus; preview_key: string | null })[];
  people: { id: string; name: string | null; handle: string | null; avatar: string | null; status: string }[];
  orders: { id: string; title: string; status: string; licence_no: string | null; created_at: string; buyer_name: string | null }[];
  coupons: { id: string; code: string; pct: number; open: boolean }[];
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

/** Which decisions an admin may take from a status (same table as admin_mp_photo_decide). */
export function photoDecisionsFor(status: PhotoStatus): PhotoDecision[] {
  switch (status) {
    case "review": return ["approve", "reject", "remove"];
    case "live": case "hidden": return ["reject", "remove"];
    case "rejected": return ["remove"];
    default: return [];
  }
}

/** Split "street, dusk , Kolkata" into clean tags (the database does the same again). */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}

async function bearer(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("Please sign in again.");
  return t;
}

async function readError(res: Response): Promise<Error> {
  let msg = `Something went wrong (${res.status}).`;
  try {
    const b = (await res.json()) as { message?: string };
    if (b?.message) msg = b.message;
  } catch { /* keep the plain message */ }
  return new Error(msg);
}

/** PUT with progress (fetch has none for uploads). */
function putWithProgress(url: string, headers: Record<string, string>, file: File, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload was refused (${xhr.status}). Please try again.`)));
    xhr.onerror = () => reject(new Error("The connection dropped during the upload. Please try again."));
    xhr.send(file);
  });
}

/** The whole upload: start → PUT → done. Returns the photo id; the photo then waits for its preview. */
export async function uploadPhoto(file: File, d: PhotoDetails & { rights_confirmed: boolean }, onProgress: (pct: number) => void): Promise<string> {
  const jwt = await bearer();
  const start = await siteFetch(SITE_API.marketUploadStart, {
    method: "POST",
    headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
    body: JSON.stringify({ ...d, mime: file.type, bytes: file.size }),
  });
  if (!start.ok) throw await readError(start);
  const s = (await start.json()) as { photo_id: string; url: string; headers: Record<string, string> };
  await putWithProgress(s.url, s.headers, file, onProgress);
  for (let i = 0; i < 5; i++) {
    const done = await siteFetch(SITE_API.marketUploadDone, {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify({ photo_id: s.photo_id }),
    });
    if (done.ok) return s.photo_id;
    if (done.status !== 409) throw await readError(done);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("The upload finished but could not be confirmed. Please refresh in a minute.");
}
