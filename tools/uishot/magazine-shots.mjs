#!/usr/bin/env node
/**
 * MAGAZINE (PR-D) — `node tools/uishot/magazine-shots.mjs <out-dir>`
 *
 * Photographs the REAL Magazine pages (library /magazine, issue page /magazine/<slug>, reader
 * /magazine/<slug>/read in Book / Single page / Scroll view, the phone ⋯ More menu, the bookmark chooser)
 * at phone upright 390×844, phone sideways 844×390 and desktop 1280×900, against the local dev server with
 * every Supabase and CDN request answered by Playwright: one 15-page sample issue (odd count → one blank
 * inside-back page), page pictures drawn as SVG. Nothing reaches a real database.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const OUT = process.argv[2];
if (!OUT) throw new Error("usage: magazine-shots.mjs <out-dir>");
mkdirSync(OUT, { recursive: true });

const PORT = Number(process.env.SHOT_PORT ?? 5311);
const BASE = `http://127.0.0.1:${PORT}`;
const SB = "https://testprojectref0000x.supabase.co";
const CDN = "cdn.shots.test";
const viteBin = join(dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin", "vite.js");
const server = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  stdio: "ignore",
  env: {
    ...process.env,
    VITE_SUPABASE_URL: SB,
    VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key-not-real",
    VITE_SUPABASE_PROJECT_ID: "testprojectref0000x",
    VITE_CDN_HOST: CDN,
  },
});

async function waitForServer() {
  for (let i = 0; i < 180; i++) {
    try {
      if ((await fetch(`${BASE}/`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("vite did not start");
}

/* ---------- the sample issue ---------- */
const N = 15;
const STORIES = [
  { page: 4, title: "Monsoon Streets", photographer: "Rahul Sen" },
  { page: 6, title: "Desert Light", photographer: "Ananya Iyer" },
  { page: 8, title: "The Quiet Hour", photographer: "Tenzin Norbu" },
  { page: 10, title: "Night Market", photographer: "Farah Khan" },
  { page: 12, title: "Why 50mm", photographer: "Editorial team" },
  { page: 14, title: "Competition winner: Mist", photographer: "Meera Das" },
];
const ISSUE = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "december-2026",
  title: "The Light Issue",
  issue_label: "December 2026",
  issue_number: 12,
  subtitle: "A rain-soaked street, a desert at dawn, a mountain before sunrise and a market after dark.",
  description:
    "Four photographers follow the light with a 50mm lens: Rahul Sen in monsoon Kolkata, Ananya Iyer in the Thar desert, Tenzin Norbu in the Himalaya and Farah Khan in Hyderabad's night market.\n\nPlus a technique guide, the reader portfolio and November's competition winner. Free to read.",
  cover_key: "magazine/iss/cover/c1.webp",
  cover_w: 900,
  cover_h: 1230,
  live_version: "22222222-2222-4222-8222-222222222222",
  page_count: N,
  page_w: 900,
  page_h: 1230,
  music_key: null,
  music_title: "",
  music_volume: 0.25,
  admin_readers: 63450,
  admin_rating: 4.8,
  admin_rating_count: 2678,
  contents: STORIES,
  seo_title: "",
  seo_description: "",
  first_published_at: "2026-12-01T06:00:00Z",
  published_at: "2026-12-01T06:00:00Z",
};
const OLDER = [
  ["Night Lights", "November 2026", 11, "2026-11-01"],
  ["Forest Mornings", "October 2026", 10, "2026-10-01"],
  ["Sand & Wind", "December 2025", 2, "2025-12-01"],
].map(([title, label, num, d], k) => ({
  ...ISSUE,
  id: `3333333${k}-3333-4333-8333-333333333333`,
  slug: label.toLowerCase().replace(/\s+/g, "-"),
  title,
  issue_label: label,
  issue_number: num,
  cover_key: `magazine/iss${k}/cover/c${k + 2}.webp`,
  first_published_at: `${d}T06:00:00Z`,
}));
const PAGES = Array.from({ length: N }, (_, i) => {
  const n = i + 1;
  const photo = n % 3 === 0 || n === 1 || n === N;
  return {
    page_no: n,
    key_l: `magazine/iss/v/p${n}-l.webp`,
    key_m: `magazine/iss/v/p${n}-m.webp`,
    key_s: `magazine/iss/v/p${n}-s.webp`,
    width: 900,
    height: 1230,
    text: photo ? "" : `Page ${n}. The light arrives before the city wakes; the tram line shines after the rain and the market lamps come on one by one. ${"A fifty millimetre lens sees the street the way the eye does. ".repeat(6)}`,
    description: photo ? `Photograph on page ${n}: a street in soft morning light.` : "",
  };
});

const HUES = [210, 28, 160, 340, 48, 280, 190, 8, 120, 300, 60, 230, 15, 175, 260];
function pageSvg(n, cover) {
  const h = HUES[(n - 1) % HUES.length];
  const photo = cover || n % 3 === 0 || n === 1 || n === N;
  const lines = Array.from({ length: 16 }, (_, k) => `<rect x="70" y="${640 + k * 30}" width="${k % 5 === 4 ? 420 : 760}" height="12" rx="6" fill="#3b3b3b" opacity=".55"/>`).join("");
  const body = photo
    ? `<rect x="0" y="0" width="900" height="1230" fill="url(#g)"/><circle cx="640" cy="360" r="120" fill="#fff6d8" opacity=".85"/><path d="M0 900 L260 640 L470 820 L700 560 L900 760 L900 1230 L0 1230Z" fill="#000" opacity=".35"/>`
    : `<rect width="900" height="1230" fill="#fbfaf7"/><rect x="70" y="120" width="760" height="420" rx="6" fill="url(#g)"/>${lines}`;
  const title = cover
    ? `<text x="70" y="170" font-family="Georgia,serif" font-size="96" font-weight="700" fill="#fff">THE 50MM RETINA</text><text x="70" y="1120" font-family="Georgia,serif" font-size="64" fill="#fff">The Light Issue</text>`
    : `<text x="70" y="${photo ? 1150 : 600}" font-family="Georgia,serif" font-size="44" fill="${photo ? "#fff" : "#1b1b1b"}">Page ${n}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1230" viewBox="0 0 900 1230"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},55%,62%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360},45%,28%)"/></linearGradient></defs>${body}${title}</svg>`;
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
}

async function wire(page) {
  await page.route(`https://${CDN}/**`, (route) => {
    const u = new URL(route.request().url());
    const m = /p(\d+)-/.exec(u.pathname);
    const c = /\/c(\d+)\.webp$/.exec(u.pathname);
    const svg = c ? pageSvg(Number(c[1]) + 3, true) : pageSvg(m ? Number(m[1]) : 1, false);
    return route.fulfill({ status: 200, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" }, body: svg });
  });
  await page.route(`${SB}/**`, (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const single = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (u.pathname === "/rest/v1/rpc/magazine_open") return json(route, true);
    if (u.pathname === "/rest/v1/magazine_issues") {
      const slug = u.searchParams.get("slug");
      if (u.searchParams.get("select") === "id,live_version") return json(route, { id: ISSUE.id, live_version: ISSUE.live_version });
      if (slug) {
        const hit = [ISSUE, ...OLDER].find((i) => `eq.${i.slug}` === slug);
        return hit ? json(route, hit) : json(route, { code: "PGRST116", message: "no rows" }, 406);
      }
      return json(route, [ISSUE, ...OLDER]);
    }
    if (u.pathname === "/rest/v1/magazine_pages") return json(route, PAGES);
    if (u.pathname.startsWith("/rest/v1/")) return json(route, single ? null : []);
    if (u.pathname.startsWith("/auth/v1/")) return json(route, {});
    if (u.pathname.startsWith("/functions/v1/")) return json(route, {});
    return json(route, {});
  });
}

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 900 };

async function shot(browser, name, viewport, path, steps, opts = {}) {
  if (process.env.SHOT_ONLY && !process.env.SHOT_ONLY.split(",").some((s) => name.includes(s))) return;
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: opts.dpr ?? 2, hasTouch: viewport.width < 1000, isMobile: viewport.width < 1000 && !opts.desktopUA });
  await ctx.addInitScript((v) => {
    try {
      localStorage.setItem("mag.view", JSON.stringify(v));
      // The cookie choice was already made (the banner is site chrome, not part of these screens).
      localStorage.setItem("cookie_consent_v2", JSON.stringify({ essential: true, analytics: false, timestamp: "2026-12-01T00:00:00Z" }));
    } catch {
      /* fine */
    }
  }, opts.view ?? "book");
  const page = await ctx.newPage();
  await wire(page);
  page.setDefaultTimeout(180000);
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 240000 });
  if (process.env.SHOT_DEBUG) {
    page.on("console", (m) => console.log("console", m.type(), m.text().slice(0, 300)));
    page.on("pageerror", (e) => console.log("pageerror", e.message));
  }
  if (steps) await steps(page);
  if (process.env.SHOT_DEBUG) {
    await page.waitForTimeout(1500);
    console.log(JSON.stringify(await page.evaluate(() => ({
      parent: document.querySelector(".stf__parent")?.getAttribute("style"),
      parentRect: JSON.stringify(document.querySelector(".stf__parent")?.getBoundingClientRect()),
      book: document.querySelector(".mz-book")?.getAttribute("style"),
      items: [...document.querySelectorAll(".stf__item")].map((e) => (e.dataset.page ?? "blank") + " " + (e.getAttribute("style") ?? "").slice(0, 160)).filter((s) => !s.includes("display: none")),
    })), null, 1));
  }
  await page.waitForTimeout(1200);
  const file = join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: !!opts.fullPage });
  console.log("shot", file);
  await ctx.close();
}

const start = async (p) => {
  await p.getByTestId("magazine-go").click({ timeout: 60000 });
  await p.waitForTimeout(1500);
};

try {
  await waitForServer();
  const browser = await chromium.launch();
  const lib = async (p) => p.getByTestId("magazine-library").waitFor({ timeout: 90000 });
  const iss = async (p) => p.getByTestId("magazine-issue").waitFor({ timeout: 90000 });
  const rd = async (p) => p.getByTestId("magazine-start").waitFor({ timeout: 90000 });

  await shot(browser, "library-desktop", DESKTOP, "/magazine", lib, { fullPage: true, dpr: 1 });
  await shot(browser, "library-phone", PHONE, "/magazine", lib, { fullPage: true });
  await shot(browser, "issue-desktop", DESKTOP, `/magazine/${ISSUE.slug}`, iss, { fullPage: true, dpr: 1 });
  await shot(browser, "issue-phone", PHONE, `/magazine/${ISSUE.slug}`, iss, { fullPage: true });
  await shot(browser, "reader-start-phone", PHONE, `/magazine/${ISSUE.slug}/read`, rd);
  await shot(browser, "reader-book-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => (await rd(p), await start(p)), { dpr: 1 });
  await shot(browser, "reader-book-phone-upright", PHONE, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => (await rd(p), await start(p)));
  await shot(browser, "reader-book-phone-sideways", SIDEWAYS, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => (await rd(p), await start(p)));
  await shot(browser, "reader-single-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read?page=5`, async (p) => (await rd(p), await start(p)), { dpr: 1, view: "single" });
  await shot(browser, "reader-scroll-phone", PHONE, `/magazine/${ISSUE.slug}/read?page=3`, async (p) => (await rd(p), await start(p)), { view: "scroll" });
  await shot(browser, "reader-odd-last-spread-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read?page=14`, async (p) => (await rd(p), await start(p)), { dpr: 1 });
  await shot(browser, "reader-bookmark-choose-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read?page=6`, async (p) => {
    await rd(p);
    await start(p);
    await p.getByTestId("magazine-bookmark").click();
  }, { dpr: 1 });
  await shot(browser, "reader-more-phone", PHONE, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => {
    await rd(p);
    await start(p);
    // Phones hide the bars while reading: tap the middle of the page to show them first.
    await p.touchscreen.tap(195, 420);
    await p.waitForTimeout(600);
    await p.getByRole("button", { name: /^More:/ }).click();
  });
  await shot(browser, "reader-swipe-turned-phone", PHONE, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => {
    await rd(p);
    await start(p);
    // One finger, slow, from the MIDDLE of the page to the left: the page must turn (not only from a corner).
    const cdp = await p.context().newCDPSession(p);
    const y = 420;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 250, y }] });
    for (let x = 240; x >= 120; x -= 10) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
      await p.waitForTimeout(30);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await p.waitForTimeout(1500);
  });
  await shot(browser, "reader-pinch-zoomed-phone", PHONE, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => {
    await rd(p);
    await start(p);
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 170, y: 420, id: 1 }, { x: 220, y: 440, id: 2 }] });
    for (let k = 1; k <= 12; k++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 170 - k * 8, y: 420 - k * 6, id: 1 }, { x: 220 + k * 8, y: 440 + k * 6, id: 2 }] });
      await p.waitForTimeout(30);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
  if (process.env.SHOT_EXTRA) {
    // Alignment checks at the tablet width and on the reader panels (not part of the standard set).
    const TABLET = { width: 768, height: 1024 };
    await shot(browser, "extra-library-768", TABLET, "/magazine", lib, { fullPage: true });
    await shot(browser, "extra-issue-768", TABLET, `/magazine/${ISSUE.slug}`, iss, { fullPage: true });
    await shot(browser, "extra-reader-768", TABLET, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => (await rd(p), await start(p)));
    await shot(browser, "extra-reader-start-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read`, rd, { dpr: 1 });
    await shot(browser, "extra-reader-bars-phone", PHONE, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => {
      await rd(p);
      await start(p);
      await p.touchscreen.tap(195, 420);
      await p.waitForTimeout(400);
    });
    await shot(browser, "extra-reader-thumbs-desktop", DESKTOP, `/magazine/${ISSUE.slug}/read?page=4`, async (p) => {
      await rd(p);
      await start(p);
      await p.getByRole("button", { name: "All pages" }).first().click();
    }, { dpr: 1 });
  }
  await browser.close();
} finally {
  server.kill();
}
