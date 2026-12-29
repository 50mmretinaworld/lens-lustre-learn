/** Photos for sale go on uploading without their page (Owner order 29 Dec 2026). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryUploadStore } from "@/lib/upload/jobStore";
import {
  UploadRefused, __resetMarketUploads, addMarketUpload, addMarketUploads, cancelMarketUpload, closingStopsUpload, marketUploadCard, marketUploadPreview, marketUploads, retryMarketUpload, setMarketUploadCard,
  runMarketUploads, subscribeMarketUploads, type MarketJob, type MarketUploadDeps, type MarketUploadEvent, type NewUpload,
} from "../uploadJobs";

const file = new File([new Uint8Array(1000)], "dusk.jpg", { type: "image/jpeg" });
const NEW: NewUpload = { userId: "u1", file, category: "wildlife", details: { title: "Dusk" } as NewUpload["details"] };

let now = 1_000_000;
let events: MarketUploadEvent[] = [];
function deps(over: Partial<MarketUploadDeps> = {}): MarketUploadDeps {
  return {
    start: vi.fn(async () => "p1"), findStarted: vi.fn(async () => null), look: vi.fn(async () => ({ status: "uploading" as const, fail: null })),
    confirm: vi.fn(async () => false), send: vi.fn(async () => undefined), setCategory: vi.fn(async () => undefined), setCard: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined), browser: async () => null, online: () => true, now: () => now, ...over,
  };
}
const ended = () => events.filter((e) => e.type !== "changed").map((e) => e.type);
const settled = (type: string) => vi.waitFor(() => expect(ended()).toContain(type));

beforeEach(() => {
  now = 1_000_000; events = [];
  __resetMarketUploads(memoryUploadStore<MarketJob>());
  subscribeMarketUploads((e) => events.push(e));
});

describe("a photo for sale goes up without its page", () => {
  it("lets go once the photo is made, sends the file, and forgets the job when it arrived", async () => {
    let finish = () => {};
    const d = deps({ send: vi.fn((_j, _f, onProgress) => { onProgress(42); return new Promise<void>((r) => { finish = r; }); }) });
    await addMarketUpload(NEW, d);
    expect(d.setCategory).toHaveBeenCalledWith("p1", "wildlife");
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0]).toMatchObject({ pct: 42, by: "page", job: { photoId: "p1" } }));
    expect(closingStopsUpload()).toBe(true);
    expect(await marketUploads("someone-else")).toEqual([]);
    finish();
    await settled("arrived");
    expect(await marketUploads("u1")).toEqual([]);
    expect(closingStopsUpload()).toBe(false);
  });

  it("many photos: all are kept before the first is made, so leaving at once loses none; the next visit makes no photo twice", async () => {
    const disk = memoryUploadStore<MarketJob>();
    __resetMarketUploads(disk);
    const gone = deps({ start: vi.fn(() => new Promise<string>(() => {})) });           // the page is closed before any answer
    void addMarketUploads(["One", "Two", "Three", "Four", "Five"].map((title) => ({ ...NEW, details: { title } as NewUpload["details"] })), gone);
    await vi.waitFor(() => expect(gone.start).toHaveBeenCalledTimes(3));
    expect((await disk.allJobs()).map((j) => j.details.title).sort()).toEqual(["Five", "Four", "One", "Three", "Two"]);

    __resetMarketUploads(disk);                                                          // the next visit
    let n = 0;
    const back = deps({ start: vi.fn(async () => `new${++n}`), findStarted: vi.fn(async (j: MarketJob) => (j.details.title === "Two" ? "two" : null)) });
    await runMarketUploads("u1", back);
    expect(back.findStarted).toHaveBeenCalledTimes(3);                                   // asked for One, Two and Three before
    expect(back.start).toHaveBeenCalledTimes(4);
    expect(back.send).toHaveBeenCalledTimes(5);
    expect(await marketUploads("u1")).toEqual([]);
  });

  it("many photos: one refused by the server comes back with its reason, the others go up", async () => {
    const d = deps({ start: vi.fn(async (j: MarketJob) => { if (j.details.title === "Bad") throw new UploadRefused("MP-PHOTO-005: photo limit reached"); return j.details.title; }) });
    const r = await addMarketUploads(["Good", "Bad"].map((title) => ({ ...NEW, details: { title } as NewUpload["details"] })), d);
    expect(r.map((x) => ("error" in x ? (x.error as Error).message : x.job.photoId))).toEqual(["Good", "MP-PHOTO-005: photo limit reached"]);
  });

  it("gives the details back when the server refuses them, and keeps nothing", async () => {
    const d = deps({ start: async () => { throw new UploadRefused("MP-PHOTO-005: photo limit reached"); } });
    await expect(addMarketUpload(NEW, d)).rejects.toThrow("MP-PHOTO-005");
    expect(await marketUploads("u1")).toEqual([]);
  });

  it("waits without internet, and goes on by itself with the same file and form", async () => {
    let online = false;
    const d = deps({ online: () => online });
    await addMarketUpload(NEW, d);
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0]).toMatchObject({ by: "wait", job: { step: "send", photoId: null } }));
    expect(d.start).not.toHaveBeenCalled();
    online = true;
    await runMarketUploads("u1", d);
    expect(ended()).toEqual(["arrived"]);
    expect(vi.mocked(d.send).mock.calls[0][1].size).toBe(1000);
  });

  it("after a broken connection asks what became of the file and never makes the photo twice", async () => {
    let broken = true;
    const d = deps({ send: vi.fn(async () => { if (broken) throw new Error("network"); }) });
    await addMarketUpload(NEW, d);
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0].job.attempts).toBe(1));
    broken = false;
    await runMarketUploads("u1", d);                       // too early: it waits a little before the next try
    expect(d.send).toHaveBeenCalledTimes(1);
    now += 60 * 60_000;
    await runMarketUploads("u1", d);
    expect(d.confirm).toHaveBeenCalledWith("p1");
    expect(d.start).toHaveBeenCalledTimes(1);
    expect(ended()).toEqual(["arrived"]);
  });

  it("does not send again a file that did arrive", async () => {
    const d = deps({ send: vi.fn(async () => { throw new Error("answer lost"); }), confirm: async () => true });
    await addMarketUpload(NEW, d);
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0].job.attempts).toBe(1));
    now += 60 * 60_000;
    await runMarketUploads("u1", d);
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(ended()).toEqual(["arrived"]);
  });

  it("keeps a refused file on the card until Try again", async () => {
    let no = true;
    const d = deps({ send: vi.fn(async () => { if (no) throw new UploadRefused("MP-UP-004: not the kind of file"); }) });
    await addMarketUpload(NEW, d);
    await settled("failed");
    const [{ job }] = await marketUploads("u1");
    expect(job).toMatchObject({ step: "failed", lastError: "MP-UP-004: not the kind of file" });
    now += 60 * 60_000;
    await runMarketUploads("u1", d);
    expect(d.send).toHaveBeenCalledTimes(1);
    no = false;
    await retryMarketUpload(job.id, d);
    expect(ended()).toEqual(["failed", "arrived"]);
  });

  it("stops and forgets the file when the photographer removes it", async () => {
    let signal: AbortSignal | undefined;
    const d = deps({ send: vi.fn((_j, _f, _p, s) => { signal = s; return new Promise<void>(() => {}); }) });
    const job = await addMarketUpload(NEW, d);
    await vi.waitFor(() => expect(signal).toBeDefined());
    await cancelMarketUpload(job.id, d);
    expect(signal!.aborted).toBe(true);
    expect(await marketUploads("u1")).toEqual([]);
  });
});

describe("where the browser can finish an upload alone", () => {
  function browser(ok = true) {
    const b = { end: (_: boolean) => {}, on: false,
      start: vi.fn(async () => (b.on = ok)),
      follow: vi.fn(async (_id: string, p: (n: number) => void, end: (a: boolean) => void) => { if (b.on) { p(10); b.end = (a) => { b.on = false; end(a); }; } return b.on; }),
      stop: vi.fn(async () => undefined) };
    return b;
  }
  it("hands the file over: the site may be closed", async () => {
    const b = browser();
    const d = deps({ browser: async () => b, confirm: async () => true });
    await addMarketUpload(NEW, d);
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0]).toMatchObject({ by: "browser", pct: 10 }));
    expect(closingStopsUpload()).toBe(false);
    b.end(true);
    await settled("arrived");
    expect(d.send).not.toHaveBeenCalled();
  });
  it("sends it from the page when the browser says no, or fails on the way", async () => {
    const no = deps({ browser: async () => browser(false) });
    await addMarketUpload(NEW, no);
    await settled("arrived");
    expect(no.send).toHaveBeenCalledTimes(1);

    events = [];
    const b = browser();
    const d = deps({ browser: async () => b });
    await addMarketUpload(NEW, d);
    await vi.waitFor(() => expect(b.on).toBe(true));
    await vi.waitFor(async () => expect((await marketUploads("u1"))[0].by).toBe("browser"));
    b.end(false);
    await settled("arrived");
    expect(d.send).toHaveBeenCalledTimes(1);
  });
});

describe("the card view travels with the photo (Card Design)", () => {
  const view = { mode: "fill" as const, x: 0.2, y: 0.5, z: 1.5, r: 2.5, bg: "blur" as const, k: "own" as const };
  const auto = { s: { "4/5": [0.3, 0.5, 0.3, 0.5] as [number, number, number, number] }, t: "#334455" };
  it("the view set in the form goes to the photo as soon as it exists, with Auto and the remembered kind", async () => {
    const d = deps();
    await addMarketUpload({ ...NEW, card: { view, auto, usual: true }, preview: new Blob(["x"]) }, d);
    expect(d.setCard).toHaveBeenCalledWith("p1", { view, auto, usual: true });
    await settled("arrived");
    expect(d.setCard).toHaveBeenCalledTimes(1);
  });
  it("a view changed while the file goes up is kept on the device and sent; a failed send is tried again when the file arrived", async () => {
    let finish = () => {};
    const setCard = vi.fn(async () => undefined);
    const d = deps({ setCard, send: vi.fn(() => new Promise<void>((r) => { finish = r; })) });
    const job = await addMarketUpload(NEW, d);
    expect(setCard).not.toHaveBeenCalled();
    expect(await marketUploadPreview(job.id)).toBeNull();
    setCard.mockRejectedValueOnce(new Error("offline"));
    expect(await setMarketUploadCard(job.id, { view, auto: null }, d)).toBe(true);
    expect(await marketUploadCard(job.id)).toEqual({ view, auto: null });
    finish();
    await settled("arrived");
    expect(setCard).toHaveBeenCalledTimes(2);
    expect(setCard).toHaveBeenLastCalledWith("p1", { view, auto: null });
    expect(await setMarketUploadCard(job.id, { view: null, auto: null }, d)).toBe(false);
  });
  it("keeps the small copy for the card in My photos", async () => {
    const d = deps({ send: vi.fn(() => new Promise<void>(() => undefined)) });
    const job = await addMarketUpload({ ...NEW, preview: new Blob(["abc"]) }, d);
    expect((await marketUploadPreview(job.id))?.size).toBe(3);
  });
});
