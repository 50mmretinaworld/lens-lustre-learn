/** Admin → Photographers: the rules of the one search over every tab (photographer-search.html, Owner 29 Dec 2026). */
import { describe, expect, it } from "vitest";
import type { AdminSellerRow } from "../api";
import {
  EMPTY, compareSearch, far, find, moneyText, nothingHere, passes, pieces, remembered, sameName, saveName, suggest, twinWords, twins, view,
  type Ctx, type SearchState,
} from "../sellerSearch";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
let n = 0;
const row = (o: Partial<AdminSellerRow>): AdminSellerRow => ({
  user_id: `u${++n}`, full_name: "Somebody", handle: null, avatar_url: null, status: "approved", legal_name: "Somebody", pan_last4: "100A",
  about_work: null, agreement_version: "2026-12-v3", agreement_accepted_at: ago(10), kyc_checked: true, applied_at: ago(10), reviewed_at: ago(9),
  admin_note: null, star: false, cover: null, own_commission: null, own_limit: null, photos_live: 0, sold: 0, ...o,
});
const ctx: Ctx = { agreement: "2026-12-v3", commission: 10, now: NOW };
const st = (o: Partial<SearchState>): SearchState => ({ ...EMPTY, ...o });

const R = [
  row({ full_name: "Aarohi Vellant", handle: "aarohi.v", legal_name: "Aarohi Vellant", pan_last4: "731K", about_work: "Temples and river light", photos_live: 42, sold: 18, star: true, own_commission: 8, applied_at: ago(96) }),
  row({ full_name: "Devraj Quillon", handle: "devrajq", legal_name: "Devraj S Quillon", pan_last4: "204P", agreement_version: "2026-12-v2", photos_live: 11, sold: 3, applied_at: ago(80) }),
  row({ full_name: "Ishani Marlowe", handle: "ishani.m", legal_name: "Ishani Marlowe", pan_last4: "498R", applied_at: ago(24) }),
  row({ full_name: "Aarav Pennock", handle: "aarav.p", status: "pending", kyc_checked: false, legal_name: "Aarav Pennock", pan_last4: "120H", applied_at: ago(1), reviewed_at: null }),
  row({ full_name: "Lucia Bramhall", handle: "lucia.b", status: "pending", kyc_checked: false, legal_name: "Lucia Bramhall", pan_last4: "845D", applied_at: ago(3), reviewed_at: null }),
  row({ full_name: "Rafael Dunmore", handle: "rafa.d", status: "rejected", kyc_checked: false, legal_name: "Rafael Dunmore", pan_last4: "401G", admin_note: "The bank account is in another name." }),
  row({ full_name: "Kiran Ashgrove", handle: "kiran.ash", status: "suspended", legal_name: "Kiran Ashgrove", pan_last4: "492F", sold: 4 }),
];

describe("search over every tab", () => {
  it("finds a word in any field and counts each tab", () => {
    const v = view(R, st({ q: "temple" }), ctx);
    expect(v.ok.map((x) => x.r.full_name)).toEqual(["Aarohi Vellant"]);
    expect(v.tabs).toMatchObject({ approved: 1, pending: 0, all: 1 });
    expect(v.here[0].hits.work).toEqual([[0, 6, false]]);
    expect(v.on).toBe(true);
  });

  it("needs every word, finds a PAN ending and a handle with @", () => {
    expect(find(R, "498").m.map((x) => x.r.full_name)).toEqual(["Ishani Marlowe"]);
    expect(find(R, "aarohi temples").m).toHaveLength(1);
    expect(find(R, "aarohi markets").m).toHaveLength(0);
    expect(find(R, "@rafa").m.map((x) => x.r.full_name)).toEqual(["Rafael Dunmore"]);
  });

  it("shows close spellings only when nothing fits exactly, marked as near", () => {
    const f = find(R, "Lucai");
    expect(f.loose).toBe(true);
    expect(f.m[0].r.full_name).toBe("Lucia Bramhall");
    expect(f.m[0].hits.name?.[0][2]).toBe(true);
    expect(find(R, "Lucia").loose).toBe(false);
    expect(far("lucai", "lucia", 1)).toBe(1);
  });

  it("looks in one field only when asked", () => {
    expect(find(R, "bank").m.map((x) => x.r.full_name)).toEqual(["Rafael Dunmore"]);
    expect(find(R, "bank", "name").m).toHaveLength(0);
  });

  it("keeps the tab, and says where the people are when the tab is empty", () => {
    const s = st({ q: "aarav", tab: "approved" });
    expect(view(R, s, ctx).here).toHaveLength(0);
    expect(nothingHere(R, s, ctx).other).toEqual([{ tab: "pending", label: "Waiting", n: 1 }]);
  });
});

describe("filters, numbers and order", () => {
  it("applies the chips and counts what each would show", () => {
    const v = view(R, st({ f: ["old"] }), ctx);
    expect(v.here.map((x) => x.r.full_name)).toEqual(["Devraj Quillon"]);
    expect(v.chips.live).toBe(1);
    expect(view(R, st({ tab: "pending", f: ["week"] }), ctx).here).toHaveLength(2);
    expect(view(R, st({ tab: "pending", f: ["kyc", "month"] }), ctx).here).toHaveLength(2);
  });

  it("numbers: on sale and sold at least, commission at most (empty = the normal one)", () => {
    expect(passes(R[0], { f: [], min: { live: 20 } }, ctx)).toBe(true);
    expect(passes(R[1], { f: [], min: { live: 20 } }, ctx)).toBe(false);
    expect(passes(R[0], { f: [], min: { com: 9 } }, ctx)).toBe(true);
    expect(passes(R[1], { f: [], min: { com: 9 } }, ctx)).toBe(false);
    expect(passes(R[1], { f: [], min: { com: 10 } }, ctx)).toBe(true);
  });

  it("a filter left out brings people back", () => {
    const s = st({ q: "aarohi", f: ["old"] });
    expect(view(R, s, ctx).here).toHaveLength(0);
    expect(nothingHere(R, s, ctx).less).toEqual([{ key: "old", label: "Old agreement", n: 1 }]);
  });

  it("sorts by most sold, newest and name", () => {
    expect(view(R, st({ sort: "sold" }), ctx).here[0].r.full_name).toBe("Aarohi Vellant");
    expect(view(R, st({ sort: "new" }), ctx).here[0].r.full_name).toBe("Ishani Marlowe");
    expect(view(R, st({ sort: "az", tab: "all" }), ctx).here.map((x) => x.r.full_name)[0]).toBe("Aarav Pennock");
  });
});

describe("suggestions", () => {
  it("people, fields to look in, and filters that fit the word", () => {
    const s = suggest(R, st({ q: "bank" }), ctx, []);
    expect(s.left?.title).toBe("Photographers");
    expect(s.left?.options[0]).toMatchObject({ kind: "person", sub: "note" });
    expect(s.right.map((g) => g.title)).toEqual(["Look only in", "Filters"]);
    expect(s.right[1].options).toEqual([{ kind: "filter", key: "kyc", n: 3 }]);
  });
  it("recent searches when nothing is typed; 'Did you mean' for a close spelling", () => {
    expect(suggest(R, EMPTY, ctx, ["temple"]).left).toEqual({ title: "Recent searches", options: [{ kind: "recent", text: "temple", n: 1 }] });
    expect(suggest(R, st({ q: "Lucai" }), ctx, []).left?.title).toBe("Did you mean");
    expect(suggest(R, st({ q: "zzzz" }), ctx, []).left).toEqual({ title: "No photographer fits", options: [] });
  });
  it("remembers six searches, newest first, each once", () => {
    expect(remembered(["a1", "temple"], "Temple ")).toEqual(["Temple", "a1"]);
    expect(remembered(["x"], "a")).toEqual(["x"]);
    expect(remembered(["1a", "2a", "3a", "4a", "5a", "6a"], "new")).toHaveLength(6);
    expect(saveName(st({ q: "temple", f: ["kyc"] }))).toBe("temple, ID and bank not checked");
  });
});

describe("marks", () => {
  it("cuts a text into plain and marked pieces", () => {
    expect(pieces("Aarohi Vellant", [[7, 4, false]])).toEqual([{ t: "Aarohi ", mark: 0 }, { t: "Vell", mark: 1 }, { t: "ant", mark: 0 }]);
    expect(pieces("Lucia", [[0, 5, true]])).toEqual([{ t: "Lucia", mark: 2 }]);
    expect(pieces("plain", undefined)).toEqual([{ t: "plain", mark: 0 }]);
  });
});

describe("two accounts, one person (checklist 65)", () => {
  const a = row({ full_name: "Rohan Rossi", handle: "rohan.rossi23", legal_name: "Rohan Rossi", pan_last4: "111A" });
  const b = row({ full_name: "Rohan Rossi", handle: "rohan.rossi22", legal_name: "ROHAN  ROSSI", pan_last4: "222B" });
  const c = row({ full_name: "Someone Else", legal_name: "Someone Else", pan_last4: "111A", status: "pending" });
  it("flags the same legal name and the same PAN ending, both ways", () => {
    const t = twins([a, b, c, R[0]]);
    expect(t.get(a.user_id)!.map((x) => [x.other.handle, twinWords(x)])).toEqual([["rohan.rossi22", "Same legal name as"], [null, "Same PAN ending as"]]);
    expect(twinWords(t.get(b.user_id)![0])).toBe("Same legal name as");
    expect(t.has(R[0].user_id)).toBe(false);
  });
  it("Compare searches the legal name (or PAN) on All, so both show", () => {
    const t = twins([a, b]).get(a.user_id)![0];
    const s = compareSearch(a, t);
    expect(s).toMatchObject({ q: "Rohan Rossi", only: "legal", tab: "all" });
    expect(view([a, b, R[0]], s, ctx).here).toHaveLength(2);
  });
});

describe("the Wallet bank name (checklist 31)", () => {
  it("same name in any case, order and spacing; titles do not count", () => {
    expect(sameName("Mira Paul", "MIRA PAUL")).toBe("same");
    expect(sameName("Mira Paul", "Paul  Mira")).toBe("same");
    expect(sameName("Mira Paul", "Smt. Mira Paul")).toBe("same");
    expect(sameName("Mira Paul", "M K TRADERS")).toBe("differ");
    expect(sameName("Mira Paul", null)).toBe("none");
    expect(sameName("Mira Paul", "  ")).toBe("none");
  });
});

describe("money of a photographer (checklist 32)", () => {
  it("₹ and $ from paise and cents", () => {
    expect(moneyText(940000, 0)).toBe("₹9,400");
    expect(moneyText(88, 0)).toBe("₹0.88");
    expect(moneyText(0, 1250)).toBe("$12.50");
    expect(moneyText(215000, 700)).toBe("₹2,150 + $7");
    expect(moneyText(0, 0)).toBe("₹0");
  });
});
