#!/usr/bin/env node
/**
 * AFTER POST, THE MEMBER SEES THEIR OWN COMMENT (Owner 28 Nov 2026, Meta's way) —
 * `node tools/uishot/comment-scroll-own-shots.mjs <out-dir>`
 *
 * Real screens, Chromium, app (`?native=1`, phone 390): the comments sheet with a LONG list (`&long=1`), scrolled to
 * the top, then a comment is posted and a reply is posted. After each Post the member's own new row must be inside
 * the visible part of the list. Fails if it is not (that is what the list did before this fix).
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const OUT = process.argv[2];
if (!OUT) throw new Error("usage: comment-scroll-own-shots.mjs <out-dir>");
mkdirSync(OUT, { recursive: true });

const PORT = Number(process.env.SHOT_PORT ?? 5297);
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

/** Is the row with this text inside the visible part of its scrolling list? */
const inView = (page, text) =>
  page.evaluate((t) => {
    const row = [...document.querySelectorAll("[data-comment-row]")].find((r) => r.textContent?.includes(t));
    if (!row) return "missing";
    let box = row.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const a = row.getBoundingClientRect();
    const b = box ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    return a.top >= b.top - 1 && a.bottom <= b.bottom + 1 ? "visible" : `off-screen (row ${Math.round(a.top)}–${Math.round(a.bottom)}, list ${Math.round(b.top)}–${Math.round(b.bottom)})`;
  }, text);

const post = async (page, text) => {
  const box = page.locator("textarea, input[type='text'], [contenteditable='true']").last();
  await box.click();
  await box.fill(text);
  await page.getByRole("button", { name: "Send" }).last().click();
  await page.waitForTimeout(800);
};

try {
  await waitForServer();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: "reduce", isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/uiharness.html?scene=comments-v3-sample&strict=0&native=1&long=1`, { waitUntil: "load", timeout: 180000 });
  await page.locator("[data-comment-row]").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(OUT, "1-long-list-before-post-REAL.png") });

  await post(page, "My new comment 👍");
  const c = await inView(page, "My new comment");
  console.log(`after Post (comment): ${c}`);
  if (c !== "visible") fail(`own new comment is ${c}`);
  await page.screenshot({ path: join(OUT, "2-after-post-comment-REAL.png") });

  // Reply to the comment at the top (its replies start folded), then post.
  await page.evaluate(() => document.querySelector("[data-comment-row]")?.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(300);
  await page.locator("[data-comment-row]").filter({ hasText: "Wonderful picture" }).getByRole("button", { name: "Reply" }).first().click();
  // Move away from it, so the reply has to be brought back into view.
  await page.evaluate(() => [...document.querySelectorAll("[data-comment-row]")].pop()?.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(300);
  await post(page, "My reply to Amit");
  const r = await inView(page, "My reply to Amit");
  console.log(`after Post (reply): ${r}`);
  if (r !== "visible") fail(`own new reply is ${r}`);
  await page.screenshot({ path: join(OUT, "3-after-post-reply-REAL.png") });
  await browser.close();
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);
