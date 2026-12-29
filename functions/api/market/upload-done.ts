/**
 * POST /api/market/upload-done { photo_id }   (Photo Marketplace step 2)
 *
 * As the seller: did the file arrive? Checks the object in the private bucket and sends the photo on (confirmUpload,
 * _lib.ts). Asked by pages that sent the file with the signed link, and by a page that comes back to an upload the
 * browser finished alone. At most 3 R2 operations (head, 12-byte range read, delete) and 2 database calls.
 */
import { HttpError, UUID_RE, handleError, json, member, readJson, withCors } from "../video/_lib";
import { confirmUpload, originals, uploadInfo, type MarketEnv } from "./_lib";

export function handleUploadDone(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  return withCors(request, env, () => uploadDone(request, env, fetchImpl));
}

async function uploadDone(request: Request, env: MarketEnv, fetchImpl: typeof fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const bucket = originals(env);
    const who = await member(request, env, fetchImpl);
    const { photo_id: raw } = await readJson<{ photo_id?: unknown }>(request);
    const photoId = String(raw ?? "");
    if (!UUID_RE.test(photoId)) throw new HttpError(400, "MP-REQ-001", "photo_id must be a lowercase uuid");
    const info = await uploadInfo(env, who, photoId, fetchImpl);
    return json(200, { photo_id: photoId, status: await confirmUpload(bucket, env, who, photoId, info, fetchImpl) });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleUploadDone(context.request, context.env);
