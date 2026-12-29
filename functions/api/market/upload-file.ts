/**
 * POST /api/market/upload-file?photo=<photo_id>   (Owner order 29 Dec 2026: "Carry on + closed page")
 * body: the photo file itself, content-type = its type
 *
 * As the seller, for a photo upload-start already made (status 'uploading'). The file streams through to the private
 * bucket and is checked and confirmed in the same request, so nothing is left to do when the site is closed.
 *
 * Why it goes through our own address and not straight to R2 with the signed link: a browser finishes an upload after
 * the page is closed (Background Fetch) only when the request needs no CORS preflight; a PUT to R2 always needs one
 * and is refused at once (measured in Chrome 159, 29 Dec 2026). It also needs no link that runs out after 15 minutes.
 *
 * The key, the type and the size come from the database, never from the request. A cut connection stores nothing (R2
 * writes an object only when all its bytes arrived). Cloudflare takes up to 100 MB per request.
 */
import { HttpError, UUID_RE, handleError, json, member, withCors } from "../video/_lib";
import { confirmUpload, originals, uploadInfo, type MarketEnv } from "./_lib";

export function handleUploadFile(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  return withCors(request, env, () => uploadFile(request, env, fetchImpl));
}

async function uploadFile(request: Request, env: MarketEnv, fetchImpl: typeof fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const bucket = originals(env);
    const who = await member(request, env, fetchImpl);
    const photoId = new URL(request.url).searchParams.get("photo") ?? "";
    if (!UUID_RE.test(photoId)) throw new HttpError(400, "MP-REQ-001", "photo must be a lowercase uuid");
    const info = await uploadInfo(env, who, photoId, fetchImpl);

    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== info.original_mime) throw new HttpError(415, "MP-UP-004", "this is not the kind of file you chose");
    // refused before a byte is stored; nothing is marked as failed, the right file can still come
    if (!request.body || Number(request.headers.get("content-length")) !== Number(info.original_bytes)) {
      throw new HttpError(400, "MP-UP-005", "this is not the size of the file you chose");
    }
    await bucket.put(info.original_key, request.body, { httpMetadata: { contentType: info.original_mime } });
    return json(200, { photo_id: photoId, status: await confirmUpload(bucket, env, who, photoId, info, fetchImpl) });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleUploadFile(context.request, context.env);
