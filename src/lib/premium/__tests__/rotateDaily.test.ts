import { describe, it, expect } from "vitest";
import { rotateDaily } from "@/lib/premium/premiumMember";

const DAY = 86_400_000;

describe("rotateDaily — Premium row turns by one place a day", () => {
  const list = ["a", "b", "c", "d"];

  it("keeps every member, once", () => {
    const out = rotateDaily(list, new Date(5 * DAY));
    expect([...out].sort()).toEqual(list);
  });

  it("moves the front by one each day and comes back after a full turn", () => {
    const d0 = rotateDaily(list, new Date(8 * DAY));
    const d1 = rotateDaily(list, new Date(9 * DAY));
    expect(d1[0]).toBe(d0[1]);
    expect(rotateDaily(list, new Date(12 * DAY))).toEqual(d0);
  });

  it("gives every member a day at the front", () => {
    const fronts = new Set([0, 1, 2, 3].map((i) => rotateDaily(list, new Date((100 + i) * DAY))[0]));
    expect(fronts.size).toBe(list.length);
  });

  it("is the same all day long and does not touch the input", () => {
    const morning = rotateDaily(list, new Date(7 * DAY + 1000));
    const night = rotateDaily(list, new Date(8 * DAY - 1000));
    expect(morning).toEqual(night);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("leaves empty and single lists alone", () => {
    expect(rotateDaily([], new Date())).toEqual([]);
    expect(rotateDaily(["x"], new Date())).toEqual(["x"]);
  });
});
