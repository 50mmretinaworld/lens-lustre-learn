/**
 * POST /api/market/download { order_id }   (Photo Marketplace step 4)
 *
 * As the BUYER. mp_download_claim (SQL 8040) refuses anyone but the buyer of that order, an unpaid or refunded
 * order, more than 5 downloads, more than one a minute — and logs every download (time, hashed IP, browser).
 * It never hands out a storage key: this Function builds the private key itself from the photo and seller ids
 * (market/orig/<seller>/<photo>.<ext>, the only shape isOriginalKey accepts) and streams the ORIGINAL file from
 * the private bucket. No link to the file ever exists, so nothing can be shared or replayed.
 *
 * FILE PLAN (Owner 26 Dec 2026, SQL 20261226_8110): the preview job wrote down where the location sits anywhere in the
 * file and where the buyer's licence number goes (shared/marketFilePlan.mjs). The file is streamed through that plan;
 * content-length is the new size. Header x-licence-in-file: 1. Only a photo without a plan (made ready before 8110)
 * takes the older path described next.
 *
 * GPS (Owner 25 Dec 2026, Admin switch mp_settings.remove_gps, SQL 20261225_8090, default ON): when ON, the GPS
 * location is removed from the first GPS_HEAD_BYTES of the file IN PLACE (gps.ts: same length, camera details kept)
 * and the rest streams untouched, so content-length stays the object's size. A failed switch read counts as ON.
 * Header x-gps-removed: 1 when a location was removed, else 0. OFF → the file exactly as uploaded.
 */
import { HttpError, UUID_RE, asMember, handleError, member, readJson, withCors, type R2ObjectLike } from "../video/_lib";
import { MIME_EXT, isOriginalKey, originals, type MarketEnv } from "./_lib";
import { scrubGps } from "./gps";
import { createPatcher, type FilePlan } from "../../../shared/marketFilePlan.mjs";

/** How much of the start of the file is checked for a GPS location (EXIF / XMP sit before the image data). */
export const GPS_HEAD_BYTES = 256 * 1024;

interface Claim { seller_id: string; photo_id: string; mime: string; licence_no: string; title: string; licence: string; downloads: number; original_etag?: string | null; file_plan?: FilePlan | null }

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

/** The Admin switch, read with the buyer's JWT (members may read mp_settings). A failed read counts as ON. */
async function removeGpsOn(env: MarketEnv, jwt: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const rows = await asMember<Array<{ remove_gps?: unknown }> | null>(env, jwt, "mp_settings?select=remove_gps", { method: "GET" }, fetchImpl);
    return rows?.[0]?.remove_gps !== false;
  } catch (e) {
    console.error("market download: GPS switch not readable, removing GPS", e instanceof Error ? e.message : String(e));
    return true;
  }
}

/**
 * The object's bytes with the GPS location removed from its first GPS_HEAD_BYTES, same length. Streams: only the
 * head is held in memory; everything after it is passed through as R2 sends it.
 */
async function scrubbedBody(obj: R2ObjectLike, mime: string, photoId: string): Promise<{ body: ReadableStream<Uint8Array> | Uint8Array; removed: boolean }> {
  const log = (note?: string) => { if (note) console.warn("market download: GPS check", photoId, note); };
  if (!obj.body) { // test doubles / a binding without streams: the whole file is in memory anyway
    const all = new Uint8Array(await obj.arrayBuffer());
    const r = scrubGps(all.subarray(0, GPS_HEAD_BYTES), mime);
    log(r.note);
    if (!r.removed) return { body: all, removed: false };
    const out = new Uint8Array(all);
    out.set(r.bytes, 0);
    return { body: out, removed: true };
  }

  const reader = (obj.body as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  let ended = false;
  while (got < GPS_HEAD_BYTES) {
    const step = await reader.read();
    if (step.done) { ended = true; break; }
    parts.push(step.value);
    got += step.value.length;
  }
  const first = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { first.set(p, at); at += p.length; }
  const headLen = Math.min(GPS_HEAD_BYTES, got);
  const r = scrubGps(first.subarray(0, headLen), mime);
  log(r.note);
  const head = r.bytes;            // scrubbed copy, or the original head when nothing was removed
  const extra = first.subarray(headLen);

  const out = new ReadableStream<Uint8Array>({
    start(c) {
      if (head.length) c.enqueue(head);
      if (extra.length) c.enqueue(extra);
      if (ended) c.close();
    },
    async pull(c) {
      const step = await reader.read();
      if (step.done) c.close(); else c.enqueue(step.value);
    },
    cancel(reason) { return reader.cancel(reason); },
  });
  // On Workers a FixedLengthStream keeps the exact content-length (and fails the response if the length differs).
  const Fixed = (globalThis as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }).FixedLengthStream;
  if (!Fixed) return { body: out, removed: r.removed };
  const fixed = new Fixed(obj.size);
  void out.pipeTo(fixed.writable).catch(() => { /* the client went away or R2 failed: the response errors */ });
  return { body: fixed.readable, removed: r.removed };
}

/** The object's bytes changed as its plan says. Throws before anything is sent when the plan does not fit. */
function plannedBody(obj: R2ObjectLike, plan: FilePlan, gps: boolean, licence: string): { body: ReadableStream<Uint8Array>; size: number } {
  const p = createPatcher(plan, { gps, licence, fileSize: obj.size });
  const send = (c: ReadableStreamDefaultController<Uint8Array> | TransformStreamDefaultController<Uint8Array>, parts: Uint8Array[]) => { for (const x of parts) if (x.length) c.enqueue(x); };
  const source: ReadableStream<Uint8Array> = obj.body
    ? (obj.body as ReadableStream<Uint8Array>)
    : new ReadableStream<Uint8Array>({ async start(c) { c.enqueue(new Uint8Array(await obj.arrayBuffer())); c.close(); } });
  const out = source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, c) { send(c, p.push(chunk)); },
    flush(c) { send(c, p.end()); },
  }));
  const Fixed = (globalThis as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }).FixedLengthStream;
  if (!Fixed) return { body: out, size: p.size };
  const fixed = new Fixed(p.size);
  void out.pipeTo(fixed.writable).catch(() => { /* the client went away or R2 failed: the response errors */ });
  return { body: fixed.readable, size: p.size };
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
    // Admin switch "Remove GPS location from the buyer's file" (default ON). OFF → the file exactly as uploaded.
    const gpsOn = await removeGpsOn(env, who.jwt, fetchImpl);
    let body: ReadableStream<Uint8Array> | Uint8Array | ArrayBuffer;
    let removed = false;
    let size = obj.size;
    if (claim.file_plan) {
      try {
        ({ body, size } = plannedBody(obj, claim.file_plan, gpsOn, claim.licence_no));
      } catch (e) {
        try { await obj.body?.cancel(); } catch { /* nothing to release */ }
        console.error("market download: the plan does not fit the file", claim.photo_id, e instanceof Error ? e.message : String(e));
        throw new HttpError(409, "MP-DL-011", "this file cannot be prepared — contact support");
      }
      removed = gpsOn && claim.file_plan.gps;
    } else if (gpsOn) {
      ({ body, removed } = await scrubbedBody(obj, claim.mime, claim.photo_id));
    } else {
      body = (obj.body as ReadableStream<Uint8Array> | undefined) ?? (await obj.arrayBuffer());
    }
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": claim.mime,
        "content-length": String(size),
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-licence-no": claim.licence_no,
        "x-gps-removed": removed ? "1" : "0",
        "x-licence-in-file": claim.file_plan ? "1" : "0",
      },
    });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleDownload(context.request, context.env);
