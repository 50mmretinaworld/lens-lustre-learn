/**
 * POST /api/market/preview/claim   (Photo Marketplace step 2 · preview job, converter account only)
 *
 * mp_preview_claim (SQL, converter only) hands out the oldest queued photo with a one-time token. This Function
 * re-checks the original in the private bucket (there, same size, same ETag as at upload) and signs ONE GET for
 * it, pinned with If-Match, valid 10 minutes. Original gone or changed → the photo fails (download_failed).
 * Answer: { job: null } or { job: { photo_id, claim_token, mime, bytes }, source: { url, headers } }.
 * Server to server only: no CORS.
 */
import { HttpError, amzDateOf, asMember, handleError, json, member, needEnv, presign } from "../../video/_lib";
import { ORIGINAL_GET_TTL_S, isOriginalKey, originals, type MarketEnv } from "../_lib";

interface Claimed { photo_id: string; original_key: string; original_mime: string; original_bytes: number | string; original_etag: string | null; claim_token: string }

export async function handlePreviewClaim(request: Request, env: MarketEnv, now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const bucket = originals(env);
    const host = `${needEnv(env, "R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
    const bucketName = needEnv(env, "R2_BUCKET");
    const keyId = needEnv(env, "R2_UPLOAD_KEY_ID");
    const secret = needEnv(env, "R2_UPLOAD_KEY_SECRET");
    const who = await member(request, env, fetchImpl);
    const job = (await asMember<Claimed[]>(env, who.jwt, "rpc/mp_preview_claim", { method: "POST", body: "{}" }, fetchImpl))?.[0];
    if (!job) return json(200, { job: null });

    const fail = () => asMember<string>(env, who.jwt, "rpc/mp_preview_fail", {
      method: "POST", body: JSON.stringify({ _id: job.photo_id, _token: job.claim_token, _code: "download_failed" }),
    }, fetchImpl);
    if (!isOriginalKey(job.original_key, undefined, job.photo_id, job.original_mime)) {
      await fail();
      throw new HttpError(500, "MP-KEY-001", "the database named a key outside market/orig/ — refused");
    }
    const obj = await bucket.head(job.original_key);
    const etag = String(obj?.etag ?? "").replace(/"/g, "");
    // The recorded ETag is required (hardening 25 Dec): the preview is made only from the exact file the upload
    // check accepted, and the buyer's download later refuses any other file.
    if (!obj || obj.size !== Number(job.original_bytes) || !job.original_etag || etag !== job.original_etag) {
      await fail();
      return json(409, { error: "MP-JOB-010", message: "the original is missing or changed — the photo was failed", photo_id: job.photo_id });
    }
    const headers = { "if-match": `"${etag}"` };
    const url = await presign({
      method: "GET", host, path: `/${bucketName}/${job.original_key}`, region: "auto", service: "s3",
      accessKeyId: keyId, secretAccessKey: secret, amzDate: amzDateOf(now), expires: ORIGINAL_GET_TTL_S, headers,
    });
    return json(200, {
      job: { photo_id: job.photo_id, claim_token: job.claim_token, mime: job.original_mime, bytes: Number(job.original_bytes) },
      source: { url, headers, expires_in: ORIGINAL_GET_TTL_S },
    });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handlePreviewClaim(context.request, context.env);
