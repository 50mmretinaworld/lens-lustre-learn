// @vitest-environment node
// (Pages Functions run on Workers, not in a browser; node also gives sharp / exifr / streams one realm.)
import { beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import exifr from "exifr";
import { handleUploadStart } from "../../../../functions/api/market/upload-start";
import { handleUploadDone } from "../../../../functions/api/market/upload-done";
import { handleUploadFile } from "../../../../functions/api/market/upload-file";
import { handlePreviewClaim } from "../../../../functions/api/market/preview/claim";
import { handlePreviewDone } from "../../../../functions/api/market/preview/done";
import { handlePreviewPlan, PLAN_MAX_BYTES } from "../../../../functions/api/market/preview/plan";
import { inflateSync } from "node:zlib";
import { planFile } from "../../../../shared/marketFilePlan.mjs";
import { handleSweep } from "../../../../functions/api/market/sweep";
import { isOriginalKey, sniffImage } from "../../../../functions/api/market/_lib";
import { GPS_HEAD_BYTES, fileStem, handleDownload } from "../../../../functions/api/market/download";
import { feeInOrderCurrency } from "../../../../supabase/functions/_shared/razorpayFee";

const S = "11111111-1111-4111-8111-111111111111";   // seller
const P = "22222222-2222-4222-8222-222222222222";   // photo
const T = "33333333-3333-4333-8333-333333333333";   // claim token
const KEY = `market/orig/${S}/${P}.jpg`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

function webp(w: number, h: number): Uint8Array {
  const head = [..."RIFF"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [..."WEBPVP8X"].map((c) => c.charCodeAt(0)),
    [0, 0, 0, 0, 0, 0, 0, 0, (w - 1) & 0xff, ((w - 1) >> 8) & 0xff, 0, (h - 1) & 0xff, ((h - 1) >> 8) & 0xff, 0]);
  return new Uint8Array(head);
}

type FakeObject = { size: number; etag?: string; head?: Uint8Array; chunk?: number };

/** `rest`: answers for GET /rest/v1/<table> (an Error → HTTP 500). The marketplace settings default to GPS removal ON. */
function setup(rpc: Record<string, unknown> = {}, obj: FakeObject | null = { size: 5_000_000, etag: "e1", head: JPEG },
               rest: Record<string, unknown> = { mp_settings: [{ remove_gps: true }] }) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const puts: string[] = [];
  const deletes: string[] = [];
  const reads: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) return new Response(JSON.stringify({ id: S }), { status: 200 });
    const t = /\/rest\/v1\/([a-z_]+)\?/.exec(u);
    if (t && t[1] in rest) {
      reads.push(u.slice(u.indexOf("/rest/v1/") + 9));
      const a = rest[t[1]];
      if (a instanceof Error) return new Response(JSON.stringify({ message: a.message }), { status: 500 });
      return new Response(JSON.stringify(a), { status: 200 });
    }
    const m = /\/rpc\/([a-z_]+)$/.exec(u);
    if (m) {
      calls.push(m[1]);
      bodies[m[1]] = JSON.parse(String(init?.body ?? "{}"));
      const a = rpc[m[1]];
      if (a instanceof Error) return new Response(JSON.stringify({ message: a.message }), { status: 400 });
      return new Response(JSON.stringify(a ?? null), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  const bucket = {
    head: async () => (obj ? { size: obj.size, etag: obj.etag } : null),
    get: async () => (obj ? {
      size: obj.size, etag: obj.etag, arrayBuffer: async () => (obj.head ?? JPEG).buffer as ArrayBuffer,
      // `chunk`: stream the bytes in pieces of that size, as the real R2 binding does
      ...(obj.chunk ? { body: new ReadableStream<Uint8Array>({
        start(c) {
          const all = obj.head ?? JPEG;
          for (let i = 0; i < all.length; i += obj.chunk!) c.enqueue(all.slice(i, i + obj.chunk!));
          c.close();
        },
      }) } : {}),
    } : null),
    put: async (k: string) => { puts.push(k); return {}; },
    delete: async (k: string | string[]) => { deletes.push(String(k)); },
    list: async () => ({ objects: [], truncated: false }),
  };
  const env = {
    SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst", SUPABASE_ANON_KEY: "anon", MEDIA: bucket, PHOTOS: bucket,
    R2_ACCOUNT_ID: "acct", R2_BUCKET: "50mm-staging-video", R2_UPLOAD_KEY_ID: "kid", R2_UPLOAD_KEY_SECRET: "secret",
  };
  const post = (path: string, body: unknown) => new Request(`https://site.example${path}`, {
    method: "POST", headers: { authorization: "Bearer jwt", "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { calls, bodies, puts, deletes, reads, env: env as never, fetchImpl, post };
}

const START = { title: "Dusk", price_std: 499, price_ext: 1999, rights_confirmed: true, mime: "image/jpeg", bytes: 5_000_000 };

describe("marketplace keys and file sniffing", () => {
  it("accepts only the exact original shape for that seller, photo and type", () => {
    expect(isOriginalKey(KEY, S, P, "image/jpeg")).toBe(true);
    expect(isOriginalKey(KEY, S, P, "image/png")).toBe(false);
    expect(isOriginalKey(`upload/source/${P}/source`)).toBe(false);
    expect(isOriginalKey(`market/orig/${S}/${P}.jpg/../x`)).toBe(false);
    expect(isOriginalKey(KEY, P, P)).toBe(false);
  });
  it("reads JPEG, PNG and TIFF magic bytes, nothing else", () => {
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImage(new Uint8Array([0x49, 0x49, 0x2a, 0x00]))).toBe("image/tiff");
    expect(sniffImage(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBe(null);
  });
});

describe("upload-start", () => {
  it("signs one PUT for the key the database named, with that type and size", async () => {
    const s = setup({ mp_photo_start: [{ photo_id: P, original_key: KEY }] });
    const res = await handleUploadStart(s.post("/api/market/upload-start", START), s.env, new Date("2026-12-24T10:00:00Z"), s.fetchImpl);
    expect(res.status).toBe(200);
    const b = await res.json() as { photo_id: string; url: string; headers: Record<string, string> };
    expect(b.photo_id).toBe(P);
    expect(b.url).toContain(`/50mm-staging-video/${KEY}?`);
    expect(b.url).toContain("X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost");
    expect(b.headers).toEqual({ "content-type": "image/jpeg" });
    expect((s.bodies.mp_photo_start as Record<string, unknown>)._rights_confirmed).toBe(true);
  });
  it("refuses a key outside market/orig/ even if the database names it", async () => {
    const s = setup({ mp_photo_start: [{ photo_id: P, original_key: `upload/source/${P}/source` }] });
    const res = await handleUploadStart(s.post("/api/market/upload-start", START), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(500);
  });
  it("refuses a GIF before asking the database", async () => {
    const s = setup();
    const res = await handleUploadStart(s.post("/api/market/upload-start", { ...START, mime: "image/gif" }), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(400);
    expect(s.calls).toEqual([]);
  });
  it("passes the database refusal through (e.g. not an approved seller)", async () => {
    const s = setup({ mp_photo_start: new Error("MP-PHOTO-004: only approved photographers can do this") });
    const res = await handleUploadStart(s.post("/api/market/upload-start", START), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toMatch(/^MP-PHOTO-004/);
  });
});

describe("upload-done", () => {
  const info = { mp_photo_upload_info: [{ original_key: KEY, original_mime: "image/jpeg", original_bytes: 5_000_000 }], mp_photo_uploaded: "queued" };
  it("queues a JPEG of the declared size, pinning its ETag", async () => {
    const s = setup(info);
    const res = await handleUploadDone(s.post("/api/market/upload-done", { photo_id: P }), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(s.bodies.mp_photo_uploaded).toEqual({ _id: P, _etag: "e1", _ok: true, _fail_code: null });
    expect(s.deletes).toEqual([]);
  });
  it("not arrived yet: 409, nothing changed", async () => {
    const s = setup(info, null);
    const res = await handleUploadDone(s.post("/api/market/upload-done", { photo_id: P }), s.env, s.fetchImpl);
    expect(res.status).toBe(409);
    expect(s.calls).not.toContain("mp_photo_uploaded");
  });
  it("wrong size: deleted and failed", async () => {
    const s = setup(info, { size: 123, etag: "e1" });
    const res = await handleUploadDone(s.post("/api/market/upload-done", { photo_id: P }), s.env, s.fetchImpl);
    expect(res.status).toBe(422);
    expect(s.deletes).toEqual([KEY]);
    expect((s.bodies.mp_photo_uploaded as Record<string, unknown>)._fail_code).toBe("size_mismatch");
  });
  it("not really a JPEG: deleted and failed", async () => {
    const s = setup(info, { size: 5_000_000, etag: "e1", head: new Uint8Array([0x47, 0x49, 0x46, 0x38, 0, 0, 0, 0, 0, 0, 0, 0]) });
    const res = await handleUploadDone(s.post("/api/market/upload-done", { photo_id: P }), s.env, s.fetchImpl);
    expect(res.status).toBe(422);
    expect(s.deletes).toEqual([KEY]);
    expect((s.bodies.mp_photo_uploaded as Record<string, unknown>)._fail_code).toBe("not_an_image");
  });
});

describe("upload-file (the upload that needs no page, Owner 29 Dec 2026)", () => {
  const info = { mp_photo_upload_info: [{ original_key: KEY, original_mime: "image/jpeg", original_bytes: 5_000_000 }], mp_photo_uploaded: "queued" };
  const put = (type = "image/jpeg", bytes = 5_000_000, photo = P) => new Request(`https://site.example/api/market/upload-file?photo=${photo}`, {
    method: "POST", headers: { authorization: "Bearer jwt", "content-type": type, "content-length": String(bytes) }, body: JPEG,
  });
  it("stores the file under the key from the database and confirms it in the same request", async () => {
    const s = setup(info);
    const res = await handleUploadFile(put(), s.env, s.fetchImpl);
    expect(await res.json()).toEqual({ photo_id: P, status: "queued" });
    expect(s.puts).toEqual([KEY]);
    expect(s.calls).toContain("mp_photo_uploaded");
  });
  it("refuses another type, another size and a bad id before a byte is stored", async () => {
    const s = setup(info);
    expect((await handleUploadFile(put("image/png"), s.env, s.fetchImpl)).status).toBe(415);
    expect((await handleUploadFile(put("image/jpeg", 12), s.env, s.fetchImpl)).status).toBe(400);
    expect((await handleUploadFile(put("image/jpeg", 5_000_000, "x"), s.env, s.fetchImpl)).status).toBe(400);
    expect(s.puts).toEqual([]);
  });
  it("stores nothing for a photo that is not this member's", async () => {
    const s = setup({ mp_photo_upload_info: [] });
    expect((await handleUploadFile(put(), s.env, s.fetchImpl)).status).toBeGreaterThanOrEqual(400);
    expect(s.puts).toEqual([]);
  });
});

describe("preview job routes", () => {
  it("claim: signs an If-Match GET for the original", async () => {
    const s = setup({ mp_preview_claim: [{ photo_id: P, original_key: KEY, original_mime: "image/jpeg", original_bytes: 5_000_000, original_etag: "e1", claim_token: T }] });
    const res = await handlePreviewClaim(s.post("/api/market/preview/claim", {}), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(200);
    const b = await res.json() as { job: { photo_id: string }; source: { url: string; headers: Record<string, string> } };
    expect(b.job.photo_id).toBe(P);
    expect(b.source.headers).toEqual({ "if-match": '"e1"' });
    expect(b.source.url).toContain(`/${KEY}?`);
  });
  it("claim: a changed original fails the photo", async () => {
    const s = setup({ mp_preview_claim: [{ photo_id: P, original_key: KEY, original_mime: "image/jpeg", original_bytes: 5_000_000, original_etag: "OLD", claim_token: T }], mp_preview_fail: "failed" });
    const res = await handlePreviewClaim(s.post("/api/market/preview/claim", {}), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(409);
    expect(s.calls).toContain("mp_preview_fail");
  });
  it("claim: no recorded ETag fails the photo (never previews an unchecked file)", async () => {
    const s = setup({ mp_preview_claim: [{ photo_id: P, original_key: KEY, original_mime: "image/jpeg", original_bytes: 5_000_000, original_etag: null, claim_token: T }], mp_preview_fail: "failed" });
    const res = await handlePreviewClaim(s.post("/api/market/preview/claim", {}), s.env, new Date(), s.fetchImpl);
    expect(res.status).toBe(409);
    expect(s.calls).toContain("mp_preview_fail");
  });

  const done = (w: number, h: number, body: Uint8Array) => new Request(
    `https://site.example/api/market/preview/done?photo_id=${P}&token=${T}&width=${w}&height=${h}&sha256=${"a".repeat(64)}&phash=${"b".repeat(16)}`,
    { method: "PUT", headers: { authorization: "Bearer jwt" }, body });

  it("done: nothing is written without a live claim", async () => {
    const s = setup({ mp_preview_check: false });
    const res = await handlePreviewDone(done(4000, 3000, webp(1200, 900)), s.env, s.fetchImpl);
    expect(res.status).toBe(404);
    expect(s.puts).toEqual([]);
  });
  it("done: a preview of the wrong size or shape is refused", async () => {
    const s = setup({ mp_preview_check: true });
    expect((await handlePreviewDone(done(4000, 3000, webp(1600, 1200)), s.env, s.fetchImpl)).status).toBe(422);
    expect((await handlePreviewDone(done(4000, 3000, webp(1200, 1200)), s.env, s.fetchImpl)).status).toBe(422);
    expect((await handlePreviewDone(done(4000, 3000, new Uint8Array(64)), s.env, s.fetchImpl)).status).toBe(415);
    expect(s.puts).toEqual([]);
  });
  it("done: stores market/preview/<photo>.webp, then records it", async () => {
    const s = setup({ mp_preview_check: true, mp_preview_done: "review" });
    const res = await handlePreviewDone(done(4000, 3000, webp(1200, 900)), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(s.puts).toEqual([`market/preview/${P}.webp`]);
    expect(s.bodies.mp_preview_done).toMatchObject({ _preview_w: 1200, _preview_h: 900, _width: 4000, _height: 3000 });
  });
  it("done: if recording fails, the preview is deleted again", async () => {
    const s = setup({ mp_preview_check: true, mp_preview_done: new Error("MP-JOB-002: claim not found or expired") });
    const res = await handlePreviewDone(done(4000, 3000, webp(1200, 900)), s.env, s.fetchImpl);
    expect(res.status).toBe(409);
    expect(s.deletes).toEqual([`market/preview/${P}.webp`]);
  });
  it("sweep: deletes only marketplace-shaped keys", async () => {
    const s = setup({
      mp_sweep_list: [
        { photo_id: P, original_key: KEY, preview_key: `market/preview/${P}.webp` },
        { photo_id: T, original_key: "post-images/x/posts/a.webp", preview_key: null },
      ],
      mp_sweep_done: 1,
    });
    const res = await handleSweep(s.post("/api/market/sweep", {}), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(s.deletes).toEqual([KEY, `market/preview/${P}.webp`]);
    expect(s.bodies.mp_sweep_done).toEqual({ _ids: [P] });
  });
});

describe("download (step 4, 20261224_8040)", () => {
  const O = "44444444-4444-4444-8444-444444444444";
  const CLAIM = [{ seller_id: S, photo_id: P, mime: "image/jpeg", licence_no: "50MM-2026-000001", title: "Dusk over Kolkata!", licence: "standard", downloads: 1, download_limit: 5, original_etag: "e1" }];

  function withGets(s: ReturnType<typeof setup>) {
    const gets: string[] = [];
    const media = (s.env as unknown as { MEDIA: { get: (k: string) => Promise<unknown> } }).MEDIA;
    const orig = media.get;
    media.get = async (k: string) => { gets.push(k); return orig(k); };
    return gets;
  }

  it("streams the original from the key it builds itself, named with the licence number", async () => {
    const s = setup({ mp_download_claim: CLAIM });
    const gets = withGets(s);
    const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(gets).toEqual([KEY]);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Dusk-over-Kolkata-50MM-2026-000001.jpg"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect((s.bodies.mp_download_claim as Record<string, unknown>)._order).toBe(O);
  });
  it("passes the database refusal through and reads no file (e.g. 6th download)", async () => {
    const s = setup({ mp_download_claim: new Error("MP-DL-003: all 5 downloads used") });
    const gets = withGets(s);
    const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(gets).toEqual([]);
  });
  it("refuses a file swapped after approval (stored ETag differs from the recorded one)", async () => {
    const s = setup({ mp_download_claim: CLAIM }, { size: 5_000_000, etag: "e2-swapped", head: JPEG });
    const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
    expect(res.status).toBe(409);
    expect(await res.text()).toMatch(/MP-DL-009/);
  });
  it("refuses when the database has no recorded ETag (and reads no file)", async () => {
    const s = setup({ mp_download_claim: [{ ...CLAIM[0], original_etag: null }] });
    const gets = withGets(s);
    const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
    expect(res.status).toBe(409);
    expect(gets).toEqual([]);
  });
  it("refuses a bad order id before asking the database", async () => {
    const s = setup({ mp_download_claim: CLAIM });
    const res = await handleDownload(s.post("/api/market/download", { order_id: "../x" }), s.env, s.fetchImpl);
    expect(res.status).toBe(400);
    expect(s.calls).not.toContain("mp_download_claim");
  });
  it("file names keep only safe characters", () => {
    expect(fileStem("  Rain / Howrah: bridge  ")).toBe("Rain-Howrah-bridge");
    expect(fileStem("!!!")).toBe("photo");
  });

  describe("Admin switch: remove GPS location from the buyer's file (20261225_8090)", () => {
    let SRC: Uint8Array;
    beforeAll(async () => {
      // > GPS_HEAD_BYTES, so the head is scrubbed and the rest streams through untouched
      const buf = await sharp({ create: { width: 900, height: 900, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
        .withExif({ IFD0: { Make: "Canon", Model: "EOS R5" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 1234/100", GPSLongitudeRef: "E", GPSLongitude: "88/1 21/1 5678/100" } })
        .jpeg({ quality: 95 }).toBuffer();
      SRC = new Uint8Array(buf);
    });
    const bytesOf = async (res: Response) => new Uint8Array(await res.arrayBuffer());

    it("ON: GPS removed from the streamed file, same content-length, camera kept, one R2 read", async () => {
      expect(SRC.length).toBeGreaterThan(GPS_HEAD_BYTES);
      expect((await exifr.gps(Buffer.from(SRC)))?.latitude).toBeCloseTo(22.5701, 3);
      const s = setup({ mp_download_claim: CLAIM }, { size: SRC.length, etag: "e1", head: SRC, chunk: 65_536 });
      const gets = withGets(s);
      const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-gps-removed")).toBe("1");
      expect(res.headers.get("content-length")).toBe(String(SRC.length));
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(s.reads).toEqual(["mp_settings?select=remove_gps"]);
      expect(gets).toEqual([KEY]);
      const got = await bytesOf(res);
      expect(got.length).toBe(SRC.length);
      expect(Buffer.from(got.subarray(GPS_HEAD_BYTES)).equals(Buffer.from(SRC.subarray(GPS_HEAD_BYTES)))).toBe(true);
      expect(await exifr.gps(Buffer.from(got)).catch(() => undefined)).toBeUndefined();
      expect((await exifr.parse(Buffer.from(got)))?.Make).toBe("Canon");
      expect((await sharp(Buffer.from(got)).metadata()).width).toBe(900);
    });
    it("OFF: the buyer gets the file byte-for-byte as uploaded", async () => {
      const s = setup({ mp_download_claim: CLAIM }, { size: SRC.length, etag: "e1", head: SRC, chunk: 65_536 }, { mp_settings: [{ remove_gps: false }] });
      const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-gps-removed")).toBe("0");
      expect(Buffer.from(await bytesOf(res)).equals(Buffer.from(SRC))).toBe(true);
    });
    it("switch not readable: treated as ON (GPS removed)", async () => {
      const s = setup({ mp_download_claim: CLAIM }, { size: SRC.length, etag: "e1", head: SRC }, { mp_settings: new Error("boom") });
      const res = await handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-gps-removed")).toBe("1");
      const got = await bytesOf(res);
      expect(got.length).toBe(SRC.length);
      expect(await exifr.gps(Buffer.from(got)).catch(() => undefined)).toBeUndefined();
    });
  });
});

describe("preview/plan and a download with a plan (20261226_8110)", () => {
  const O = "44444444-4444-4444-8444-444444444444";
  const LICENCE = "50MM-2026-000001-ABCD";
  let SRC: Uint8Array;
  let PLAN: ReturnType<typeof planFile>;
  beforeAll(async () => {
    SRC = new Uint8Array(await sharp({ create: { width: 900, height: 900, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 60 } } })
      .withExif({ IFD0: { Make: "Canon" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 1234/100", GPSLongitudeRef: "E", GPSLongitude: "88/1 21/1 5678/100" } })
      .jpeg({ quality: 95 }).toBuffer());
    PLAN = planFile(SRC, "image/jpeg", (b: Uint8Array) => inflateSync(b));
  });
  const claim = (plan: unknown) => [{ seller_id: S, photo_id: P, mime: "image/jpeg", licence_no: LICENCE, title: "Dusk", licence: "standard", downloads: 1, download_limit: 5, original_etag: "e1", file_plan: plan }];
  const get = async (plan: unknown, removeGps = true, src = SRC) => {
    const s = setup({ mp_download_claim: claim(plan) }, { size: src.length, etag: "e1", head: src, chunk: 65_536 }, { mp_settings: [{ remove_gps: removeGps }] });
    return handleDownload(s.post("/api/market/download", { order_id: O }), s.env, s.fetchImpl);
  };

  it("switch ON: location gone, licence number in the file, camera and picture kept, exact length", async () => {
    const res = await get(PLAN);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-gps-removed")).toBe("1");
    expect(res.headers.get("x-licence-in-file")).toBe("1");
    const got = Buffer.from(await res.arrayBuffer());
    expect(res.headers.get("content-length")).toBe(String(got.length));
    expect(got.includes(LICENCE)).toBe(true);
    expect(await exifr.gps(got).catch(() => undefined)).toBeUndefined();
    expect((await exifr.parse(got))?.Make).toBe("Canon");
    expect((await sharp(got).raw().toBuffer()).equals(await sharp(Buffer.from(SRC)).raw().toBuffer())).toBe(true);
  });
  it("switch OFF: the location stays, the licence number is still written", async () => {
    const res = await get(PLAN, false);
    expect(res.headers.get("x-gps-removed")).toBe("0");
    const got = Buffer.from(await res.arrayBuffer());
    expect(got.includes(LICENCE)).toBe(true);
    expect((await exifr.gps(got))?.latitude).toBeCloseTo(22.5701, 3);
  });
  it("a plan that does not fit the stored file is refused, nothing is sent", async () => {
    const res = await get({ ...PLAN, size: SRC.length + 1 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "MP-DL-011" });
  });
  it("preview/plan hands the plan to the database with the job's claim", async () => {
    const s = setup({ mp_preview_plan: null });
    const res = await handlePreviewPlan(s.post("/api/market/preview/plan", { photo_id: P, token: T, plan: PLAN }), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(s.bodies.mp_preview_plan).toEqual({ _id: P, _token: T, _plan: PLAN });
  });
  it("preview/plan refuses a missing or oversized plan before the database", async () => {
    const s = setup({ mp_preview_plan: null });
    expect((await handlePreviewPlan(s.post("/x", { photo_id: P, token: T }), s.env, s.fetchImpl)).status).toBe(400);
    expect((await handlePreviewPlan(s.post("/x", { photo_id: P, token: T, plan: { x: "a".repeat(PLAN_MAX_BYTES) } }), s.env, s.fetchImpl)).status).toBe(413);
    expect(s.calls).toEqual([]);
  });
});

describe("Razorpay fee in the order's currency", () => {
  it("₹ payment: fee and GST as Razorpay reports them (paise)", () => {
    expect(feeInOrderCurrency({ currency: "INR", amount: 10000, fee: 236, tax: 36 })).toEqual({ fee: 236, tax: 36 });
  });
  it("$ payment: the ₹ fee is turned into cents by that payment's own base_amount", () => {
    // $10.00 paid = ₹850.00 base; fee ₹25.50 (2550 paise) → 2550 × 1000 / 85000 = 30 cents
    expect(feeInOrderCurrency({ currency: "USD", amount: 1000, base_amount: 85000, base_currency: "INR", fee: 2550, tax: 389 }))
      .toEqual({ fee: 30, tax: 5 });
  });
  it("fee not reported yet → null (ask again)", () => {
    expect(feeInOrderCurrency({ currency: "INR", amount: 10000, fee: null, tax: null })).toBeNull();
    expect(feeInOrderCurrency(null)).toBeNull();
  });
});
