// A2 (2 Dec 2026): does the drawn text (highlighter) wrap EXACTLY like the real text (transparent textarea)?
// Scrollbars ON (desktop Chrome/Edge show 10–17px ones; that was the cause). Needs `npm run ui:harness`.
// Usage: node textbox-drift.mjs <outdir> [scene]
import { chromium } from "playwright";
const [OUT = ".", scene = "mention-list-over-comment-box"] = process.argv.slice(2);
const LONG =
  "This is a long pasted comment about the photo, the light and the composition. " +
  "TO TO TO the second line of the reply keeps going with some words and a URL https://www.50mmretina.com/competitions/very-long-slug-without-spaces-at-all-1234567890 " +
  "and then more and more words so that the box has to scroll after five lines of text, " +
  "because members paste long notes here all the time.\nNew line one\nNew line two\nNew line three end.";
const b = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
let bad = 0;
for (const vp of [{ w: 390, h: 844, m: true }, { w: 768, h: 1024, m: true }, { w: 1280, h: 900, m: false }]) {
  for (const engine of ["chromium"]) {
    const ctx = await b.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: 2, isMobile: vp.m, hasTouch: vp.m, colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:5199/uiharness.html?scene=${scene}&mentionall=1`, { waitUntil: "load", timeout: 180000 }); await page.waitForSelector(".mention-input__input", { timeout: 180000 });
    const ta = page.locator(".mention-input textarea, textarea.mention-input__input").first();
    await ta.click();
    await page.keyboard.insertText(LONG);
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const ta = document.querySelector(".mention-input__input");
      const hl = document.querySelector(".mention-input__highlighter");
      const cs = (e) => getComputedStyle(e);
      const pick = (e) => { const s = cs(e); return { w: e.clientWidth, ow: e.offsetWidth, sh: e.scrollHeight, ch: e.clientHeight, st: e.scrollTop,
        pad: s.padding, font: s.font, ls: s.letterSpacing, ws: s.whiteSpace, wb: s.wordBreak, ow2: s.overflowWrap, bs: s.boxSizing, bw: s.borderWidth, ff: s.fontFeatureSettings, tr: s.textRendering }; };
      return { ta: pick(ta), hl: pick(hl), scrollbar: ta.offsetWidth - ta.clientWidth };
    });
    const diff = r.ta.w !== r.hl.w || Math.abs(r.ta.sh - r.hl.sh) > 1 || r.ta.font !== r.hl.font || r.ta.ls !== r.hl.ls || r.ta.ws !== r.hl.ws || r.ta.ow2 !== r.hl.ow2 || r.ta.wb !== r.hl.wb;
    if (diff) bad++;
    console.log(`${vp.w}px ${diff ? "DRIFT" : "same"} scrollbar=${r.scrollbar}px`);
    for (const k of Object.keys(r.ta)) if (String(r.ta[k]) !== String(r.hl[k])) console.log(`   ${k}: textarea=${r.ta[k]} | drawn=${r.hl[k]}`);
    await page.screenshot({ path: `${OUT}/drift-${vp.w}.png`, clip: await page.locator(".mention-input").first().boundingBox().then((x) => ({ x: Math.max(0, x.x - 10), y: Math.max(0, x.y - 10), width: Math.min(vp.w, x.width + 20), height: x.height + 20 })) });
    await ctx.close();
  }
}
await b.close();
console.log(bad ? `RESULT: ${bad} DRIFT` : "RESULT: no drift");
process.exit(bad ? 1 : 0);
