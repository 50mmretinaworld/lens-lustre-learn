import { describe, expect, it } from "vitest";
import { handleScanClaim } from "../../../../functions/api/market/scan/claim";
import { handleScanDone } from "../../../../functions/api/market/scan/done";
import { postPath } from "@/lib/posts/postPath";
import { foundPath, likeness, LICENCE_RE, photoIdFrom } from "../theft";

const U = "11111111-1111-4111-8111-111111111111";
const ITEM = "44444444-4444-4444-8444-444444444444";

function setup(rpc: Record<string, unknown>) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) return new Response(JSON.stringify({ id: U }), { status: 200 });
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
  const env = { SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst", SUPABASE_ANON_KEY: "anon" } as never;
  const post = (path: string, body: unknown) => new Request(`https://site.example${path}`, {
    method: "POST", headers: { authorization: "Bearer jwt", "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { calls, bodies, fetchImpl, env, post };
}

describe("theft scan routes (step 8)", () => {
  it("claim: passes the limit to the database and returns its list", async () => {
    const items = [{ kind: "post", item_id: ITEM, idx: 0, url: "https://cdn.example/p.webp", phash: null }];
    const s = setup({ mp_scan_claim: items });
    const res = await handleScanClaim(s.post("/api/market/scan/claim", { limit: 80 }), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items });
    expect(s.bodies.mp_scan_claim).toEqual({ _limit: 80 });
  });
  it("claim: a bad limit never reaches the database", async () => {
    const s = setup({});
    const res = await handleScanClaim(s.post("/api/market/scan/claim", { limit: 5000 }), s.env, s.fetchImpl);
    expect(res.status).toBe(400);
    expect(s.calls).toEqual([]);
  });
  it("done: hands the items to the database and answers its counts", async () => {
    const s = setup({ mp_scan_done: [{ stored: 2, flagged: 1 }] });
    const items = [{ kind: "post", item_id: ITEM, idx: 0, phash: "f0f0f0f0f0f0f0f1" }, { kind: "post", item_id: ITEM, idx: 1, fail: "gone" }];
    const res = await handleScanDone(s.post("/api/market/scan/done", { items }), s.env, s.fetchImpl);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stored: 2, flagged: 1 });
    expect(s.bodies.mp_scan_done).toEqual({ _items: items });
  });
  it("done: an empty or huge list is refused before the database", async () => {
    const s = setup({});
    expect((await handleScanDone(s.post("/api/market/scan/done", { items: [] }), s.env, s.fetchImpl)).status).toBe(400);
    expect((await handleScanDone(s.post("/api/market/scan/done", { items: Array(201).fill({}) }), s.env, s.fetchImpl)).status).toBe(400);
    expect(s.calls).toEqual([]);
  });
  it("a database refusal (not the converter account) comes back as an error", async () => {
    const s = setup({ mp_scan_claim: new Error("MP-JOB-001: preview worker only") });
    const res = await handleScanClaim(s.post("/api/market/scan/claim", {}), s.env, s.fetchImpl);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe("theft helpers", () => {
  it("reads the photo id out of a marketplace link", () => {
    expect(photoIdFrom(`https://50mmretina.com/marketplace/photo/${ITEM.toUpperCase()}`)).toBe(ITEM);
    expect(photoIdFrom("not a link")).toBeNull();
  });
  it("licence numbers", () => {
    expect(LICENCE_RE.test("50MM-2026-000001")).toBe(true);
    expect(LICENCE_RE.test("50MM-2026-000022-7TUM")).toBe(true);   // the shape of every number since SQL 8080
    expect(LICENCE_RE.test("50MM-2026-000022-7TU")).toBe(false);
    expect(LICENCE_RE.test("50MM-26-1")).toBe(false);
  });
  it("words and links for a match", () => {
    expect(likeness(0)).toBe("Same picture");
    expect(likeness(5)).toBe("Almost the same");
    expect(likeness(10)).toBe("Very similar");
    expect(foundPath({ kind: "post", item_id: ITEM, there: true })).toBe(postPath(ITEM));
    expect(foundPath({ kind: "story", item_id: ITEM, there: true })).toBeNull();
  });
});
