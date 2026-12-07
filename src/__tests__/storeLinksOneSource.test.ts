/**
 * Store links — one source (Owner 7 Dec 2026: home page lacked the App Store link
 * because it hard-coded the Play URL). Every Google Play / App Store page URL in
 * the app comes from src/lib/native/appLinks.ts (PLAY_STORE_URL / APP_STORE_URL /
 * storeUrlForThisDevice). Excepted: answers.ts (the AEO fact list, mirrored
 * byte-for-byte into the Deno copy, which cannot import app code).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_STORE_URL, PLAY_STORE_URL, storeUrlForThisDevice } from "@/lib/native/appLinks";

const ROOT = join(__dirname, "../..");
const SRC = join(ROOT, "src");
const ALLOWED = new Set(["src/lib/native/appLinks.ts", "src/lib/answers/answers.ts"]);
const STORE_URL = /play\.google\.com\/store|apps\.apple\.com\/app/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules") walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe("store links — one source", () => {
  it("no store page URL is written outside appLinks.ts (answers.ts excepted)", () => {
    const offenders = walk(SRC)
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((rel) => !ALLOWED.has(rel) && STORE_URL.test(readFileSync(join(ROOT, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("answers.ts states the same two store URLs as appLinks.ts", () => {
    const answers = readFileSync(join(SRC, "lib/answers/answers.ts"), "utf8");
    expect(answers).toContain(PLAY_STORE_URL);
    expect(answers).toContain(APP_STORE_URL);
  });

  it("the home footer shows both stores from the one source", () => {
    const home = readFileSync(join(SRC, "pages/Index.tsx"), "utf8");
    expect(home).toMatch(/href:\s*PLAY_STORE_URL/);
    expect(home).toMatch(/href:\s*APP_STORE_URL/);
  });

  it("Get App picks the store by device", () => {
    expect(storeUrlForThisDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe(APP_STORE_URL);
    expect(storeUrlForThisDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe(APP_STORE_URL);
    expect(storeUrlForThisDevice("Mozilla/5.0 (Linux; Android 14; Pixel 8)", 5)).toBe(PLAY_STORE_URL);
    expect(storeUrlForThisDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0)).toBe(PLAY_STORE_URL);
  });
});
