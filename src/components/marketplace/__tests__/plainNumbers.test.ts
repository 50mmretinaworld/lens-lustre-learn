/**
 * A licence number, photo number or coupon code is written in the same font as the text around it, in bold (Owner,
 * 29 Dec 2026: "licence number is unreadable"). The typewriter font (font-mono = Space Mono) draws M and W as a blot.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string, like: RegExp) => readdirSync(dir).filter((f) => like.test(f)).map((f) => join(dir, f));

describe("numbers in the marketplace", () => {
  it("never use the typewriter font", () => {
    const all = [...files("src/components/marketplace", /\.tsx$/), ...files("src/components/admin/marketplace", /\.tsx$/),
      ...files("src/pages", /^(Marketplace.*|LicenceCheck)\.tsx$/), ...files("src/styles", /^(mp-|marketplace).*\.css$/)];
    expect(all.length).toBeGreaterThan(40);
    // the starter key box (a secret, typed by nobody but the admin) is the one exception
    expect(all.filter((f) => !f.endsWith("PreviewStarter.tsx") && /font-mono|monospace/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
