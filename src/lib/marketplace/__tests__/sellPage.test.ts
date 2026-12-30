/** Sell your photos (drawing s-sell, SQL 20261229_8340): own numbers, money strip, messages, My photos tools, views. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import type { Sale } from "@/lib/marketplace/orders";
import type { MyPhoto } from "@/lib/marketplace/photos";
import {
  changeTags, countView, heldLine, moneyStrip, moneyText, newsWords, pickPhotos, statsLine, tabCounts, type PhotoStats, type TeamNews,
} from "@/lib/marketplace/sellPage";

const inr = { price_std: 349, price_ext: 999, price_std_usd: null, price_ext_usd: null };
const stats = (o: Partial<PhotoStats> = {}): PhotoStats => ({ views: 412, hearts: 18, sold: 6, earned: { inr: 142000, usd: 0 }, weeks: [1, 2, 3, 4, 5], ...o });

describe("the numbers of a photo (item 23)", () => {
  it("say views, hearts, sold and earned as drawn", () => {
    expect(statsLine(stats(), inr)).toBe("412 views, 18 hearts, 6 sold, ₹1,420 earned");
  });
  it("never add rupees and dollars", () => {
    expect(statsLine(stats({ views: 1, hearts: 1, sold: 2, earned: { inr: 142000, usd: 1250 } }), inr)).toBe("1 view, 1 heart, 2 sold, ₹1,420 and $12.50 earned");
  });
  it("a dollar-only photo with no sale says $0", () => {
    expect(statsLine(stats({ sold: 0, earned: { inr: 0, usd: 0 } }), { price_std: null, price_ext: null, price_std_usd: 500, price_ext_usd: 2000 })).toMatch(/0 sold, \$0 earned$/);
  });
});

const sale = (o: Partial<Sale>): Sale => ({
  id: "s", photo_id: "p", title: "T", licence: "standard", currency: "inr", channel: "web", shown_minor: 0, paid_minor: 0, fee_minor: 0,
  commission_pct: 10, commission_minor: 0, photographer_minor: 0, status: "paid", licence_no: "50MM-2026-000001", paid_at: "2026-12-01T10:00:00Z",
  hold_until: "2027-01-04T10:00:00Z", released_at: null, wallet_usd: null, usd_rate: null, ...o,
});

describe("the money strip (item 43)", () => {
  it("held, the next free day and its amount, sent to the Wallet, licences sold", () => {
    const m = moneyStrip([
      sale({ photographer_minor: 48000, hold_until: "2027-01-04T10:00:00Z" }),
      sale({ photographer_minor: 167000, hold_until: "2027-01-20T10:00:00Z" }),
      sale({ photographer_minor: 725000, status: "released" }),
      sale({ photographer_minor: 999, status: "refunded" }),
    ]);
    expect(moneyText(m.held)).toBe("₹2,150");
    expect(heldLine(m)).toBe("held, ₹480 free on 4 Jan");
    expect(moneyText(m.sent)).toBe("₹7,250");
    expect(m.sold).toBe(3);
  });
  it("shows ₹ and $ side by side, never one sum; nothing is ₹0", () => {
    const m = moneyStrip([sale({ photographer_minor: 10000 }), sale({ photographer_minor: 1250, currency: "usd" })]);
    expect(moneyText(m.held)).toBe("₹100 · $12.50");
    expect(moneyText(moneyStrip([]).held)).toBe("₹0");
    expect(heldLine(moneyStrip([]))).toBe("held");
  });
});

const news = (o: Partial<TeamNews>): TeamNews => ({ at: "2026-12-29T08:00:00Z", kind: "price_asked", photo_id: "p", title: "Desert wind", note: null, state: "open", ask_id: "a", ask: null, ...o });

describe("messages from the team (item 44)", () => {
  it("a price question, as drawn", () => {
    expect(newsWords(news({ ask: { asked: [799, 1999, null, null], was: [1499, 2999, null, null] } })))
      .toEqual({ head: "Desert wind: another price asked", line: "29 Dec. We ask for ₹799 in place of ₹1,499." });
    expect(newsWords(news({ state: "yes", ask: { asked: [799, 1999, null, null], was: [1499, 2999, null, null] } })).line)
      .toBe("29 Dec. We asked for ₹799 in place of ₹1,499. You said yes.");
  });
  it("turned down with the reason, the agreement", () => {
    expect(newsWords(news({ kind: "turned_down", title: "Old boat", at: "2026-12-27T08:00:00Z", note: "The horizon is not straight." })))
      .toEqual({ head: "Old boat: turned down", line: "27 Dec. The horizon is not straight." });
    const out = news({ kind: "hidden", title: "Old boat", at: "2026-12-27T08:00:00Z", note: null });
    expect(newsWords(out).line).toBe("27 Dec.");
    expect(newsWords(out, true)).toEqual({ head: "Old boat: taken out of the shop", line: "27 Dec. It is on sale now." });
    expect(newsWords(news({ kind: "agreement", title: "2026-12-v2", at: "2026-12-28T08:00:00Z", state: "accepted" })))
      .toEqual({ head: "The agreement changed", line: "28 Dec. You accepted it." });
  });
});

const photo = (id: string, title: string, status: MyPhoto["status"], o: Partial<MyPhoto> = {}): MyPhoto => ({
  id, title, status, description: "", tags: [], ...inr, model_release: false, property_release: false, preview_key: null, preview_w: null, preview_h: null,
  width: null, height: null, fail_code: null, review_note: null, created_at: "2026-12-20T10:00:00Z", ready_at: null, reviewed_at: null, category: null, ...o,
});

describe("My photos: search, state, order (item 42)", () => {
  const list = [
    photo("a", "Childhood", "live", { tags: ["kolkata"], created_at: "2026-12-01T10:00:00Z" }),
    photo("b", "Kingfisher dive", "live", { created_at: "2026-12-10T10:00:00Z" }),
    photo("c", "Desert wind", "review"),
    photo("d", "Old boat", "rejected"),
    photo("e", "Tea hills", "queued"),
  ];
  const st = new Map([["a", stats({ sold: 6, views: 412 })], ["b", stats({ sold: 2, views: 900 })]]);
  it("counts each state", () => {
    expect(tabCounts(list)).toEqual({ all: 5, live: 2, sold_out: 0, hidden: 0, review: 2, rejected: 1 });
  });
  it("filters by state and words (title or tag), and orders", () => {
    expect(pickPhotos(list, { q: "", tab: "live", sort: "best", stats: st }).map((p) => p.id)).toEqual(["a", "b"]);
    expect(pickPhotos(list, { q: "", tab: "live", sort: "views", stats: st }).map((p) => p.id)).toEqual(["b", "a"]);
    expect(pickPhotos(list, { q: "KOLK", tab: "all", sort: "new", stats: st }).map((p) => p.id)).toEqual(["a"]);
    expect(pickPhotos(list, { q: "", tab: "rejected", sort: "old", stats: st }).map((p) => p.id)).toEqual(["d"]);
  });
  it("adds and takes away tags", () => {
    expect(changeTags(["street", "dusk"], ["india", "dusk"], ["street"])).toEqual(["dusk", "india"]);
  });
});

describe("a view of the photo page (item 23)", () => {
  beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: true, error: null }); });
  it("is asked for at most once a day per photo from this browser", async () => {
    const box = new Map<string, string>();
    const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, v); } };
    const day = Date.parse("2026-12-29T06:00:00Z");
    expect(await countView("p1", day, store)).toBe(true);
    expect(await countView("p1", day + 3600_000, store)).toBe(false);
    expect(await countView("p2", day, store)).toBe(true);
    expect(await countView("p1", day + 24 * 3600_000, store)).toBe(true);
    expect(rpc.mock.calls).toEqual([["mp_photo_seen", { _id: "p1" }], ["mp_photo_seen", { _id: "p2" }], ["mp_photo_seen", { _id: "p1" }]]);
    // only today's marks are kept
    expect(Object.keys(JSON.parse(box.get("mp-seen-v1")!))).toEqual(["p1"]);
  });
});
