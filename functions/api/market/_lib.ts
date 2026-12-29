/**
 * Photo Marketplace (step 2) · what the /api/market/* Functions share.
 *
 * WHERE THINGS LIVE
 *   original  → MEDIA binding (the lane's VIDEO bucket: no public domain) at
 *               market/orig/<seller>/<photo>.<jpg|png|tif>. NOT under upload/: that
 *               folder has a 2-day lifecycle rule (source-cancel.ts), originals must stay.
 *               The media-authz Worker only routes video/* and photo/* — market/ is never served.
 *   preview   → PHOTOS binding (the lane's PHOTO bucket, behind the CDN host) at
 *               market/preview/<photo>.webp — watermarked, ≤ 1200 px, public like feed photos.
 *
 * WHO
 *   upload-start / upload-file / upload-done: the seller's own JWT. SQL (mp_photo_*) decides: approved seller,
 *   switch, limits. The R2 upload token signs ONE PUT for the key the database named.
 *   preview/* and sweep: the converter account's JWT (tools/market-preview/run.mjs on GitHub
 *   Actions). SQL refuses everyone else (MP-JOB-001). No service key anywhere.
 */
import { HttpError, asMember, type R2BucketLike } from "../video/_lib";
import type { MediaEnv } from "../media/derivatives/_lib";

export type MarketEnv = MediaEnv;

export const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ORIGINAL_RE = new RegExp(`^market/orig/(${UUID})/(${UUID})\\.(jpg|png|tif)$`);
const PREVIEW_RE = new RegExp(`^market/preview/(${UUID})\\.webp$`);

export const MIME_EXT: Record<string, "jpg" | "png" | "tif"> = { "image/jpeg": "jpg", "image/png": "png", "image/tiff": "tif" };
export const PREVIEW_MAX_BYTES = 1_500_000;
export const PREVIEW_LONG_SIDE = 1200;
/** 15 min (was 1 h): the link only has to START the upload; a short life leaves little room to re-use it. */
export const UPLOAD_URL_TTL_S = 900;
export const ORIGINAL_GET_TTL_S = 600;

/** The original's key, only if it is exactly the shape SQL makes (seller, photo, extension of this type). */
export function isOriginalKey(key: string, seller?: string, photo?: string, mime?: string): boolean {
  const m = ORIGINAL_RE.exec(key);
  if (!m) return false;
  if (seller !== undefined && m[1] !== seller) return false;
  if (photo !== undefined && m[2] !== photo) return false;
  if (mime !== undefined && MIME_EXT[mime] !== m[3]) return false;
  return true;
}

export function previewKeyOf(photo: string): string {
  const k = `market/preview/${photo}.webp`;
  if (!PREVIEW_RE.test(k)) throw new HttpError(400, "MP-REQ-001", "photo_id must be a lowercase uuid");
  return k;
}

export function isPreviewKey(key: string): boolean {
  return PREVIEW_RE.test(key);
}

/** What the first bytes say the file is (JPEG / PNG / TIFF), or null. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/tiff" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
      && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0x00)
      || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00 && b[3] === 0x2a))) return "image/tiff";
  return null;
}

export function originals(env: MarketEnv): R2BucketLike {
  if (!env.MEDIA) throw new HttpError(503, "MP-ENV-001", "MEDIA R2 binding is not set for this lane");
  return env.MEDIA;
}

export function previews(env: MarketEnv): R2BucketLike {
  if (!env.PHOTOS) throw new HttpError(503, "MP-ENV-001", "PHOTOS R2 binding is not set for this lane");
  return env.PHOTOS;
}

export interface UploadInfo { original_key: string; original_mime: string; original_bytes: number | string }

/** The seller's own photo that still waits for its file (SQL refuses every other one). */
export async function uploadInfo(env: MarketEnv, who: { uid: string; jwt: string }, photoId: string, fetchImpl: typeof fetch): Promise<UploadInfo> {
  const info = (await asMember<UploadInfo[]>(
    env, who.jwt, "rpc/mp_photo_upload_info", { method: "POST", body: JSON.stringify({ _id: photoId }) }, fetchImpl))?.[0];
  if (!info || !isOriginalKey(info.original_key, who.uid, photoId, info.original_mime)) {
    throw new HttpError(404, "MP-REQ-004", "no upload waiting for this photo");
  }
  return info;
}

/**
 * The file is in the bucket? Check it and send the photo on to the preview job. Shared by upload-done and upload-file.
 *   · not there (yet) → 409, nothing changes (the page may ask again);
 *   · another size than declared → deleted, photo 'failed' (size_mismatch);
 *   · the first bytes are not the declared JPEG / PNG / TIFF → deleted, photo 'failed' (not_an_image);
 *   · else → mp_photo_uploaded: 'queued', with the object's ETag pinned.
 */
export async function confirmUpload(bucket: R2BucketLike, env: MarketEnv, who: { jwt: string }, photoId: string, info: UploadInfo,
                                    fetchImpl: typeof fetch): Promise<string> {
  const mark = (ok: boolean, etag: string, code: string | null) => asMember<string>(env, who.jwt, "rpc/mp_photo_uploaded", {
    method: "POST", body: JSON.stringify({ _id: photoId, _etag: etag, _ok: ok, _fail_code: code }),
  }, fetchImpl);
  const obj = await bucket.head(info.original_key);
  if (!obj) throw new HttpError(409, "MP-UP-001", "the file has not arrived yet — try again in a moment");
  const etag = String(obj.etag ?? "").replace(/"/g, "");
  if (obj.size !== Number(info.original_bytes)) {
    await bucket.delete(info.original_key);
    await mark(false, etag, "size_mismatch");
    throw new HttpError(422, "MP-UP-002", "the file that arrived is not the size you chose — please upload again", { status: "failed" });
  }
  const head = await bucket.get(info.original_key, { range: { offset: 0, length: 12 } });
  const kind = head ? sniffImage(new Uint8Array(await head.arrayBuffer())) : null;
  if (kind !== info.original_mime) {
    await bucket.delete(info.original_key);
    await mark(false, etag, "not_an_image");
    throw new HttpError(422, "MP-UP-003", "this file is not a JPEG, PNG or TIFF photo", { status: "failed" });
  }
  return mark(true, etag, null);
}
