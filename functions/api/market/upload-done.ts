/**
 * POST /api/market/upload-done { photo_id }   (Photo Marketplace step 2)
 *
 * As the seller, after their PUT finished. Checks the object in the private bucket:
 *   · not there (yet) → 409, nothing changes (the app may ask again);
 *   · size differs from what they declared → deleted, photo 'failed' (size_mismatch);
 *   · the first bytes are not the declared JPEG / PNG / TIFF → deleted, photo 'failed' (not_an_image);
 *   · else → mp_photo_uploaded: 'queued' for the preview job, with the object's ETag pinned.
 * At most 3 R2 operations (head, 12-byte range read, delete) and 2 database calls.
 */
import { HttpError, UUID_RE, asMember, handleError, json, member, readJson, withCors } from "../video/_lib";
import { isOriginalKey, originals, sniffImage, type MarketEnv } from "./_lib";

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

    const info = (await asMember<Array<{ original_key: string; original_mime: string; original_bytes: number | string }>>(
      env, who.jwt, "rpc/mp_photo_upload_info", { method: "POST", body: JSON.stringify({ _id: photoId }) }, fetchImpl))?.[0];
    if (!info || !isOriginalKey(info.original_key, who.uid, photoId, info.original_mime)) {
      throw new HttpError(404, "MP-REQ-004", "no upload waiting for this photo");
    }
    const mark = (ok: boolean, etag: string, code: string | null) => asMember<string>(env, who.jwt, "rpc/mp_photo_uploaded", {
      method: "POST", body: JSON.stringify({ _id: photoId, _etag: etag, _ok: ok, _fail_code: code }),
    }, fetchImpl);

    const obj = await bucket.head(info.original_key);
    if (!obj) throw new HttpError(409, "MP-UP-001", "the file has not arrived yet — try again in a moment");
    const etag = String(obj.etag ?? "").replace(/"/g, "");
    if (obj.size !== Number(info.original_bytes)) {
      await bucket.delete(info.original_key);
      await mark(false, etag, "size_mismatch");
      return json(422, { error: "MP-UP-002", message: "the file that arrived is not the size you chose — please upload again", status: "failed" });
    }
    const head = await bucket.get(info.original_key, { range: { offset: 0, length: 12 } });
    const kind = head ? sniffImage(new Uint8Array(await head.arrayBuffer())) : null;
    if (kind !== info.original_mime) {
      await bucket.delete(info.original_key);
      await mark(false, etag, "not_an_image");
      return json(422, { error: "MP-UP-003", message: "this file is not a JPEG, PNG or TIFF photo", status: "failed" });
    }
    const status = await mark(true, etag, null);
    return json(200, { photo_id: photoId, status });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleUploadDone(context.request, context.env);
