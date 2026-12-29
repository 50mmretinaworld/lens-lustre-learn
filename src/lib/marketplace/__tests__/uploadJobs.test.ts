/** Photos for sale go on uploading without their page (Owner order 29 Dec 2026). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryUploadStore } from "@/lib/upload/jobStore";
import {
  UploadRefused, __resetMarketUploads, addMarketUpload, cancelMarketUpload, closingStopsUpload, marketUploads, retryMarketUpload,
  runMarketUploads, subscribeMarketUploads, type MarketJob, type MarketUploadDeps, type MarketUploadEvent, type NewUpload,
} from "../uploadJobs";

const file = new File([new Uint8Array(1000)], "dusk.jpg", { type: "image/jpeg" });
const NEW: NewUpload = { userId: "u1", file, category: "wildlife", details: { title: "Dusk" } as NewUpload["details"] };

let now = 1_000_000;
let events: MarketUploadEvent[] = [];
function deps(over: Partial<MarketUploadDeps> = {}): MarketUploadDeps {
  return {
    start: vi.fn(async () => "p1"), findStarted: vi.fn(async () => null), look: vi.fn(async () => ({ status: "uploading" as const, fail: null })),
    confirm: vi.fn(async () => false), send: vi.fn(async () => undefined), setCategory: vi.fn(async () => undefined),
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
