import { describe, expect, it } from "vitest";
import {
  AGAIN_WAIT_MS, FIRST_WAIT_MS, checkDue, isDue, parseRecord, recordChoice, reviewCardKey, reviewCardPreview,
} from "@/lib/review/reviewCard";

const memStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const T0 = Date.UTC(2026, 11, 8);
const U = "user-1";

describe("review card: when it shows (Owner 8 Dec 2026)", () => {
  it("first open only writes the date; the card waits 2 days", () => {
    const s = memStore();
    expect(checkDue(s, U, T0)).toBe(false);
    expect(parseRecord(s.getItem(reviewCardKey(U)))).toEqual({ first: T0, notNow: 0 });
    expect(checkDue(s, U, T0 + FIRST_WAIT_MS - 1)).toBe(false);
    expect(checkDue(s, U, T0 + FIRST_WAIT_MS)).toBe(true);
  });

  it("Write a review → never again", () => {
    const s = memStore();
    checkDue(s, U, T0);
    recordChoice(s, U, "review", T0 + FIRST_WAIT_MS);
    expect(checkDue(s, U, T0 + 365 * FIRST_WAIT_MS)).toBe(false);
  });

  it("Not now → once more after 14 days, then never", () => {
    const s = memStore();
    checkDue(s, U, T0);
    const t1 = T0 + FIRST_WAIT_MS;
    recordChoice(s, U, "not-now", t1);
    expect(checkDue(s, U, t1 + AGAIN_WAIT_MS - 1)).toBe(false);
    expect(checkDue(s, U, t1 + AGAIN_WAIT_MS)).toBe(true);
    recordChoice(s, U, "not-now", t1 + AGAIN_WAIT_MS);
    expect(checkDue(s, U, t1 + 100 * AGAIN_WAIT_MS)).toBe(false);
  });

  it("each member has their own record", () => {
    const s = memStore();
    checkDue(s, U, T0);
    expect(checkDue(s, "user-2", T0 + FIRST_WAIT_MS)).toBe(false);
    expect(checkDue(s, U, T0 + FIRST_WAIT_MS)).toBe(true);
  });

  it("storage blocked → never", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(checkDue(blocked, U, T0 + 10 * FIRST_WAIT_MS)).toBe(false);
    expect(() => recordChoice(blocked, U, "review", T0)).not.toThrow();
  });

  it("a broken record is not guessed into shape: it starts again from today", () => {
    expect(parseRecord("not json")).toBeNull();
    expect(parseRecord(JSON.stringify({ notNow: 1 }))).toBeNull();
    const s = memStore();
    s.setItem(reviewCardKey(U), "{bad");
    expect(checkDue(s, U, T0)).toBe(false);
    expect(parseRecord(s.getItem(reviewCardKey(U)))?.first).toBe(T0);
  });

  it("the web preview survives the phone's / → /feed hop (remembered for the tab)", () => {
    const s = memStore();
    expect(reviewCardPreview("", s)).toBe(false);
    expect(reviewCardPreview("?review-card=preview", s)).toBe(true);
    expect(reviewCardPreview("", s)).toBe(true);
    expect(reviewCardPreview("?review-card=other", memStore())).toBe(false);
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(reviewCardPreview("", blocked)).toBe(false);
  });

  it("isDue respects done and the Not-now limit", () => {
    expect(isDue({ first: T0, notNow: 0, done: true }, T0 + 99 * FIRST_WAIT_MS)).toBe(false);
    expect(isDue({ first: T0, notNow: 2, lastNotNow: T0 }, T0 + 99 * AGAIN_WAIT_MS)).toBe(false);
  });
});
