/**
 * POST /api/market/download { order_id }   (Photo Marketplace step 4)
 *
 * As the BUYER. mp_download_claim (SQL 8040) refuses anyone but the buyer of that order, an unpaid or refunded
 * order, more than 5 downloads, more than one a minute — and logs every download (time, hashed IP, browser).
 * It never hands out a storage key: this Function builds the private key itself from the photo and seller ids
 * (market/orig/<seller>/<photo>.<ext>, the only shape isOriginalKey accepts) and streams the ORIGINAL file from
 * the private bucket. No link to the file ever exists, so nothing can be shared or replayed.
 */
import { HttpError, UUID_RE, asMember, handleError, member, readJson, withCors } from "../video/_lib";
import { MIME_EXT, isOriginalKey, originals, type MarketEnv } from "./_lib";

interface Claim { seller_id: string; photo_id: string; mime: string; licence_no: string; title: string; licence: string; downloads: number; original_etag?: string | null }

/** The stored ETag without quotes, lower case ("" when missing). */
const cleanEtag = (e: unknown) => String(e ?? "").replace(/"/g, "").trim().toLowerCase();

/** "Howrah bridge, monsoon!" → "Howrah-bridge-monsoon" (letters, digits, dashes; never empty). */
export function fileStem(title: string): string {
  const s = String(title ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60);
  return s.replace(/^-|-$/g, "") || "photo";
}

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export function handleDownload(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  return withCors(request, env, () => download(request, env, fetchImpl));
}

async function download(request: Request, env: MarketEnv, fetchImpl: typeof fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const bucket = originals(env);
    const who = await member(request, env, fetchImpl);
    const { order_id: raw } = await readJson<{ order_id?: unknown }>(request);
    const orderId = String(raw ?? "");
    if (!UUID_RE.test(orderId)) throw new HttpError(400, "MP-REQ-001", "order_id must be a lowercase uuid");

    const ip = request.headers.get("cf-connecting-ip") ?? "";
    const claim = (await asMember<Claim[]>(env, who.jwt, "rpc/mp_download_claim", {
      method: "POST",
      body: JSON.stringify({ _order: orderId, _ip_hash: ip ? await sha256Hex(`mp-dl:${ip}`) : null, _ua: (request.headers.get("user-agent") ?? "").slice(0, 300) }),
    }, fetchImpl))?.[0];
    const ext = claim ? MIME_EXT[claim.mime] : undefined;
    if (!claim || !ext) throw new HttpError(404, "MP-DL-005", "purchase not found");
    const key = `market/orig/${claim.seller_id}/${claim.photo_id}.${ext}`;
    if (!isOriginalKey(key, claim.seller_id, claim.photo_id, claim.mime)) throw new HttpError(500, "MP-KEY-001", "refused");

    // The buyer gets exactly the file the preview, the theft scan and the admin's approval were made from: the
    // object's ETag must equal the one recorded when the upload finished (hardening 25 Dec — a seller re-using an
    // upload link to swap the file after review is refused here).
    const want = cleanEtag(claim.original_etag);
    if (!want) throw new HttpError(409, "MP-DL-008", "this file cannot be checked — contact support");
    const obj = await bucket.get(key);
    if (!obj) throw new HttpError(410, "MP-DL-004", "the file is no longer available — contact support");
    if (cleanEtag(obj.etag) !== want) {
      try { await obj.body?.cancel(); } catch { /* nothing to release */ }
      console.error("market download: stored file differs from the approved one", claim.photo_id);
      throw new HttpError(409, "MP-DL-009", "this file changed after it was approved — it cannot be downloaded; contact support");
    }
    const name = `${fileStem(claim.title)}-${claim.licence_no}.${ext === "tif" ? "tif" : ext}`;
    return new Response(obj.body ?? (await obj.arrayBuffer()), {
      status: 200,
      headers: {
        "content-type": claim.mime,
        "content-length": String(obj.size),
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-licence-no": claim.licence_no,
      },
    });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleDownload(context.request, context.env);
