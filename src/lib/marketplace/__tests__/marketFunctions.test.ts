import { describe, expect, it } from "vitest";
import { handleUploadStart } from "../../../../functions/api/market/upload-start";
import { handleUploadDone } from "../../../../functions/api/market/upload-done";
import { handlePreviewClaim } from "../../../../functions/api/market/preview/claim";
import { handlePreviewDone } from "../../../../functions/api/market/preview/done";
import { handleSweep } from "../../../../functions/api/market/sweep";
import { isOriginalKey, sniffImage } from "../../../../functions/api/market/_lib";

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

function setup(rpc: Record<string, unknown> = {}, obj: { size: number; etag?: string; head?: Uint8Array } | null = { size: 5_000_000, etag: "e1", head: JPEG }) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const puts: string[] = [];
  const deletes: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) return new Response(JSON.stringify({ id: S }), { status: 200 });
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
    get: async () => (obj ? { size: obj.size, arrayBuffer: async () => (obj.head ?? JPEG).buffer as ArrayBuffer } : null),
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
  return { calls, bodies, puts, deletes, env: env as never, fetchImpl, post };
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
