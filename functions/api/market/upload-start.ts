/**
 * POST /api/market/upload-start   (Photo Marketplace step 2)
 * body: { title, description?, tags?, price_std?, price_ext? (whole ₹), price_std_usd?, price_ext_usd? (US cents),
 *         model_release, property_release,
 *         rights_confirmed, mime: image/jpeg|image/png|image/tiff, bytes }
 *
 * As the seller. mp_photo_start (SQL) refuses anyone who is not an approved seller with the switch open, a price
 * not on the list, no rights, wrong type, too big, too many photos. It names the private key; this Function signs
 * ONE PUT for exactly that key, that type and that size, valid 15 min. Answer: { photo_id, url, headers, expires_in }.
 */
import { HttpError, amzDateOf, asMember, handleError, json, member, needEnv, presign, readJson, withCors } from "../video/_lib";
import { MIME_EXT, UPLOAD_URL_TTL_S, isOriginalKey, type MarketEnv } from "./_lib";

/** A price or null (a currency the photo is not sold in). The database checks it against the price list. */
const price = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

interface StartBody {
  title?: unknown; description?: unknown; tags?: unknown; price_std?: unknown; price_ext?: unknown;
  price_std_usd?: unknown; price_ext_usd?: unknown;
  model_release?: unknown; property_release?: unknown; rights_confirmed?: unknown; mime?: unknown; bytes?: unknown;
}

export function handleUploadStart(request: Request, env: MarketEnv, now: Date = new Date(), fetchImpl: typeof fetch = fetch): Promise<Response> {
  return withCors(request, env, () => uploadStart(request, env, now, fetchImpl));
}

async function uploadStart(request: Request, env: MarketEnv, now: Date, fetchImpl: typeof fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    // the lane's signing setup first: a missing variable refuses BEFORE a row is made
    const host = `${needEnv(env, "R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
    const bucketName = needEnv(env, "R2_BUCKET");
    const keyId = needEnv(env, "R2_UPLOAD_KEY_ID");
    const secret = needEnv(env, "R2_UPLOAD_KEY_SECRET");
    const who = await member(request, env, fetchImpl);
    const b = await readJson<StartBody>(request);
    const mime = String(b.mime ?? "");
    const bytes = Number(b.bytes);
    if (!MIME_EXT[mime]) throw new HttpError(400, "MP-REQ-002", "MP-PHOTO-021: the file must be JPEG, PNG or TIFF");
    if (!Number.isSafeInteger(bytes) || bytes < 1) throw new HttpError(400, "MP-REQ-003", "MP-PHOTO-022: the file size is missing");
    const tags = Array.isArray(b.tags) ? b.tags.map((t) => String(t)).slice(0, 40) : [];

    const rows = await asMember<Array<{ photo_id: string; original_key: string }>>(env, who.jwt, "rpc/mp_photo_start", {
      method: "POST",
      body: JSON.stringify({
        _title: String(b.title ?? ""), _description: b.description == null ? null : String(b.description), _tags: tags,
        _price_std: price(b.price_std), _price_ext: price(b.price_ext),
        _price_std_usd: price(b.price_std_usd), _price_ext_usd: price(b.price_ext_usd), _model_release: b.model_release === true,
        _property_release: b.property_release === true, _rights_confirmed: b.rights_confirmed === true, _mime: mime, _bytes: bytes,
      }),
    }, fetchImpl);
    const row = rows?.[0];
    if (!row || !isOriginalKey(row.original_key, who.uid, row.photo_id, mime)) {
      throw new HttpError(500, "MP-KEY-001", "the database named a key outside market/orig/ — refused");
    }
    const headers = { "content-type": mime };
    const url = await presign({
      method: "PUT", host, path: `/${bucketName}/${row.original_key}`, region: "auto", service: "s3",
      accessKeyId: keyId, secretAccessKey: secret, amzDate: amzDateOf(now), expires: UPLOAD_URL_TTL_S,
      headers: { ...headers, "content-length": String(bytes) },
    });
    return json(200, { photo_id: row.photo_id, url, headers, bytes, expires_in: UPLOAD_URL_TTL_S });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleUploadStart(context.request, context.env);
