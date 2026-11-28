#!/usr/bin/env node
/**
 * THE HONOUR POPUP, REAL RENDER (Owner 28 Nov 2026: "Any person can share two card at a time?? possible??") —
 * `node tools/uishot/honour-share-shots.mjs <out-dir>`
 *
 * Chromium, app (`?native=1`), phone 390 × 844. The Featured-photo lookups are answered here (network routes) with
 * a sample photo from the repo; the honour card is drawn by the real code on the real canvas. Fails unless there is
 * exactly ONE card and ONE Share button, plus "Not now".
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const OUT = process.argv[2];
if (!OUT) throw new Error("usage: honour-share-shots.mjs <out-dir>");
mkdirSync(OUT, { recursive: true });

const PORT = Number(process.env.SHOT_PORT ?? 5298);
const BASE = `http://127.0.0.1:${PORT}`;
const viteBin = join(dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin", "vite.js");
const server = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  stdio: "ignore",
  env: {
    ...process.env,
    VITE_SUPABASE_URL: "https://testprojectref0000x.supabase.co",
    VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key-not-real",
    VITE_SUPABASE_PROJECT_ID: "testprojectref0000x",
  },
});

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/uiharness.html`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("vite did not start");
}

let failed = false;
const fail = (m) => { console.error(`FAIL ${m}`); failed = true; };
const PHOTO = readFileSync("src/assets/agents/sophia.jpg");
const json = (body) => ({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });

try {
  await waitForServer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce", isMobile: true, hasTouch: true });
  await ctx.route("**/rest/v1/premium_featured_posts**", (r) => r.fulfill(json({ post_id: "p1" })));
  await ctx.route("**/rest/v1/posts**", (r) => r.fulfill(json({ image_url: "https://photos.example.test/featured.jpg", image_urls: null })));
  await ctx.route("https://photos.example.test/**", (r) => r.fulfill({ status: 200, contentType: "image/jpeg", headers: { "access-control-allow-origin": "*" }, body: PHOTO }));
  const page = await ctx.newPage();
  if (process.env.SHOT_DEBUG) { page.on("console", (m) => console.log("console:", m.text().slice(0, 200))); page.on("request", (q) => { if (!/\/(src|node_modules|@vite|@fs)\//.test(q.url())) console.log("req:", q.method(), q.url().slice(0, 160)); }); }
  await page.goto(`${BASE}/uiharness.html?scene=honour-share&strict=0&native=1`, { waitUntil: "load", timeout: 180000 });
  await page.getByRole("img", { name: "Your honour card" }).waitFor({ timeout: 60000 }).catch(() => fail("the card never drew"));
  await page.waitForTimeout(800);
  const cards = await page.getByRole("img", { name: "Your honour card" }).count();
  const shares = await page.getByRole("button", { name: /share/i }).count();
  const notNow = await page.getByRole("button", { name: "Not now" }).count();
  console.log(`cards=${cards} shareButtons=${shares} notNow=${notNow}`);
  if (cards !== 1 || shares !== 1 || notNow !== 1) fail("expected exactly one card, one Share, one Not now");
  await page.screenshot({ path: join(OUT, "honour-popup-NEW-app-REAL.png") });
  await browser.close();
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
