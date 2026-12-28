#!/usr/bin/env node
/**
 * WRITE AN ARTICLE — `node tools/uishot/article-studio-shots.mjs <out-dir> [names]`   (names: a pattern, e.g. "walk" or "drop|find")
 *
 * Photographs the REAL JournalEditor page (scenes screen-journal-new / screen-journal-edit, journalSample.ts) and walks
 * it like a person: types, uses "/", formats, adds photos, a table, a video, a link, publishes. After each step it
 * checks what would be saved. ARTICLES=<json file> opens those rows instead of the sample. PHOTOS=<folder> is where the
 * photos it drops come from (else drawn ones; "z-before" and "z-after" are used for the slider). Uploads really run: the store at photos.invalid is answered here.
 * SHOT_OLD=1 marks the run as the old page (pictures only, no walk).
 * SHOT_BASE=<url> uses a dev server that is already running.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

const OUT = process.argv[2];
const ONLY = process.argv[3];
if (!OUT) throw new Error("usage: article-studio-shots.mjs <out-dir> [name-part]");
mkdirSync(OUT, { recursive: true });
const OLD = !!process.env.SHOT_OLD;
const rows = process.env.ARTICLES ? JSON.parse(readFileSync(process.env.ARTICLES, "utf8")) : null;

const svg = (c) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="${c}"/></svg>`);
const dir = process.env.PHOTOS;
/** [name, type, base64] of the photos a walk drops. */
let PICS = dir ? readdirSync(dir).filter((f) => /\.(webp|jpe?g|png)$/i.test(f)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).map((f) => [f, f.endsWith("webp") ? "image/webp" : f.endsWith("png") ? "image/png" : "image/jpeg", readFileSync(join(dir, f)).toString("base64")]) : null;

const PORT = Number(process.env.SHOT_PORT ?? 5317);
const BASE = process.env.SHOT_BASE ?? `http://127.0.0.1:${PORT}`;
const viteBin = join(dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin", "vite.js");
const server = process.env.SHOT_BASE ? null : spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
  stdio: "ignore",
  env: { ...process.env, VITE_SUPABASE_URL: "https://testprojectref0000x.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key-not-real", VITE_SUPABASE_PROJECT_ID: "testprojectref0000x" },
});
async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/uiharness.html`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("vite did not start");
}

const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1280, height: 800 };
const TABLET = { width: 768, height: 1024 };
const PHONE = { width: 390, height: 844 };
const problems = [];
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — ${got}`}`); if (!ok) problems.push(name); };

const body = (p) => p.getByTestId("editor-body");
/** What the page would save now: the last write, after asking it to save. */
async function saved(p) {
  await p.waitForTimeout(400);
  await p.keyboard.press("Control+s");
  await p.waitForFunction(() => !/Saving/.test(document.querySelector("[data-testid=article-studio] header")?.textContent ?? ""), null, { timeout: 10000 });
  await p.waitForTimeout(150);
  return p.evaluate(() => (globalThis.__harnessJournalWrites ?? []).at(-1)?.body);
}

const type = (p, t) => p.keyboard.type(t, { delay: 4 });

async function writeArticle(p) {
  await p.getByLabel("Title", { exact: true }).fill("A morning with one lens");
  await p.getByLabel("Summary", { exact: true }).fill("Three hours, one 50mm lens and the first soft light over the river ghats.");
  await body(p).click();
  await type(p, "The light arrives before the city wakes.");
  await p.keyboard.press("Enter");
}

/** Holds files over a point as the computer's file window would; `let go` drops them. */
async function hold(p, pics, x, y, letGo) {
  await p.evaluate(async ({ pics, x, y, letGo }) => {
    const dt = new DataTransfer();
    for (const [name, type, b64] of pics) dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
    const at = document.elementFromPoint(x, y);
    for (const kind of ["dragenter", "dragover", ...(letGo ? ["drop"] : [])]) {
      at.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, clientX: x, clientY: y }));
      await new Promise((r) => setTimeout(r, 60));
    }
  }, { pics, x, y, letGo });
}
/** The middle of something, after bringing it into view. */
async function middle(p, loc, fx = 0.5, fy = 0.5) {
  await loc.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await p.waitForTimeout(250);
  const b = await loc.boundingBox();
  return [b.x + b.width * fx, b.y + b.height * fy, b];
}
/** Drags with the real mouse. */
async function drag(p, from, to, done) {
  await p.mouse.move(from[0], from[1]);
  await p.mouse.down();
  await p.mouse.move(from[0] + 12, from[1] + 12, { steps: 3 });
  await p.mouse.move(to[0], to[1], { steps: 12 });
  await p.mouse.move(to[0] + 1, to[1], { steps: 2 });
  await p.waitForTimeout(150);
  if (done) await done();
  await p.mouse.up();
  await p.waitForTimeout(300);
}
const stored = (p) => p.waitForFunction(() => ![...document.querySelectorAll("[data-testid=article-studio] img")].some((i) => i.src.startsWith("blob:")), null, { timeout: 25000 });
const slash = async (p, word) => { await type(p, `/${word}`); await p.getByTestId("editor-slash").waitFor(); await p.keyboard.press("Enter"); await p.waitForTimeout(200); };
const menu = async (p, item) => { await p.getByRole("button", { name: "More" }).click(); await p.getByRole("menuitem", { name: item }).click(); await p.waitForTimeout(300); };
/** Pastes as the browser does. */
const paste = (p, html) => p.evaluate((h) => {
  const dt = new DataTransfer();
  dt.setData("text/html", h);
  dt.setData("text/plain", "x");
  document.activeElement.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
}, html);

/** [name, scene, viewport, steps, needs the new page] */
const SHOTS = [
  ["new-empty-desktop", "screen-journal-new", DESKTOP],
  ["new-empty-phone", "screen-journal-new", PHONE],
  ["edit-desktop", "screen-journal-edit", DESKTOP],
  ["edit-laptop", "screen-journal-edit", LAPTOP],
  ["edit-tablet", "screen-journal-edit", TABLET],
  ["edit-phone", "screen-journal-edit", PHONE],
  ["slash-menu-desktop", "screen-journal-new", DESKTOP, async (p) => { await writeArticle(p); await type(p, "/"); await p.getByTestId("editor-slash").waitFor(); }, true],
  ["selection-bar-desktop", "screen-journal-edit", DESKTOP, async (p) => {
    const para = body(p).locator("p").nth(1);
    await para.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await p.waitForTimeout(300);
    const box = await para.boundingBox();
    await p.mouse.move(box.x + 2, box.y + 12);
    await p.mouse.down();
    await p.mouse.move(box.x + 330, box.y + 14, { steps: 8 });
    await p.mouse.up();
    await p.getByTestId("editor-selection-bar").waitFor();
  }, true],
  ["photo-tools-desktop", "screen-journal-edit", DESKTOP, async (p) => {
    const img = p.getByTestId("editor-image").first();
    await p.mouse.move(20, 400);
    if (!(await img.count())) return;
    await img.scrollIntoViewIfNeeded();
    await img.locator("img").click();
    await p.waitForTimeout(300);
  }, true],
  ["google-desktop", "screen-journal-edit", DESKTOP, async (p) => { await p.getByRole("tab", { name: "Google" }).click(); }, true],
  ["checks-desktop", "screen-journal-edit", DESKTOP, async (p) => { await p.getByRole("tab", { name: /Checks/ }).click(); }, true],
  ["preview-computer", "screen-journal-edit", DESKTOP, async (p) => { await p.getByRole("button", { name: "Computer" }).click(); }, true],
  ["preview-phone", "screen-journal-edit", DESKTOP, async (p) => { await p.getByRole("button", { name: "Phone" }).click(); }, true],
  ["publish-desktop", "screen-journal-new", DESKTOP, async (p) => { await writeArticle(p); await p.getByRole("button", { name: "Publish", exact: true }).click(); await p.getByRole("dialog").waitFor(); }, true],
  ["details-phone", "screen-journal-edit", PHONE, async (p) => { await p.getByRole("button", { name: "Details" }).click(); await p.getByRole("dialog").waitFor(); }, true],
  ["preview-phone-on-phone", "screen-journal-edit", PHONE, async (p) => { await p.getByRole("button", { name: "Preview" }).click(); }, true],

  ["walk-text", "screen-journal-new", LAPTOP, async (p) => {
    await writeArticle(p);
    await type(p, "## ");
    await type(p, "The first frame");
    await p.keyboard.press("Enter");
    await p.keyboard.press("Control+b");
    await type(p, "Bold");
    await p.keyboard.press("Control+b");
    await type(p, " and plain");
    await p.keyboard.press("Enter");
    await type(p, "- one");
    await p.keyboard.press("Enter");
    await type(p, "two");
    await p.keyboard.press("Enter");
    await p.keyboard.press("Enter");
    await type(p, "/tip");
    await p.keyboard.press("Enter");
    await type(p, "Carry a cloth");
    let w = await saved(p);
    check("title saved", w?.title === "A morning with one lens", w?.title);
    check("text, heading, bold, list, tip saved as clean HTML", w?.body === "<p>The light arrives before the city wakes.</p><h2>The first frame</h2><p><strong>Bold</strong> and plain</p><ul><li>one</li><li>two</li></ul><p class=\"a-note\">Carry a cloth</p>", w?.body);
    check("a new article is stored as a draft", w?.status === "draft", w?.status);
    // table
    await p.keyboard.press("Enter");
    await type(p, "/table");
    await p.keyboard.press("Enter");
    await type(p, "Lens");
    w = await saved(p);
    check("table saved", /<table><tbody><tr><th[^>]*>Lens<\/th>/.test(w?.body ?? "") && (w.body.match(/<tr>/g) ?? []).length === 3, w?.body?.slice(-500));
    await p.getByRole("button", { name: "Table", exact: true }).click();
    await p.getByRole("menuitem", { name: "Row below" }).click();
    w = await saved(p);
    check("row added", (w?.body.match(/<tr>/g) ?? []).length === 4, w?.body?.match(/<tr>/g)?.length);
    const n = await p.evaluate(() => globalThis.__harnessJournalWrites.filter((x) => x.method === "POST").length);
    check("one article made, not several", n === 1, n);
    check("page address now opens this article", (await p.evaluate(() => location.pathname)).startsWith("/journal/edit/"), await p.evaluate(() => location.pathname));
  }, true],
  ["walk-media", "screen-journal-new", LAPTOP, async (p) => {
    await writeArticle(p);
    await type(p, "/youtube");
    await p.keyboard.press("Enter");
    await p.getByLabel("YouTube link").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    await p.getByRole("button", { name: "Add video" }).click();
    await p.getByTestId("editor-video").waitFor();
    let w = await saved(p);
    check("video saved", w?.body.includes('<div class="a-video"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"'), w?.body);
    // link over a selected word
    const para = body(p).locator("p").first();
    await para.dblclick({ position: { x: 20, y: 12 } });
    await p.keyboard.press("Control+k");
    await p.getByLabel("Link address").fill("50mmretina.com/courses");
    await p.keyboard.press("Enter");
    w = await saved(p);
    check("link saved", /<a href="https:\/\/50mmretina\.com\/courses">/.test(w?.body ?? ""), w?.body?.slice(0, 200));
    // a photo from the device: shown at once, never saved with the temporary address
    await p.getByTestId("editor-file").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
    await p.waitForTimeout(300);
    w = await saved(p);
    check("no temporary photo address is ever saved", !w?.body.includes("blob:"), w?.body);
    check("a photo that fails to upload leaves the sentence whole", /<\/a> light arrives before the city wakes\.<\/p>/.test(w?.body ?? ""), w?.body?.slice(0, 200));
    // HTML view and back
    const before = w.body;
    await p.getByRole("button", { name: "HTML", exact: true }).click();
    check("HTML view shows the saved HTML", (await p.getByLabel("HTML", { exact: true }).inputValue()).startsWith("<p>"), "");
    await p.getByRole("button", { name: "Back to writing" }).click();
    w = await saved(p);
    check("back in the writing view", await body(p).isVisible(), "still in HTML view");
    check("HTML view and back changes nothing", w?.body === before, `\nBEFORE ${before.slice(0, 160)}\nAFTER  ${w?.body.slice(0, 160)}`);
    // undo
    await body(p).locator("p").first().click();
    await p.keyboard.press("End");
    await type(p, " Extra");
    await p.keyboard.press("Control+z");
    w = await saved(p);
    check("undo works", !w?.body.includes("Extra"), w?.body?.slice(0, 200));
  }, true],
  ["walk-live-article", "screen-journal-edit", LAPTOP, async (p) => {
    await p.waitForTimeout(3500);
    check("opening an article saves nothing", (await p.evaluate(() => (globalThis.__harnessJournalWrites ?? []).length)) === 0, "a write was sent");
    check("Update is off until something changes", await p.getByRole("button", { name: "Update" }).isDisabled(), "enabled");
    const first = body(p).locator("p").first();
    const text = await first.textContent();
    await first.click();
    await p.keyboard.press("End");
    await type(p, " New line.");
    await p.waitForTimeout(3500);
    check("a live article is not changed until Update", (await p.evaluate(() => (globalThis.__harnessJournalWrites ?? []).length)) === 0, "a write was sent");
    const w = await saved(p);
    check("update keeps it published with its first date", w?.status === "published" && w?.published_at?.startsWith(rows ? "" : "2026-10-01"), JSON.stringify([w?.status, w?.published_at]));
    check("the web address is not touched", w && !("slug" in w), Object.keys(w ?? {}).join());
    check("the author is not touched", w && !("author_id" in w), Object.keys(w ?? {}).join());
    check("the old text is still there", w?.body.includes("New line.") && htmlText(w.body).includes(htmlText(text).slice(0, 60)), w?.body?.slice(0, 200));
  }, true],

  ["walk-drop", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await type(p, "Second line of the story.");
    await p.keyboard.press("Enter");
    await type(p, "Third line of the story.");
    // held between the first and the second line: a line shows the place
    let [x, y] = await middle(p, body(p).locator("p").nth(1), 0.4, 0.2);
    await hold(p, PICS.slice(0, 1), x, y, false);
    check("a line shows where a dropped photo lands", await p.getByTestId("photo-drop-line").isVisible(), "no line");
    await p.screenshot({ path: join(OUT, "NEW-drop-line.png") });
    await hold(p, PICS.slice(0, 1), x, y, true);
    await p.getByTestId("editor-image").waitFor();
    await stored(p);
    let w = await saved(p);
    check("a dropped photo is uploaded and lands on the line", /city wakes\.<\/p><figure class="a-img[^"]*"><img src="https:\/\/photos\.invalid\/[^"]+"[^>]*>.*<\/figure><p>Second line/.test(w?.body ?? ""), w?.body);
    // beside it: side by side
    [x, y] = await middle(p, p.getByTestId("editor-image").locator("img"), 0.9, 0.5);
    await hold(p, PICS.slice(1, 2), x, y, false);
    check("the line stands upright beside a photo", await p.getByTestId("photo-drop-line").getByText("Side by side").isVisible(), "not upright");
    await p.screenshot({ path: join(OUT, "NEW-drop-beside.png") });
    await hold(p, PICS.slice(1, 2), x, y, true);
    await p.getByTestId("editor-grid").waitFor();
    await stored(p);
    w = await saved(p);
    check("dropped beside a photo, the two become a grid", /<div class="a-grid a-grid--2">(<img[^>]*>){2}<\/div>/.test(w?.body ?? ""), w?.body);
    // a grid photo dragged with the mouse below the last line becomes its own photo
    const last = body(p).locator("p").filter({ hasText: "Third line" });
    const blocks = async () => ((await saved(p))?.body.match(/<img/g) ?? []).length;
    const [gx, gy] = await middle(p, p.getByTestId("editor-grid").locator("[data-photo-cell]").nth(1));
    const lb = await last.boundingBox();
    await drag(p, [gx, gy], [lb.x + 200, lb.y + lb.height - 3]);
    w = await saved(p);
    check("a photo dragged out of a grid moves; both are photos again", !w?.body.includes("a-grid") && (w?.body.match(/<figure/g) ?? []).length === 2 && /Third line of the story\.<\/p><figure/.test(w?.body ?? ""), w?.body);
    await p.keyboard.press("Escape");
    // several at once
    [x, y] = await middle(p, last, 0.4, 0.1);
    await hold(p, PICS.slice(0, 3), x, y, true);
    await p.getByTestId("editor-grid").waitFor();
    await stored(p);
    w = await saved(p);
    check("three dropped at once become a grid of three", /a-grid--3">(<img[^>]*>){3}/.test(w?.body ?? ""), w?.body);
    // a file that is not a photo is refused
    await hold(p, [["notes.txt", "text/plain", btoa("hello")]], x, y, true);
    check("a file that is not a photo adds nothing", (await blocks()) === 5 && !(await body(p).innerText()).includes("hello"), await blocks());
    // the cover takes its own drops
    [x, y] = await middle(p, p.getByRole("button", { name: /Add a cover photo/ }));
    await hold(p, PICS.slice(0, 1), x, y, true);
    await p.getByRole("button", { name: "Crop & Upload" }).click();
    await p.getByRole("button", { name: "Change cover" }).waitFor();
    w = await saved(p);
    check("a photo dropped on the cover becomes the cover, not text", /^https:\/\/photos\.invalid\//.test(w?.cover_image_url ?? "") && (w.body.match(/<img/g) ?? []).length === 5, JSON.stringify([w?.cover_image_url, (w?.body.match(/<img/g) ?? []).length]));
    await p.getByRole("button", { name: "Choose what stays in view" }).click();
    [x, y] = await middle(p, p.getByTestId("cover-focus"), 0.25, 0.75);
    await p.mouse.click(x, y);
    await p.screenshot({ path: join(OUT, "NEW-cover-focus.png") });
    w = await saved(p);
    check("the cover's chosen part is saved", w?.cover_focus === "25% 75%", w?.cover_focus);
    await p.getByRole("button", { name: "Done" }).click();
  }, true],
  ["walk-resize", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await p.getByTestId("editor-file").setInputFiles({ name: PICS[0][0], mimeType: PICS[0][1], buffer: Buffer.from(PICS[0][2], "base64") });
    await p.getByTestId("editor-image").waitFor();
    await stored(p);
    const img = p.getByTestId("editor-image").locator("img");
    await img.click();
    const [, , b] = await middle(p, img);
    const h = await p.getByTestId("resize-right").boundingBox();
    await p.mouse.move(h.x + 8, h.y + 8);
    await p.mouse.down();
    await p.mouse.move(h.x + 8 - b.width * 0.19, h.y - 60, { steps: 10 });
    await p.screenshot({ path: join(OUT, "NEW-resize.png") });
    await p.mouse.up();
    const w = await saved(p);
    check("pulling the corner makes the photo smaller", /a-img--w[^>]*style="--w: ?(5[5-9]|6\d)%/.test(w?.body ?? ""), w?.body);
  }, true],
  ["walk-blocks", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await slash(p, "contents");
    check("nothing of the typed command stays in the text", !(await body(p).innerText()).includes("/"), await body(p).innerText());
    await body(p).locator("p").last().click();
    await type(p, "## What I carry");
    await p.keyboard.press("Enter");
    await slash(p, "before");
    for (const [i, side] of ["Before photo", "After photo"].entries()) {
      const [x, y] = await middle(p, p.getByRole("button", { name: side }));
      await hold(p, [PICS.find(([f]) => f.startsWith(i ? "z-after" : "z-before")) ?? PICS[i]], x, y, true);
      await p.waitForTimeout(300);
    }
    await stored(p);
    await body(p).locator("p").last().click();
    await slash(p, "questions");
    await p.getByLabel("Question 1").fill("Which lens?");
    await p.getByLabel("Answer 1").fill("Any 50mm.");
    await body(p).locator("p").last().click();
    await slash(p, "button");
    await p.getByLabel("Button text").fill("See the courses");
    await p.getByLabel("Button link").fill("/courses");
    await body(p).locator("p").last().click();
    await slash(p, "card");
    await p.getByRole("tab", { name: "Courses" }).click();
    await p.waitForTimeout(600);
    await p.screenshot({ path: join(OUT, "NEW-card-pick.png") });
    await p.getByRole("button", { name: /Street at night/ }).click();
    await body(p).locator("p").last().click();
    await slash(p, "columns");
    await type(p, "Left words");
    await p.waitForTimeout(200);
    const w = await saved(p);
    const b = w?.body ?? "";
    check("a photo dropped in a before/after box goes nowhere else", !b.includes("<figure"), b);
    check("contents list saved", b.includes('class="a-toc"'), b);
    check("before and after saved with two stored photos", /a-compare"><img src="https:\/\/photos\.invalid[^>]*><img src="https:\/\/photos\.invalid/.test(b), b);
    check("question saved", /<details><summary>Which lens\?<\/summary><p>Any 50mm\.<\/p><\/details>/.test(b), b);
    check("button saved", /a-btn"><a href="\/courses"[^>]*>See the courses<\/a>/.test(b), b);
    check("card saved", /a-card"><a href="\/courses\/street-at-night"/.test(b), b);
    check("columns saved with the words in the first", /a-cols"><div class="a-col"><p>Left words<\/p><\/div><div class="a-col">/.test(b), b);
    await p.getByRole("button", { name: "HTML", exact: true }).click();
    await p.getByRole("button", { name: "Back to writing" }).click();
    check("the writing view comes back", await p.getByTestId("editor-card").getByText("Course", { exact: true }).isVisible().catch(() => false), "still in HTML view");
    const again = await saved(p);
    check("all blocks survive HTML view and back", again?.body === b, `\nBEFORE ${b}\nAFTER  ${again?.body}`);
    await body(p).evaluate((el) => el.querySelector("[data-testid=editor-compare]").scrollIntoView({ block: "center" }));
    await p.waitForTimeout(400);
    await p.screenshot({ path: join(OUT, "NEW-blocks-writing.png") });
    await p.getByRole("button", { name: "Computer" }).click();
    await p.locator(".a-compare--on").waitFor();
    check("the preview's contents list is filled", (await p.getByTestId("article-preview").locator(".a-toc li").count()) === 1, "empty");
    await p.locator(".a-compare--on").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await p.waitForTimeout(500);
  }, true],
  ["walk-find", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await type(p, "A lens is a lens. ");
    await p.keyboard.press("Control+b");
    await type(p, "Le");
    await p.keyboard.press("Control+b");
    await type(p, "ns again.");
    await p.keyboard.press("Control+f");
    await p.getByLabel("Find", { exact: true }).fill("lens");
    await p.waitForTimeout(300);
    check("finds every place, also half bold", await p.getByText("1 of 3").isVisible(), await p.getByTestId("editor-find").innerText());
    await p.getByLabel("Replace with").fill("camera");
    await p.screenshot({ path: join(OUT, "NEW-find.png") });
    await p.getByRole("button", { name: "Replace all" }).click();
    const w = await saved(p);
    check("replace all", htmlText(w?.body ?? "").includes("A camera is a camera. camera again."), w?.body);
    await p.getByLabel("Find", { exact: true }).focus();
    await p.keyboard.press("Escape");
    check("Esc closes find", (await p.getByTestId("editor-find").count()) === 0, "still open");
    await p.keyboard.press("Control+/");
    await p.getByRole("dialog").waitFor();
    await p.screenshot({ path: join(OUT, "NEW-shortcuts.png") });
    await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
    await p.keyboard.press("Control+Shift+F");
    await p.getByRole("button", { name: "Leave focus mode" }).waitFor();
    check("focus mode hides the bars", (await p.getByRole("toolbar", { name: "Formatting" }).count()) === 0 && !(await p.locator("[data-testid=article-studio] > header").isVisible()), "bars still there");
    await p.mouse.move(1300, 700);
    await p.waitForTimeout(300);
    await p.screenshot({ path: join(OUT, "NEW-focus.png") });
    await p.keyboard.press("Escape");
    await p.waitForTimeout(200);
    check("Esc leaves focus mode", await p.locator("[data-testid=article-studio] > header").isVisible(), "still on");
  }, true],
  ["walk-paste", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await paste(p, `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body><!--StartFragment--><p class="MsoNormal" style="font-family:Calibri;font-size:11pt;color:black"><b>From Word</b> with <span style="font-size:20pt;font-family:'Comic Sans MS'">strange letters</span><o:p></o:p></p><h2 style="color:#2F5496">A Word heading</h2><p class="MsoListParagraphCxSpFirst" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span>first</p><p class="MsoListParagraphCxSpLast" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp;&nbsp;</span></span>second</p><!--EndFragment--></body></html>`);
    await p.waitForTimeout(500);
    let w = await saved(p);
    check("Word text arrives clean", (w?.body ?? "").includes("<p><strong>From Word</strong> with strange letters</p><h2>A Word heading</h2><ul><li>first</li><li>second</li></ul>"), w?.body);
  }, true],
  ["walk-schedule", "screen-journal-new", DESKTOP, async (p) => {
    await writeArticle(p);
    await saved(p);
    await p.getByRole("button", { name: "Publish", exact: true }).click();
    await p.getByRole("radio", { name: "At a set time" }).click();
    await p.getByLabel("Date and time").fill("2020-01-01T09:00");
    check("a past time is refused", await p.getByRole("button", { name: "Set the time" }).isDisabled(), "enabled");
    await p.getByLabel("Date and time").fill("2031-03-04T09:30");
    await p.screenshot({ path: join(OUT, "NEW-schedule.png") });
    const blocked = await p.getByRole("button", { name: "Set the time" }).isDisabled();
    check("a time can be set", !blocked, await p.getByRole("dialog").innerText());
    if (blocked) return;
    await p.getByRole("button", { name: "Set the time" }).click();
    await p.waitForTimeout(500);
    let w = await saved(p);
    check("still a draft, with its time", w?.status === "draft" && w?.publish_at?.startsWith("2031-03-04"), JSON.stringify([w?.status, w?.publish_at]));
    check("the top bar says when it goes live", /Goes live/.test(await p.locator("[data-testid=article-studio] header").innerText()), await p.locator("[data-testid=article-studio] header").innerText());
    await p.screenshot({ path: join(OUT, "NEW-schedule-set.png") });
    await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await menu(p, "Copy private link");
    const link = await p.evaluate(() => navigator.clipboard.readText());
    check("private link copied", /\/journal\/draft\/[0-9a-f-]{36}$/.test(link), link);
    await p.getByRole("button", { name: "Timer" }).click();
    await p.getByRole("button", { name: "Stop the timer" }).click();
    await p.waitForTimeout(500);
    w = await saved(p);
    check("the timer can be stopped", w?.publish_at === null, w?.publish_at);
    check("saving never touches the private link", !("preview_token" in (w ?? {})), JSON.stringify(w?.preview_token));
  }, true],
  ["walk-versions", "screen-journal-edit", DESKTOP, async (p) => {
    await menu(p, "Earlier versions");
    const list = p.getByRole("complementary", { name: "Earlier versions" }).getByRole("listitem");
    await list.first().waitFor();
    await list.first().getByRole("button").click();
    await p.getByRole("button", { name: "Bring it back" }).waitFor();
    await p.waitForTimeout(500);
    await p.screenshot({ path: join(OUT, "NEW-versions.png") });
    check("looking at a version changes nothing", (await p.evaluate(() => (globalThis.__harnessJournalWrites ?? []).length)) === 0, "a write was sent");
    await p.getByRole("button", { name: "Bring it back" }).click();
    await p.waitForTimeout(300);
    const w = await saved(p);
    check("the earlier version is back", w?.title === "Monsoon light" && w?.body.includes("Carry a dry cloth."), JSON.stringify([w?.title, w?.body?.slice(0, 200)]));
  }, true],
  ["walk-clash", "screen-journal-edit", DESKTOP, async (p) => {
    const other = () => p.evaluate(() => { Object.assign(globalThis.__harnessJournalRows[0], { title: "Changed by someone else", updated_at: new Date().toISOString() }); });
    await other();
    await body(p).locator("p").first().click();
    await p.keyboard.press("Control+Home");
    await type(p, "Mine. ");
    await p.keyboard.press("Control+s");
    await p.getByTestId("article-clash").waitFor();
    check("a save never goes over somebody else's", (await p.evaluate(() => globalThis.__harnessJournalRows[0].title)) === "Changed by someone else", "overwritten");
    await p.screenshot({ path: join(OUT, "NEW-clash.png") });
    await p.getByRole("button", { name: "Open the newer one" }).click();
    await p.waitForTimeout(500);
    check("the newer one opens", (await p.getByLabel("Title", { exact: true }).inputValue()) === "Changed by someone else", await p.getByLabel("Title", { exact: true }).inputValue());
    await other();
    await body(p).locator("p").first().click();
    await type(p, "Mine again. ");
    await p.keyboard.press("Control+s");
    await p.getByRole("button", { name: "Keep mine" }).click();
    await p.waitForTimeout(500);
    check("or mine is kept", (await p.evaluate(() => globalThis.__harnessJournalRows[0].body)).includes("Mine again."), "not saved");
  }, true],
  ["walk-links", "screen-journal-edit", DESKTOP, async (p) => {
    await p.evaluate(() => { globalThis.__harnessLinks = { "https://example.org/gone": "broken", "https://example.org/good": "ok" }; });
    await body(p).locator("p").first().click();
    await p.keyboard.press("Control+Home");
    await paste(p, '<p>See <a href="https://example.org/good">this guide</a> and <a href="https://example.org/gone">the old map</a>.</p>');
    await p.getByRole("tab", { name: /Checks/ }).click();
    await p.getByRole("button", { name: /^Check \d+ links?$/ }).click();
    await p.getByText("1 link does not work").waitFor();
    await p.getByText("the old map").last().scrollIntoViewIfNeeded();
  }, true],
  ["walk-reader", "screen-journal-read", DESKTOP, async (p) => {
    const pic = p.locator(".prose-editorial img").first();
    await pic.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await pic.click();
    await p.getByTestId("photo-viewer").waitFor();
    const count = () => p.getByTestId("photo-viewer").innerText();
    check("a tap opens the photo full screen", /1 of \d+/.test(await count()), await count());
    await p.keyboard.press("ArrowRight");
    check("the arrow shows the next one", /2 of \d+/.test(await count()), await count());
  }, true, "read"],
  ["reader-phone", "screen-journal-read", PHONE, undefined, true, "read"],
  // an article made of every new block, as a reader gets it, and open in the editor in the light theme and on a phone
  ...[["reader-blocks", "screen-journal-read", "read"], ["edit-blocks", "screen-journal-edit"]].flatMap(([n, scene, kind]) => [["desktop", DESKTOP], ["tablet", TABLET], ["phone", PHONE], ["light", DESKTOP]].map(([size, view]) =>
    [`${n}-${size}`, scene, view, async (p) => {
      if (!kind) check(`${n}-${size}: opens in the writing view`, await body(p).isVisible(), "HTML view");
      const at = p.locator(kind ? ".a-compare" : "[data-testid=editor-compare]").first();
      await at.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await p.evaluate(() => { const m = [...document.querySelectorAll("*")].find((e) => e.scrollTop > 0); m?.scrollBy(0, -120); });
      await p.waitForTimeout(700);
    }, true, kind, { blocks: true, light: size === "light" }])),
  ["draft-link-desktop", "screen-journal-draft", DESKTOP, undefined, true, "read"],
  ["draft-link-phone", "screen-journal-draft", PHONE, undefined, true, "read"],
];
/** Every new block, with the photos of the articles given. */
const everyBlock = (rows) => {
  const u = rows.flatMap((r) => [r.cover_image_url, ...(r.photo_gallery ?? [])]).filter(Boolean);
  const img = (i, alt = "") => `<img src="${u[i % u.length]}" alt="${alt}" loading="lazy">`;
  return `<p>Golden hour is short. This is how I plan for it, from the first scouting walk to the last frame.</p><div class="a-toc"></div><h2>Before and after</h2><div class="a-compare">${img(1, "Before")}${img(3, "After")}<p class="a-cap">Pull the line to compare</p></div><h2>Two ways to stand</h2><div class="a-cols"><div class="a-col"><figure class="a-img">${img(2)}<figcaption>Straight on</figcaption></figure></div><div class="a-col"><p>Stand straight on when the building is even on both sides.</p><p>Move to the side when you want depth.</p></div></div><div class="a-card"><a href="/courses/street-at-night">${img(4)}<span><strong>Street at night</strong><span>Course</span></span></a></div><h2>Questions</h2><div class="a-faq"><details><summary>Which lens do I need?</summary><p>Any 50mm.</p></details><details><summary>Do I need a tripod?</summary><p>Not before sunset.</p></details></div><div class="a-btn"><a href="/courses">See the courses</a></div>`;
};
const htmlText = (s) => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

try {
  await waitForServer();
  const browser = await chromium.launch();
  if (!PICS) {
    const p = await browser.newPage({ viewport: { width: 900, height: 600 } });
    PICS = [];
    for (const [i, c] of ["#2f5d73", "#a5673f", "#4d6b3c"].entries()) { await p.setContent(`<style>body{margin:0}</style>${svg(c)}`); PICS.push([`p${i}.png`, "image/png", (await p.screenshot()).toString("base64")]); }
    await p.close();
  }
  const jobs = SHOTS.filter(([n, , , , isNew]) => (!ONLY || new RegExp(ONLY).test(n)) && !(OLD && isNew));
  const run = async ([name, scene, viewport, steps, , kind, how]) => {
    const phone = viewport.width < 600;
    const context = await browser.newContext({ viewport, deviceScaleFactor: phone ? 2 : 1.5, reducedMotion: "reduce", isMobile: phone, hasTouch: phone });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    if (how?.light) await page.addInitScript(() => localStorage.setItem("theme", "light"));
    if (rows) await page.addInitScript((r) => { globalThis.__harnessJournalRows = r; }, rows.map((r, i) => (i ? r : { ...r, id: "44444444-4444-4444-8444-444444444444", ...(how?.blocks ? { body: everyBlock(rows) } : {}) })));
    const store = new Map();
    await page.route("https://photos.invalid/**", async (route) => {
      const r = route.request();
      const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": "*" };
      const key = new URL(r.url()).pathname;
      if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (r.method() === "PUT") { store.set(key, [r.postDataBuffer(), r.headers()["content-type"]]); return route.fulfill({ status: 200, headers }); }
      const got = store.get(key);
      return got?.[0] ? route.fulfill({ status: 200, headers, contentType: got[1], body: got[0] }) : route.fulfill({ status: 404, headers });
    });
    const missing = new Set();
    const errors = [];
    page.on("console", (m) => { if (/NO FIXTURE/.test(m.text())) missing.add(m.text().slice(0, 140)); });
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
    try {
      await page.goto(`${BASE}/uiharness.html?scene=${scene}&strict=0`, { waitUntil: "load", timeout: 90000 });
      if (OLD) await page.waitForSelector("text=Body Content", { timeout: 60000 });
      else await page.waitForSelector(kind === "read" ? ".prose-editorial p" : "[data-testid=article-studio]", { timeout: 60000 });
      // every photo on the page has arrived before the picture is taken, on the old page as on the new one
      await page.waitForFunction(() => [...document.images].filter((i) => i.getBoundingClientRect().width > 0 && i.loading !== "lazy").every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => console.log(`${name}: a photo did not arrive in 15 s`));
      await page.waitForTimeout(1200);
      if (steps) await steps(page);
      await page.waitForTimeout(500);
      const side = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (!OLD) check(`${name}: no sideways scroll`, side <= 0, `${side}px`);
    } catch (e) {
      check(`${name}: finished`, false, e.message.slice(0, 400));
    }
    await page.screenshot({ path: join(OUT, `${OLD ? "NOW" : "NEW"}-${name}.png`) });
    if (missing.size) check(`${name}: all data answered`, false, [...missing].join(" | "));
    if (errors.length) check(`${name}: no page errors`, false, errors.slice(0, 3).join(" | "));
    await context.close();
  };
  // the first page warms the dev server; the rest run four at a time
  if (jobs.length) await run(jobs[0]);
  const rest = jobs.slice(1);
  await Promise.all(Array.from({ length: 4 }, async () => { for (let j = rest.shift(); j; j = rest.shift()) await run(j); }));
  await browser.close();
} catch (e) {
  console.error(e);
  problems.push("script");
} finally {
  server?.kill();
}
console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall good");
process.exit(problems.length ? 1 : 0);
