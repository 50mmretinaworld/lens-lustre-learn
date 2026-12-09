/**
 * Brand name — always the full "50mm Retina World" (Owner 8 Dec 2026: "Its 50mm Retina
 * World not 50mm or 50mm Retina"). 9 Dec the site footer, the stories bar and the e-mail
 * settings still said "50mm Retina". This ratchet reads every text file the site, the
 * apps and the server functions are built from and fails on the short form.
 * A line break inside a comment ("50mm Retina\n * World") still counts as the full name.
 * supabase/migrations is history (applied SQL), so it is not scanned.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const SCAN = ["src", "functions", "supabase/functions", "public", "index.html"];
const TEXT = /\.(ts|tsx|js|mjs|json|html|txt|xml|webmanifest|css)$/;
const SHORT = /50mm Retina(?![\s*/#-]*World)/;
/** This file holds the short form on purpose (the pattern's own examples). */
const SELF = "src/__tests__/brandNameFull.test.ts";

function walk(path: string, out: string[] = []): string[] {
  if (!existsSync(path)) return out;
  if (statSync(path).isFile()) {
    if (TEXT.test(path)) out.push(path);
    return out;
  }
  for (const name of readdirSync(path)) {
    if (name === "node_modules") continue;
    walk(join(path, name), out);
  }
  return out;
}

describe("brand name — always 50mm Retina World", () => {
  it("no source file writes the short form \"50mm Retina\"", () => {
    const offenders = SCAN.flatMap((p) => walk(join(ROOT, p)))
      .map((file) => relative(ROOT, file).replace(/\\/g, "/"))
      .filter((rel) => rel !== SELF && SHORT.test(readFileSync(join(ROOT, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the pattern catches the short form and passes the full name", () => {
    expect(SHORT.test('label: "50mm Retina"')).toBe(true);
    expect(SHORT.test("Return to 50mm Retina")).toBe(true);
    expect(SHORT.test("50mm Retina World")).toBe(false);
    expect(SHORT.test("with 50mm Retina\n * World")).toBe(false);
  });
});
