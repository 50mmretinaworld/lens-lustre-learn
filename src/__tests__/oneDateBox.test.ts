/**
 * Owner, 29 Dec 2026 (correction 83): one calendar icon and one calendar for the whole project. Every date / time box is
 * <DateBox> (components/ui/date-box); a browser box or a hand-made calendar pop-up is refused here.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? (f === "__tests__" || f === "uiharness" ? [] : files(p)) : p.endsWith(".tsx") ? [p.replace(/\\/g, "/")] : [];
});
export const nativeBoxes = (src: string) => src.match(/<(input|Input)\b(?:(?!<|\/>)[\s\S])*?type=\{?["'](date|time|datetime-local|month|week)["']/g) ?? [];

describe("one date box", () => {
  it("the check sees a browser box, also over several lines, and leaves the shared one alone", () => {
    expect(nativeBoxes('<input id="a" type="date" />')).toHaveLength(1);
    expect(nativeBoxes('<Input\n  id="a"\n  type="datetime-local"\n/>')).toHaveLength(1);
    expect(nativeBoxes('<input type="text" /><DateBox type="date" />')).toHaveLength(0);
  });
  const all = files("src").map((f) => [f, readFileSync(f, "utf8")] as const);
  it("no browser date or time box is left", () => {
    expect(all.filter(([, t]) => nativeBoxes(t).length).map(([f]) => f)).toEqual([]);
  });
  it("only the date box, and the from-to box of Admin Orders, open the calendar", () => {
    expect(all.filter(([, t]) => t.includes('from "@/components/ui/calendar"')).map(([f]) => f)).toEqual(["src/components/admin/marketplace/RangeBox.tsx", "src/components/ui/date-box.tsx"]);
  });
});
