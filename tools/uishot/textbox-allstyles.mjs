// A2: compare EVERY computed property that can move a letter, between the real (transparent) textarea and the
// drawn layer, in each scene. Needs `npm run ui:harness`. Usage: node textbox-allstyles.mjs [scene,...]
import { chromium } from "playwright";
const scenes = (process.argv[2] || "mention-list-over-comment-box,comments-panel").split(",");
const PROPS = ["font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-kerning", "font-variant-ligatures",
  "font-variant-numeric", "font-variant-caps", "font-feature-settings", "font-variation-settings", "font-optical-sizing", "font-synthesis",
  "line-height", "letter-spacing", "word-spacing", "text-indent", "text-transform", "text-rendering", "text-align", "direction",
  "white-space", "white-space-collapse", "text-wrap", "text-wrap-mode", "word-break", "overflow-wrap", "line-break", "hyphens", "tab-size",
  "padding-left", "padding-right", "padding-top", "border-left-width", "border-right-width", "border-top-width", "box-sizing", "-webkit-text-stroke-width",
  "-webkit-font-smoothing", "text-size-adjust", "-webkit-text-size-adjust", "zoom", "writing-mode", "unicode-bidi"];
const b = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
for (const sc of scenes) {
  for (const vp of [{ w: 390, m: true }, { w: 1536, m: false }]) {
    const ctx = await b.newContext({ viewport: { width: vp.w, height: 860 }, deviceScaleFactor: vp.m ? 3 : 1.25, isMobile: vp.m, hasTouch: vp.m, colorScheme: "dark" });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:5199/uiharness.html?scene=${sc}&mentionall=1`, { waitUntil: "load", timeout: 180000 });
    await page.waitForSelector(".mention-input__input", { timeout: 60000 }).catch(() => null);
    const res = await page.evaluate((PROPS) => {
      return [...document.querySelectorAll(".mention-input__input")].map((ta) => {
        const hl = ta.parentElement.querySelector(".mention-input__highlighter");
        if (!hl) return { err: "no highlighter" };
        const a = getComputedStyle(ta), z = getComputedStyle(hl);
        const diff = PROPS.filter((p) => a.getPropertyValue(p) !== z.getPropertyValue(p)).map((p) => `${p}: textarea=${a.getPropertyValue(p)} | drawn=${z.getPropertyValue(p)}`);
        return { w: [ta.clientWidth, hl.clientWidth], diff };
      });
    }, PROPS);
    console.log(`${sc} ${vp.w}px: ${res.length} box(es)`);
    res.forEach((r, i) => console.log(`  #${i} widths ${JSON.stringify(r.w)}${r.diff?.length ? "\n    " + r.diff.join("\n    ") : "  — identical"}`));
    await ctx.close();
  }
}
await b.close();
