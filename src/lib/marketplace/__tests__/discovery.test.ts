// @vitest-environment node
// Filters, similar photos, collections (SQL 20261226_8120): the colour finder, its endpoint, and one list of names everywhere.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { COLOURS, colourAll, coloursOf, nameOf } from "../../../../tools/market-preview/colours.mjs";
import { handlePreviewColours } from "../../../../functions/api/market/preview/colours";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { asColour, asShape, collectionPath, SHAPE_WORDS, SHOP_COLOURS } from "../shop";

const SQL = readFileSync("supabase/migrations/20261226_8120_marketplace_discovery.sql", "utf8");
const P = "22222222-2222-4222-8222-222222222222";
const S = "11111111-1111-4111-8111-111111111111";
const flat = (r: number, g: number, b: number) => ({ create: { width: 60, height: 40, channels: 3 as const, background: { r, g, b } } });

describe("main colours", () => {
  it("names the 11 plain colours, the shop's own samples included", () => {
    for (const c of SHOP_COLOURS.filter((x) => x.key !== "bw")) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.swatch.slice(i, i + 2), 16));
      expect(nameOf(r, g, b), c.word).toBe(c.key);
    }
    expect(nameOf(128, 128, 128)).toBeNull();
  });
  it("finds the largest first, at most 3, and calls a photo without colour black and white", async () => {
    const sea = await sharp({ create: { width: 90, height: 60, channels: 3, background: { r: 30, g: 100, b: 235 } } })
      .composite([{ input: await sharp({ create: { width: 30, height: 60, channels: 3, background: { r: 240, g: 130, b: 20 } } }).png().toBuffer(), left: 60, top: 0 }]).webp().toBuffer();
    expect(await coloursOf(sea)).toEqual(["blue", "orange"]);
    expect(await coloursOf(await sharp(flat(120, 120, 120)).webp().toBuffer())).toEqual(["bw"]);
    expect(await coloursOf(await sharp(flat(200, 200, 200)).greyscale().png().toBuffer())).toEqual(["bw"]);
  });
  it("a photo that fails is left for the next run, the others are stored", async () => {
    const good = await sharp(flat(200, 30, 30)).webp().toBuffer();
    const saved: unknown[] = [];
    const call = async (_: string, o: { body: string }) => {
      const b = JSON.parse(o.body);
      if (!b.photo_id) return { status: 200, body: { items: [{ photo_id: "a" }, { photo_id: "b" }] } };
      saved.push(b);
      return { status: 200, body: { stored: true } };
    };
    const get = async (p: string) => (p.endsWith("=a") ? Buffer.from("not a picture") : good);
    expect(await colourAll({ call, get })).toEqual({ stored: 1, later: 1, available: true });
    expect(saved).toEqual([{ photo_id: "b", colours: ["red"] }]);
    expect((await colourAll({ call: async () => ({ status: 403, body: {} }), get })).available).toBe(false);
  });
  it("one list of colours and shapes: the job, the shop and the database", () => {
    expect(SHOP_COLOURS.map((c) => c.key)).toEqual(COLOURS);
    const lists = SQL.match(/'red', 'orange'[^\])]*/g) ?? [];
    expect(lists).toHaveLength(2);
    for (const l of lists) expect(l.match(/[a-z]+/g)).toEqual(COLOURS);
    expect((/_shape NOT IN \(([^)]*)\)/.exec(SQL)?.[1] ?? "").match(/[a-z]+/g)).toEqual(Object.keys(SHAPE_WORDS));
  });
  it("an address with an unknown filter is ignored", () => {
    expect([asShape("square"), asShape("round"), asShape("toString"), asShape(null)]).toEqual(["square", null, null, null]);
    expect([asColour("bw"), asColour("gold"), asColour(null)]).toEqual(["bw", null, null]);
    expect(collectionPath("blue-hours")).toBe("/marketplace/collections/blue-hours");
  });
});

describe("/api/market/preview/colours", () => {
  const run = async (req: Request, rpc: Record<string, unknown> = {}, preview: Uint8Array | null = new Uint8Array([1, 2, 3])) => {
    const calls: Array<[string, unknown]> = [];
    const keys: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/auth/v1/user")) return new Response(JSON.stringify({ id: S }), { status: 200 });
      const fn = /\/rpc\/([a-z_]+)$/.exec(String(url))?.[1] ?? "";
      calls.push([fn, JSON.parse(String(init?.body ?? "{}"))]);
      const a = rpc[fn];
      return a instanceof Error ? new Response(JSON.stringify({ message: a.message }), { status: 400 }) : new Response(JSON.stringify(a ?? null), { status: 200 });
    }) as unknown as typeof fetch;
    const PHOTOS = { get: async (k: string) => { keys.push(k); return preview && { arrayBuffer: async () => preview.slice().buffer }; } };
    const env = { SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst", SUPABASE_ANON_KEY: "anon", PHOTOS } as never;
    const res = await handlePreviewColours(req, env, fetchImpl);
    return { res, calls, keys };
  };
  const auth = { authorization: "Bearer jwt", "content-type": "application/json" };
  const post = (b: unknown) => new Request("https://s/api/market/preview/colours", { method: "POST", headers: auth, body: JSON.stringify(b) });

  it("lists photos, without telling the job more than the id", async () => {
    const r = await run(post({}), { mp_colours_claim: [{ photo_id: P, preview_key: `market/preview/${P}.webp` }] });
    expect([r.res.status, await r.res.json()]).toEqual([200, { items: [{ photo_id: P }] }]);
  });
  it("gives the watermarked preview only, never another file", async () => {
    const r = await run(new Request(`https://s/api/market/preview/colours?photo_id=${P}`, { headers: auth }));
    expect(r.res.status).toBe(200);
    expect(r.keys).toEqual([`market/preview/${P}.webp`]);
    const bad = await run(new Request("https://s/api/market/preview/colours?photo_id=../orig/x", { headers: auth }));
    expect([bad.res.status, bad.keys]).toEqual([400, []]);
    expect((await run(new Request(`https://s/api/market/preview/colours?photo_id=${P}`, { headers: auth }), {}, null)).res.status).toBe(404);
  });
  it("stores colours for that preview, refuses a wrong list and passes the database's refusal on", async () => {
    const ok = await run(post({ photo_id: P, colours: ["blue"] }), { mp_colours_save: true });
    expect(ok.calls).toEqual([["mp_colours_save", { _id: P, _preview_key: `market/preview/${P}.webp`, _colours: ["blue"] }]]);
    for (const colours of [undefined, "blue", ["a", "b", "c", "d"], [1]]) expect((await run(post({ photo_id: P, colours }))).res.status).toBe(400);
    expect((await run(post({}), { mp_colours_claim: new Error("MP-JOB-001: worker only") })).res.status).toBeGreaterThanOrEqual(400);
    expect((await run(new Request("https://s/api/market/preview/colours", { method: "POST", body: "{}" }))).res.status).toBe(401);
  });
});
