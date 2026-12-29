import { describe, expect, it } from "vitest";
import { ACTION_GROUPS, ACTIONS, doneBy, itemLink, monthsSince, monthWord, plainSentence, type HistoryRow } from "../history";
import { arrivedWords, foundPath, timeLeft } from "../theft";

const row = (o: Partial<HistoryRow>): HistoryRow => ({
  id: 1, at: "2026-12-28T13:10:00Z", actor: "a", actor_name: "Neil Basu", actor_handle: null, action: "photo_approve", target_user: null, target_name: null, target_handle: null,
  photo_id: "27df5dbc-0000-4000-8000-000000000001", photo_title: "Childhood", photo_there: true, preview_key: null, order_id: null, licence_no: null, code: null, thing: null, note: null, ...o,
});

describe("Admin History: what was done, to which photo (item 30)", () => {
  it("names the photo with its number and links it", () => {
    expect(plainSentence(row({}))).toBe("put Childhood #27df5dbc on sale");
    expect(plainSentence(row({ action: "photo_withdraw" }))).toBe("took Childhood #27df5dbc off sale");
    expect(itemLink(row({}))).toBe("/admin/mp_photos?edit=27df5dbc-0000-4000-8000-000000000001");
    expect(itemLink(row({ photo_there: false }))).toBeNull();
  });
  it("opens the order for money, the code for a coupon", () => {
    expect(itemLink(row({ action: "order_refund", order_id: "o1" }))).toBe("/admin/mp_orders?q=o1&dates=all");
    expect(plainSentence(row({ action: "coupon_end", code: "NEWYEAR15", photo_id: null, photo_title: null }))).toBe("ended the coupon NEWYEAR15");
  });
  it("leaves out the words of a missing photo or person", () => {
    const none = { photo_id: null, photo_title: null };
    expect(plainSentence(row({ ...none, action: "report_rejected", target_user: "b", target_name: "Meera" }))).toBe("closed the report of Meera");
    expect(plainSentence(row({ ...none, action: "order_refund" }))).toBe("gave the money back");
    expect(plainSentence(row({ ...none, action: "photo_reject" }))).toBe("turned down a photo");
    expect(plainSentence(row({ ...none, action: "something_new" }))).toBe("something new");
  });
  it("a preview is made by the site, not by the account of its job", () => {
    expect(doneBy(row({ action: "photo_ready", actor_name: "member.db9be324" }))).toBeNull();
    expect(doneBy(row({ actor: null, actor_name: null }))).toBeNull();
    expect(doneBy(row({}))).toEqual({ id: "a", name: "Neil Basu" });
    expect(doneBy(row({ actor_name: null }))).toEqual({ id: "a", name: "Deleted account" });
  });
  it("the list of actions holds every action once, and no sentence keeps a bracket", () => {
    const all = ACTION_GROUPS.flatMap((g) => g.actions.map(([k]) => k));
    expect(all.length).toBe(Object.keys(ACTIONS).length);
    for (const a of all) expect(plainSentence(row({ action: a, photo_id: null, photo_title: null }))).not.toMatch(/[{}]| {2}/);
  });
  it("months run from the first line to now, in India time", () => {
    const now = new Date("2026-12-31T20:00:00Z");                      // 1 January 2027 in India
    expect(monthsSince("2026-11-30T19:00:00Z", now)).toEqual(["2027-01", "2026-12"]);
    expect(monthsSince(null, now)).toEqual(["2027-01"]);
    expect(monthWord("2026-12", new Date(2026, 11, 29))).toBe("December");
    expect(monthWord("2026-12", new Date(2027, 0, 2))).toBe("December 2026");
  });
});

describe("reports: the time that is left (item 35)", () => {
  const now = Date.parse("2026-12-29T12:00:00Z"), ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
  it("24 hours to look at it, 15 days to decide", () => {
    expect(timeLeft({ status: "new", created_at: ago(3) }, now)).toEqual({ late: false, words: "21 h left" });
    expect(timeLeft({ status: "new", created_at: ago(26) }, now)).toEqual({ late: true, words: "2 h late" });
    expect(timeLeft({ status: "in_review", created_at: ago(26) }, now)).toEqual({ late: false, words: "13 days left" });
    expect(timeLeft({ status: "actioned", created_at: ago(26) }, now)).toBeNull();
  });
  it("says when it arrived", () => {
    expect(arrivedWords(ago(26), now)).toBe("Arrived 26 h ago");
    expect(arrivedWords(ago(0.2), now)).toBe("Arrived 12 min ago");
    expect(arrivedWords(ago(24 * 6), now)).toBe("Arrived 6 days ago");
  });
  it("a deleted post has no link", () => {
    expect(foundPath({ kind: "post", item_id: "x", there: false })).toBeNull();
    expect(foundPath({ kind: "story", item_id: "x", there: true })).toBeNull();
  });
});
