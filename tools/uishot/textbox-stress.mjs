// A2 autopsy (Owner 3 Dec 2026): "I clicked 'Photographers' to delete, it deleted 'honoured'; select a full
// sentence, only 90% highlights". Does what a member does, then checks the box acted on the word THEY SAW:
//   long comment + @followers + @all + a tagged member + pasted outside text, then N random actions:
//   double-click a visible word + Backspace · click after a word + Backspace ×3 · drag-select all · paste.
// "What they saw" = the drawn layer (highlighter) the eye reads; "what happened" = the real textarea.
// Needs `npm run ui:harness` (port 5199). Usage: node textbox-stress.mjs <outdir> [rounds=40] [engines=chromium,webkit]
import { chromium, webkit } from "playwright";
const [OUT = ".", ROUNDS = "40", ENG = "chromium,webkit"] = process.argv.slice(2);
const URL = "http://127.0.0.1:5199/uiharness.html?scene=mention-list-over-comment-box&mentionall=1";
const PASTE =
  "Dear Photographer,\n\nWe’re delighted to tell you that your work has been selected — “Featured Artist of the Week”.\n" +
  "• Prize:  a printed certificate\t(and a badge)\n• Deadline: 10 December 2026 😊\nRegards, 50mm Retina World team.";
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const engines = { chromium, webkit };
let failsAll = 0;
const pickProblems = [];
const OUTDIR = OUT;

let shotN = 0;
/** Is the suggestion list really visible (not covered by another element, not cut by a scrolling parent)? */
async function listCovered(page) {
  return page.evaluate(() => {
    // rows the list itself scrolls out of view (it shows 4 at a time) are not "hidden" — only rows in its window count
    const items = [...document.querySelectorAll(".mention-input__suggestions__item")].filter((it) => {
      const ul = it.closest("ul"); const a = it.getBoundingClientRect(), u = ul.getBoundingClientRect();
      return a.top >= u.top - 1 && a.bottom <= u.bottom + 1;
    });
    if (!items.length) return "no list";
    const bad = items.filter((it) => { const r = it.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !top || !it.contains(top); });
    return bad.length ? `${bad.length}/${items.length} suggestion rows hidden under: ${(() => { const r = bad[0].getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t ? t.tagName + "." + String(t.className).slice(0, 60) + " \"" + (t.innerText || "").slice(0, 30) + "\"" : "outside the screen"; })()}` : "";
  });
}
async function pick(page, typed, label) {
  await page.keyboard.type(typed, { delay: 15 });
  const item = page.locator(".mention-input__suggestions__item", { hasText: label }).first();
  try {
    await item.waitFor({ timeout: 8000 });
    const cov = await listCovered(page);
    if (cov) { pickProblems.push(`"${typed}": ${cov}`); await page.screenshot({ path: `${OUTDIR}/list-hidden-${++shotN}.png` }); }
    await item.click({ timeout: 3000 }).catch(async () => { await page.keyboard.press("Tab"); });
  } catch {
    // not offered to this login (e.g. @all on staging): tag a member instead
    for (let k = 0; k < typed.length; k++) await page.keyboard.press("Backspace");
    await page.keyboard.type("@a", { delay: 30 });
    const it = page.locator(".mention-input__suggestions__item");
    await it.nth(1).waitFor({ timeout: 10000 });
    const cov = await listCovered(page); if (cov) { pickProblems.push(`"@a": ${cov}`); await page.screenshot({ path: `${OUTDIR}/list-hidden-${++shotN}.png` }); }
    if (label === "all") await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Tab");
    console.log(`  (no "${label}" offered — tagged a member instead)`);
  }
}

// Map every visible character of the drawn layer to its index in the real text.
const layout = () => {
  let ta = document.querySelector("[data-stress]");
  let remounted = false;
  if (!ta) {
    // the box was replaced by a NEW element (remount): the member's caret/focus is lost there
    ta = [...document.querySelectorAll(".mention-input__input")].sort((a, b) => b.value.length - a.value.length)[0];
    if (!ta) return { gone: true, url: location.href, dialogs: document.querySelectorAll("[role=dialog]").length, active: document.activeElement?.tagName };
    ta.setAttribute("data-stress", "1"); remounted = true;
  }
  const hl = ta.parentElement.querySelector(".mention-input__highlighter");
  const box = ta.getBoundingClientRect();
  const chars = []; let idx = 0;
  const walk = (n, inMention) => {
    if (n.nodeType === 3) {
      for (let i = 0; i < n.data.length; i++) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const rects = r.getClientRects(); const q = rects[rects.length - 1] || r.getBoundingClientRect();
        chars.push({ i: idx, c: n.data[i], x: q.left, y: q.top, w: q.width, h: q.height, m: inMention,
          vis: q.top >= box.top + 2 && q.bottom <= box.bottom - 2 && q.width > 0 });
        idx++;
      }
    } else if (n.nodeType === 1) {
      const m = inMention || n.tagName === "STRONG";
      n.childNodes.forEach((c) => walk(c, m));
    }
  };
  hl.childNodes.forEach((c) => walk(c, false));
  const d0 = chars.map((c) => c.c).join(""); const drawn = d0.length === ta.value.length + 1 && /\s$/.test(d0) ? d0.slice(0, -1) : d0;
  return { remounted, focused: document.activeElement === ta, chars, drawn, real: ta.value, s: ta.selectionStart, e: ta.selectionEnd,
    taFont: getComputedStyle(ta).font, strongFont: hl.querySelector("strong") ? getComputedStyle(hl.querySelector("strong")).font : null };
};

function words(L) {
  const out = []; let cur = null;
  for (const ch of L.chars) {
    if (/[A-Za-z]/.test(ch.c) && !ch.m) { if (!cur) cur = { start: ch.i, chars: [] }; cur.chars.push(ch); }
    else { if (cur) out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.filter((w) => w.chars.length >= 3 && w.chars.every((c) => c.vis) && new Set(w.chars.map((c) => c.y)).size === 1)
    .map((w) => ({ start: w.start, end: w.start + w.chars.length, text: w.chars.map((c) => c.c).join(""), first: w.chars[0], last: w.chars[w.chars.length - 1] }));
}

for (const name of ENG.split(",")) {
  const VPS = process.env.VPS ? JSON.parse(process.env.VPS) : [{ w: 390, h: 844, m: true, d: 2 }, { w: 1280, h: 900, m: false, d: 2 }];
  for (const vp of VPS) {
    if (name === "webkit" && !vp.m && false) continue;
    const b = await engines[name].launch(name === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {});
    const ctxOpts = { viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.d ?? 2, isMobile: name === "chromium" ? vp.m : false, hasTouch: vp.m, colorScheme: "dark",
      ...(name === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}) };
    // STG=1: the REAL staging site, signed in as the admin test login (tools/uishot/_stg/, never committed).
    const STG = process.env.STG ? await import("./_stg/stg-session.mjs") : null;
    const ctx = STG ? await STG.signedInContext(b, ctxOpts) : await b.newContext(ctxOpts);
    const page = await ctx.newPage();
    if (STG) {
      await page.goto(STG.SITE + (process.env.STG_PATH || "/feed"), { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForTimeout(6000);
      const opener = page.locator('button[aria-label*="omment" i]').first();
      if (await opener.count()) { await opener.click(); }
      await page.waitForSelector(".mention-input__input", { timeout: 60000 });
    } else { await page.goto(URL, { waitUntil: "load", timeout: 180000 }); await page.waitForSelector(".mention-input__input", { timeout: 180000 }); }
    const EDIT = STG && process.env.STG_EDIT;
    if (EDIT) {
      // Edit the Owner's own long comment ("YOUR PHOTOGRAPH DESERVES TO BE FEATURED! …") — never saved.
      const dlg = page.locator("[role=dialog]").last();
      await dlg.getByText("DESERVES TO BE FEATURED", { exact: false }).first().hover();
      await dlg.locator('button[aria-label="Comment options"]').first().click();
      await page.getByRole("menuitem", { name: /edit/i }).first().click();
      await page.waitForTimeout(800);
      await page.evaluate(() => { const t = [...document.querySelectorAll(".mention-input__input")].find((x) => x.value.includes("DESERVES")); t.setAttribute("data-stress", "1"); });
      const bb = await page.locator("[data-stress]").boundingBox();
      await page.mouse.click(bb.x + 40, bb.y + 12); await page.waitForTimeout(200);
      await page.keyboard.press("Control+End");
      console.log("  editing comment, length", await page.evaluate(() => document.querySelector("[data-stress]").value.length));
    } else {
    const inDialog = page.locator("[role=dialog] .mention-input__input");
    const ta = (await inDialog.count()) ? inDialog.last() : page.locator(".mention-input__input").last();
    { const bb = await ta.boundingBox(); await page.mouse.click(bb.x + 40, bb.y + bb.height / 2); await page.waitForTimeout(300); }
    console.log("  focused:", await page.evaluate(() => document.activeElement?.tagName + " " + document.activeElement?.className));
    await page.evaluate(() => document.activeElement.setAttribute("data-stress", "1"));
    }
    await page.keyboard.type((EDIT ? " " : "") + "YOUR PHOTOGRAPH DESERVES TO BE FEATURED! Dear Photographers, we are delighted that you have been honoured by ", { delay: 2 });
    await pick(page, "@fol", "followers");
    await page.keyboard.type("and ", { delay: 2 });
    await pick(page, "@al", "all");
    await page.keyboard.type("and our judge ", { delay: 2 });
    if (STG) {
      await page.keyboard.type("@a", { delay: 30 });
      const it = page.locator(".mention-input__suggestions__item").filter({ hasNotText: /^(followers|all)\b/i });
      await it.nth(2).waitFor({ timeout: 10000 });
      { const cov = await listCovered(page); if (cov) { pickProblems.push(`"@a": ${cov}`); await page.screenshot({ path: `${OUTDIR}/list-hidden-${++shotN}.png` }); } }
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Tab");
    } else await pick(page, "@Amar", "Amara");
    await page.keyboard.type("who chose the winning frames. ", { delay: 2 });
    await page.keyboard.insertText(PASTE);
    const L0 = await page.evaluate(layout);
    const fails = [];
    const note = (k, msg) => { fails.push(`${k}: ${msg}`); };
    if (L0.drawn !== L0.real) {
      let k = 0; while (k < L0.drawn.length && L0.drawn[k] === L0.real[k]) k++;
      note("start", `drawn text ≠ real text from char ${k}: drawn "${JSON.stringify(L0.drawn.slice(k - 10, k + 30))}" real "${JSON.stringify(L0.real.slice(k - 10, k + 30))}" (lengths ${L0.drawn.length}/${L0.real.length})`);
    }
    console.log(`\n== ${name} ${vp.w}px  font textarea="${L0.taFont}"  tagged-name="${L0.strongFont}"`);
    for (let r = 0; r < +ROUNDS; r++) {
      const L = await page.evaluate(layout);
      if (L.gone) { note(r - 1, `the comment box is GONE after "${OPS[(r - 1 + 12) % 12]}" (url ${L.url}, dialogs ${L.dialogs}, focus ${L.active})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
      if (L.remounted) { note(r - 1, `the comment box was REPLACED by a new one after "${OPS[(r - 1 + 12) % 12]}" (focused now: ${L.focused})`); await page.screenshot({ path: `${OUTDIR}/remount-${r}.png` }); }
      if (L.drawn !== L.real) { note(r, `drawn ≠ real ("${L.drawn.slice(0, 40)}…" vs "${L.real.slice(0, 40)}…")`); break; }
      // scroll with the real wheel (no help from the test) so words on every line get their turn
      const bx = await page.locator("[data-stress]").boundingBox();
      await page.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2);
      await page.mouse.wheel(0, (rnd() - 0.5) * 240);
      await page.waitForTimeout(120);
      const L2 = await page.evaluate(layout);
      const ws = words(L2);
      const OPS = ["dblclick", "clickback", "shiftsel", "paste", "spellfix", "delkey", "tagback", "clickback", "selectall", "typemid", "spellfix", "dblclick"];
      const op = OPS[r % OPS.length];
      if (op === "spellfix" && ws.length) {
        // What spell-check "replace", Windows autocorrect and phone keyboards do: the browser itself selects a
        // word and replaces it in ONE step — no click, no key, so no separate "select" moment for the box to see.
        const w = ws[Math.floor(rnd() * ws.length)];
        await page.mouse.click(ws[0].last.x + ws[0].last.w - 1, ws[0].last.y + ws[0].last.h / 2); await page.waitForTimeout(60); // caret somewhere else first
        const S = await page.evaluate(layout);
        await page.evaluate(([a, b]) => { const t = document.querySelector("[data-stress]"); t.setSelectionRange(a, b); document.execCommand("insertText", false, "FIXED"); }, [w.start, w.end]);
        await page.waitForTimeout(80);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        const expect = S.real.slice(0, w.start) + "FIXED" + S.real.slice(w.end);
        if (A.real !== expect) {
          let p = 0; while (p < A.real.length && A.real[p] === expect[p]) p++;
          note(r, `browser replaced "${w.text}" (at ${w.start}) with "FIXED" → box shows "…${A.real.slice(Math.max(0, p - 15), p + 25)}…" (wrong from ${p})`);
        }
      } else if (op === "shiftsel" && ws.length) {
        // click after a word, Shift+Arrow-left over it, type a replacement
        const w = ws[Math.floor(rnd() * ws.length)];
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(40);
        for (let k = 0; k < w.text.length; k++) await page.keyboard.press("Shift+ArrowLeft");
        await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        if (S.real.slice(S.s, S.e) !== w.text) note(r, `Shift-selected over "${w.text}" → box selected "${S.real.slice(S.s, S.e)}"`);
        await page.keyboard.type("NEW", { delay: 10 }); await page.waitForTimeout(40);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        const expect = S.real.slice(0, S.s) + "NEW" + S.real.slice(S.e);
        if (A.real !== expect) note(r, `typing over the selection of "${w.text}" changed other text`);
      } else if (op === "delkey" && ws.length) {
        // click before a word, Delete ×2
        const w = ws[Math.floor(rnd() * ws.length)];
        await page.mouse.click(w.first.x + 0.5, w.first.y + w.first.h / 2); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        if (S.s !== w.start) note(r, `clicked before "${w.text}" → caret at ${S.s}, expected ${w.start}`);
        await page.keyboard.press("Delete"); await page.keyboard.press("Delete"); await page.waitForTimeout(40);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        if (A.real !== S.real.slice(0, S.s) + S.real.slice(S.s + 2)) note(r, `Delete ×2 at ${S.s} removed other text`);
      } else if (op === "tagback") {
        // Backspace right after a tagged name: that whole name goes, nothing else
        const tags = []; let cur = null;
        for (const c of L2.chars) { if (c.m) { if (!cur) cur = { start: c.i, chars: [] }; cur.chars.push(c); } else { if (cur) tags.push(cur); cur = null; } }
        if (cur) tags.push(cur);
        const vis = tags.filter((t) => t.chars.every((c) => c.vis) && new Set(t.chars.map((c) => c.y)).size === 1);
        if (vis.length) {
          const t = vis[Math.floor(rnd() * vis.length)]; const last = t.chars[t.chars.length - 1];
          await page.mouse.click(last.x + last.w - 0.5, last.y + last.h / 2); await page.waitForTimeout(40);
          const S = await page.evaluate(layout);
          const end = t.start + t.chars.length;
          if (S.s !== end) note(r, `clicked after tag "${t.chars.map((c) => c.c).join("")}" → caret ${S.s}, expected ${end}`);
          await page.keyboard.press("Backspace"); await page.waitForTimeout(60);
          const A = await page.evaluate(layout);
          const expect = S.real.slice(0, t.start) + S.real.slice(end);
          if (A.real !== expect) note(r, `Backspace after tag "${t.chars.map((c) => c.c).join("")}" → "${A.real.slice(Math.max(0, t.start - 10), t.start + 20)}"`);
          if (A.s !== t.start) note(r, `after removing a tag the caret is at ${A.s}, expected ${t.start}`);
        }
      } else if (op === "typemid" && ws.length) {
        const w = ws[Math.floor(rnd() * ws.length)];
        const mid = w.chars ? null : null; void mid;
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        await page.keyboard.type(" and more", { delay: 10 }); await page.waitForTimeout(40);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        if (A.real !== S.real.slice(0, S.s) + " and more" + S.real.slice(S.s)) note(r, `typing after "${w.text}" landed elsewhere`);
      } else if (op === "dblclick" && ws.length) {
        const w = ws[Math.floor(rnd() * ws.length)];
        const cx = (w.first.x + w.last.x + w.last.w) / 2, cy = w.first.y + w.first.h / 2;
        await page.mouse.dblclick(cx, cy); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        const got = S.real.slice(S.s, S.e).trim();
        if (got !== w.text) note(r, `double-clicked "${w.text}" → box selected "${got}"`);
        await page.keyboard.press("Backspace"); await page.waitForTimeout(40);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        const expect = S.real.slice(0, S.s) + S.real.slice(S.e);
        // Safari's own "smart delete" also takes ONE space next to a double-clicked word — that is the browser, and right.
        const smart = [S.real.slice(0, S.s - 1) + S.real.slice(S.e), S.real.slice(0, S.s) + S.real.slice(S.e + 1)];
        if (got === w.text && A.real !== expect && !(name === "webkit" && smart.includes(A.real))) {
          let p = 0; while (p < A.real.length && A.real[p] === S.real[p]) p++;
          let q = 0; while (q < A.real.length - p && A.real[A.real.length - 1 - q] === S.real[S.real.length - 1 - q]) q++;
          note(r, `Backspace after selecting "${w.text}" (at ${S.s}) removed "${S.real.slice(p, S.real.length - q)}" at ${p} and put "${A.real.slice(p, A.real.length - q)}"`);
        }
      } else if (op === "clickback" && ws.length) {
        const w = ws[Math.floor(rnd() * ws.length)];
        const cx = w.last.x + w.last.w - 1, cy = w.last.y + w.last.h / 2;
        await page.mouse.click(cx, cy); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        if (S.s !== w.end) note(r, `clicked after "${w.text}" → caret at ${S.s} ("…${S.real.slice(Math.max(0, S.s - 8), S.s)}|${S.real.slice(S.s, S.s + 8)}…"), expected ${w.end}`);
        for (let k = 0; k < 3; k++) await page.keyboard.press("Backspace");
        await page.waitForTimeout(40);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        const expect = S.real.slice(0, S.s - 3) + S.real.slice(S.s);
        if (A.real !== expect) note(r, `Backspace×3 at caret ${S.s} did not remove the 3 letters before the caret`);
      } else if (op === "selectall") {
        await page.evaluate(() => { const t = document.querySelector("[data-stress]"); t.scrollTop = 0; t.dispatchEvent(new Event("scroll")); });
        const S0 = await page.evaluate(layout);
        const vis = S0.chars.filter((c) => c.vis && c.c.trim());
        const a = vis[0], z = vis[vis.length - 1];
        await page.mouse.move(a.x + 0.5, a.y + a.h / 2); await page.mouse.down();
        await page.mouse.move(z.x + z.w - 0.5, z.y + z.h / 2, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        if (S.s !== a.i || S.e !== z.i + 1) note(r, `drag from "${a.c}"(${a.i}) to "${z.c}"(${z.i + 1}) selected ${S.s}..${S.e}`);
        await page.keyboard.press("ArrowRight");
      } else if (op === "paste" && ws.length) {
        const w = ws[Math.floor(rnd() * ws.length)];
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(40);
        const S = await page.evaluate(layout);
        const chunk = " (pasted: “Light & Shadow” — 2nd place)";
        if (name === "chromium") { await page.evaluate((t) => navigator.clipboard.writeText(t), chunk); await page.keyboard.press("Control+V"); }
        else await page.keyboard.insertText(chunk);
        await page.waitForTimeout(60);
        const A = await page.evaluate(layout); if (A.gone) { note(r, `the comment box is GONE right after this action (url ${A.url}, dialogs ${A.dialogs})`); await page.screenshot({ path: `${OUTDIR}/gone-${r}.png` }); break; }
        const expect = S.real.slice(0, S.s) + chunk + S.real.slice(S.e);
        if (A.real !== expect) note(r, `paste at ${S.s} landed elsewhere / changed other text`);
        if (A.drawn !== A.real) note(r, `after paste drawn ≠ real`);
      }
    }
    await page.screenshot({ path: `${OUT}/stress-${name}-${vp.w}.png` });
    console.log(fails.length ? fails.map((f) => "  ✗ " + f).join("\n") : "  ✓ every action hit the word on screen");
    console.log(`  ${fails.length} wrong of ${ROUNDS}`);
    failsAll += fails.length;
    await b.close();
  }
}
if (pickProblems.length) console.log("SUGGESTION LIST PROBLEMS:\n  " + pickProblems.join("\n  "));
console.log(failsAll ? `RESULT: ${failsAll} WRONG` : "RESULT: all actions correct");
process.exit(failsAll ? 1 : 0);
