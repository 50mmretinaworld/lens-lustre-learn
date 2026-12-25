/**
 * PUT /api/market/preview/done?photo_id=&token=&width=&height=&sha256=&phash=
 * body: the watermarked preview, WebP.   (Photo Marketplace step 2 · converter account only)
 *
 * Order, and why:
 *   1. mp_preview_check (SQL, converter only): a live claim with this token on this photo — BEFORE any byte is
 *      written, so nobody else can put anything at market/preview/.
 *   2. The body must be a WebP, ≤ 1.5 MB, whose long side is exactly min(1200, original's long side) and whose
 *      shape matches the original's (±1 px rounding).
 *   3. Put at market/preview/<photo>.webp (PHOTOS bucket), then mp_preview_done records sizes, sha256 and pHash
 *      and moves the photo to 'review' (or 'failed' too_small). If that call fails the preview is deleted again.
 */
import { HttpError, UUID_RE, asMember, handleError, json, member } from "../../video/_lib";
import { webpSize } from "../../../../src/lib/media/derivativeRules";
import { PREVIEW_LONG_SIDE, PREVIEW_MAX_BYTES, previewKeyOf, previews, type MarketEnv } from "../_lib";

const int = (v: string | null) => (v !== null && /^[0-9]{1,5}$/.test(v) ? Number(v) : NaN);

export async function handlePreviewDone(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "PUT") throw new HttpError(405, "MP-REQ-000", "PUT only");
    const q = new URL(request.url).searchParams;
    const photoId = q.get("photo_id") ?? "";
    const token = q.get("token") ?? "";
    const width = int(q.get("width"));
    const height = int(q.get("height"));
    const sha256 = q.get("sha256") ?? "";
    const phash = q.get("phash") ?? "";
    if (!UUID_RE.test(photoId) || !UUID_RE.test(token) || !(width > 0) || !(height > 0)
        || !/^[0-9a-f]{64}$/.test(sha256) || !/^[0-9a-f]{16}$/.test(phash)) {
      throw new HttpError(400, "MP-REQ-005", "photo_id, token, width, height, sha256 (64 hex) and phash (16 hex) are required");
    }
    const bucket = previews(env);
    const who = await member(request, env, fetchImpl);
    const live = await asMember<boolean>(env, who.jwt, "rpc/mp_preview_check",
      { method: "POST", body: JSON.stringify({ _id: photoId, _token: token }) }, fetchImpl);
    if (live !== true) throw new HttpError(404, "MP-JOB-002", "claim not found or expired");

    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > PREVIEW_MAX_BYTES) throw new HttpError(413, "MP-REQ-006", "preview too large");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length === 0 || bytes.length > PREVIEW_MAX_BYTES) throw new HttpError(413, "MP-REQ-006", "preview empty or too large");
    const dims = webpSize(bytes);
    if (!dims) throw new HttpError(415, "MP-REQ-007", "preview is not a WebP");
    const longWant = Math.min(PREVIEW_LONG_SIDE, Math.max(width, height));
    const longGot = Math.max(dims.width, dims.height);
    const shapeOk = Math.abs(dims.width * height - dims.height * width) <= Math.max(width, height);   // ±1 px
    if (longGot !== longWant || !shapeOk || (width >= height) !== (dims.width >= dims.height)) {
      throw new HttpError(422, "MP-REQ-008", `preview ${dims.width}x${dims.height} does not fit the original ${width}x${height}`);
    }

    const key = previewKeyOf(photoId);
    await bucket.put(key, bytes, {
      httpMetadata: { contentType: "image/webp", cacheControl: "public, max-age=86400" } as { contentType?: string },
    });
    let status: string;
    try {
      status = await asMember<string>(env, who.jwt, "rpc/mp_preview_done", {
        method: "POST",
        body: JSON.stringify({ _id: photoId, _token: token, _width: width, _height: height, _sha256: sha256, _phash: phash,
                               _preview_w: dims.width, _preview_h: dims.height }),
      }, fetchImpl);
    } catch (e) {
      await bucket.delete(key);
      throw e;
    }
    return json(200, { photo_id: photoId, status });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handlePreviewDone(context.request, context.env);
