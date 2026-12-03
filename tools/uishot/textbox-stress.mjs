// THE ONE TEXT BOX (TextComposer, Lexical) — walked like a member, in a real browser.
// Owner 3 Dec 2026: "write a big comment, tag followers and all, edit, remove random words anywhere,
// paste from another write-up — all will be wrong". This does exactly that, at random, and after EVERY
// action checks: (a) the box did what was done to the words ON SCREEN, (b) the text on screen equals the
// text that will be saved (Lexical's model), (c) the box was not replaced (focus/caret not lost).
//
// Usage:  node textbox-stress.mjs <outdir> [rounds=40] [engines=chromium,webkit]
//   default target: the local test copy (`npm run ui:harness`, port 5199)
//   STG=1            the real site signed in (needs tools/uishot/_stg/stg-session.mjs, never committed)
//   STG_SITE=url     another copy of the real site (e.g. http://127.0.0.1:5199 = local build, staging data)
//   STG_EDIT=1       edit the Owner's long "DESERVES TO BE FEATURED" comment instead of a new one (never saved)
//   VPS='[{"w":1536,"h":864,"m":false,"d":1.25}]'  screens
import { chromium, webkit } from "playwright";
const [OUT = ".", ROUNDS = "40", ENG = "chromium,webkit"] = process.argv.slice(2);
const HARNESS = (process.env.HARNESS_ORIGIN || "http://127.0.0.1:5199") + `/uiharness.html?scene=${process.env.SCENE || "mention-list-over-comment-box"}&mentionall=1&strict=0`;
const BOX = ".text-composer__input";
const PASTE =
  "Dear Photographer,\n\nWe’re delighted to tell you that your work has been selected — “Featured Artist of the Week”.\n" +
  "• Prize:  a printed certificate\t(and a badge)\n• Deadline: 10 December 2026 😊\nRegards, 50mm Retina World team.";
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const engines = { chromium, webkit };
let failsAll = 0;
const pickProblems = [];
let shotN = 0;

/** In the page: the box, its characters (with screen rects), model text, DOM text, selection. */
const snapshot = () => {
  let el = document.querySelector("[data-stress]");
  let remounted = false;
  if (!el) {
    el = [...document.querySelectorAll(".text-composer__input")].sort((a, b) => b.textContent.length - a.textContent.length)[0];
    if (!el) return { gone: true, url: location.href };
    el.setAttribute("data-stress", "1"); remounted = true;
  }
  // model (what will be saved, as names): walk the editor state JSON
  const ed = el.__lexicalEditor;
  const json = ed.getEditorState().toJSON();
  const nodeText = (n) => n.type === "linebreak" ? "\n" : n.children ? n.children.map(nodeText).join("") : (n.text ?? "");
  const model = json.root.children.map(nodeText).join("\n");
  let tagCount = 0;
  const countTags = (n) => { if (n.type === "member-tag") tagCount++; n.children?.forEach(countTags); };
  countTags(json.root);
  // screen: every character with its rect; tags marked
  const box = el.getBoundingClientRect();
  const chars = []; let idx = 0; const map = new Map();
  const paras = [...el.children];
  paras.forEach((p, pi) => {
    if (pi > 0) { chars.push({ i: idx, c: "\n", br: true }); idx++; }
    const walk = (n, tag) => {
      if (n.nodeType === 3) {
        map.set(n, idx);
        for (let i = 0; i < n.data.length; i++) {
          const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
          const rs = r.getClientRects(); const q = rs[rs.length - 1] || r.getBoundingClientRect();
          chars.push({ i: idx, c: n.data[i], x: q.left, y: q.top, w: q.width, h: q.height, m: tag,
            vis: q.top >= box.top + 2 && q.bottom <= box.bottom - 2 && q.width > 0 });
          idx++;
        }
      } else if (n.nodeName === "BR") {
        if (n.nextSibling || !n.parentElement.lastChild || n !== n.parentElement.lastChild || n.previousSibling) {
          if (n.nextSibling) { chars.push({ i: idx, c: "\n", br: true }); idx++; }
        }
      } else if (n.nodeType === 1) {
        const t = tag || n.classList?.contains("composer-tag");
        n.childNodes.forEach((c) => walk(c, t));
      }
    };
    p.childNodes.forEach((c) => walk(c, false));
  });
  const screen = chars.map((c) => c.c).join("");
  const sel = getSelection();
  const off = (node, o) => {
    if (node.nodeType === 3 && map.has(node)) return map.get(node) + o;
    // element boundary: count chars of preceding children
    const r = document.createRange(); r.setStart(el, 0);
    try { r.setEnd(node, o); } catch { return -1; }
    const frag = r.cloneContents();
    let n = 0; const w = (x) => { if (x.nodeType === 3) n += x.data.length; else if (x.nodeName === "BR" && x.nextSibling) n++; else x.childNodes?.forEach(w); };
    frag.childNodes.forEach((x, k) => { if (k > 0 && x.nodeName === "P") n++; w(x); });
    return n;
  };
  let s = -1, e = -1;
  if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
    const r = sel.getRangeAt(0); s = off(r.startContainer, r.startOffset); e = off(r.endContainer, r.endOffset);
  }
  return { tagCount, remounted, focused: document.activeElement === el, chars, model, screen, s, e, selText: sel ? sel.toString() : "" };
};

function words(L) {
  const out = []; let cur = null;
  for (const ch of L.chars) {
    if (!ch.br && /[A-Za-z]/.test(ch.c) && !ch.m) { if (!cur) cur = { start: ch.i, chars: [] }; cur.chars.push(ch); }
    else { if (cur) out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.filter((w) => w.chars.length >= 3 && w.chars.every((c) => c.vis) && new Set(w.chars.map((c) => c.y)).size === 1)
    .map((w) => ({ start: w.start, end: w.start + w.chars.length, text: w.chars.map((c) => c.c).join(""), first: w.chars[0], last: w.chars[w.chars.length - 1] }));
}
function tags(L) {
  const out = []; let cur = null;
  for (const c of L.chars) { if (c.m) { if (!cur) cur = { start: c.i, chars: [] }; cur.chars.push(c); } else { if (cur) out.push(cur); cur = null; } }
  if (cur) out.push(cur);
  return out.filter((t) => t.chars.every((c) => c.vis) && new Set(t.chars.map((c) => c.y)).size === 1);
}

async function listCovered(page) {
  return page.evaluate(() => {
    const items = [...document.querySelectorAll("[data-composer-option]")].filter((it) => {
      const ul = it.closest("ul"); const a = it.getBoundingClientRect(), u = ul.getBoundingClientRect();
      return a.top >= u.top - 1 && a.bottom <= u.bottom + 1;
    });
    if (!items.length) return "";
    const bad = items.filter((it) => { const r = it.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !t || !it.contains(t); });
    if (!bad.length) return "";
    const r = bad[0].getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return `${bad.length}/${items.length} suggestion rows hidden under ${t ? t.tagName + "." + String(t.className).slice(0, 50) : "the screen edge"}`;
  });
}

async function pickTag(page, typed, label, OUTDIR) {
  await page.keyboard.type(typed, { delay: 25 });
  const items = page.locator("[data-composer-option]");
  try {
    await items.first().waitFor({ timeout: 8000 });
  } catch { pickProblems.push(`"${typed}": no list appeared`); for (let k = 0; k < typed.length; k++) await page.keyboard.press("Backspace"); return false; }
  const cov = await listCovered(page);
  if (cov) { pickProblems.push(`"${typed}": ${cov}`); await page.screenshot({ path: `${OUTDIR}/list-hidden-${++shotN}.png` }); }
  const want = label ? items.filter({ hasText: label }).first() : items.filter({ hasNotText: "@" }).first();
  if (label && !(await want.count())) { pickProblems.push(`"${typed}": "${label}" not offered`); }
  const target = (await want.count()) ? want : items.nth(0);
  await target.click({ timeout: 3000 }).catch(async () => { await page.keyboard.press("Enter"); });
  await page.waitForTimeout(150);
  return true;
}

for (const name of ENG.split(",")) {
  const VPS = process.env.VPS ? JSON.parse(process.env.VPS) : [{ w: 390, h: 844, m: true, d: 3 }, { w: 1536, h: 864, m: false, d: 1.25 }];
  for (const vp of VPS) {
    const b = await engines[name].launch(name === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {});
    const ctxOpts = { viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.d ?? 2, isMobile: name === "chromium" ? vp.m : false, hasTouch: vp.m, colorScheme: "dark",
      ...(name === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}) };
    const STG = process.env.STG ? await import("./_stg/stg-session.mjs") : null;
    const ctx = STG ? await STG.signedInContext(b, ctxOpts) : await b.newContext(ctxOpts);
    const page = await ctx.newPage();
    const fails = [];
    const note = (k, msg) => fails.push(`${k}: ${msg}`);
    if (STG) {
      await page.goto(STG.SITE + (process.env.STG_PATH || "/feed"), { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForTimeout(6000);
      if (process.env.STG_POST) {
        // the post composer's caption box (STG_POST=1) — never posted
        await page.getByText("What's on your mind?").first().click();
        await page.locator(`${BOX}[aria-label="Caption"]`).first().waitFor({ timeout: 60000 });
        await page.evaluate(() => document.querySelectorAll(".text-composer__input").forEach((x) => { if (x.getAttribute("aria-label") !== "Caption") x.setAttribute("data-not-target", "1"); }));
      } else {
        const opener = page.locator('button[aria-label*="omment" i]').first();
        if (await opener.count()) await opener.click();
      }
      await page.waitForSelector(BOX, { timeout: 60000 });
    } else { await page.goto(HARNESS, { waitUntil: "load", timeout: 180000 }); await page.waitForSelector(BOX, { timeout: 180000 }); }
    const EDIT = STG && process.env.STG_EDIT;
    if (EDIT) {
      const dlg = page.locator("[role=dialog]").last();
      await dlg.getByText("DESERVES TO BE FEATURED", { exact: false }).first().hover();
      await dlg.locator('button[aria-label="Comment options"]').first().click();
      await page.getByRole("menuitem", { name: /edit/i }).first().click();
      await page.waitForTimeout(800);
      await page.evaluate(() => [...document.querySelectorAll(".text-composer__input")].find((x) => x.textContent.includes("DESERVES")).setAttribute("data-stress", "1"));
      const bb = await page.locator("[data-stress]").boundingBox();
      await page.mouse.click(bb.x + 40, bb.y + 12); await page.waitForTimeout(200);
      await page.keyboard.press("Control+End");
    } else {
      const inDialog = page.locator(`[role=dialog] ${BOX}:not([data-not-target])`);
      const box = process.env.STG_POST ? page.locator(`${BOX}[aria-label="Caption"]`).first()
        : (await inDialog.count()) ? inDialog.last() : page.locator(BOX).last();
      const bb = await box.boundingBox(); await page.mouse.click(bb.x + 40, bb.y + bb.height / 2); await page.waitForTimeout(300);
      await page.evaluate(() => document.activeElement.setAttribute("data-stress", "1"));
    }
    await page.keyboard.type((EDIT ? " " : "") + "YOUR PHOTOGRAPH DESERVES TO BE FEATURED! Dear Photographers, we are delighted that you have been honoured by ", { delay: 2 });
    await pickTag(page, "@fol", "followers", OUT);
    await page.keyboard.type("and ", { delay: 2 });
    await pickTag(page, "@al", "all", OUT);
    await page.keyboard.type("and our judge ", { delay: 2 });
    await pickTag(page, "@a", null, OUT);
    await page.keyboard.type("who chose the winning frames. ", { delay: 2 });
    await page.keyboard.insertText(PASTE);
    await page.waitForTimeout(200);
    const L0 = await page.evaluate(snapshot);
    console.log(`\n== ${name} ${vp.w}px x${vp.d ?? 2}${EDIT ? " (editing)" : ""}: ${L0.model.length} chars, ${L0.tagCount} tags in the text`); let tagOps = 0;
    if (L0.screen !== L0.model) note("start", `screen ≠ saved text`);
    const pastedOk = L0.model.replace(/ /g, " ").includes(PASTE.replace(/ /g, " ").slice(-40));
    const typedOk = L0.model.includes("who chose the winning frames.");
    if (!pastedOk || !typedOk) note("start", `the text did not all arrive (typed ${typedOk}, pasted ${pastedOk}): …${JSON.stringify(L0.model.slice(-90))}`);
    const OPS = ["dblclick", "clickback", "shiftsel", "paste", "spellfix", "delkey", "tagback", "clickback", "selectall", "typemid", "spellfix", "dblclick"];
    for (let r = 0; r < +ROUNDS; r++) {
      const L = await page.evaluate(snapshot);
      if (L.gone) { note(r, `the box is GONE (${L.url})`); await page.screenshot({ path: `${OUT}/gone-${r}.png` }); break; }
      if (L.remounted) note(r, `the box was REPLACED by a new one (focus now ${L.focused})`);
      if (L.screen !== L.model) { note(r, `screen ≠ saved text`); break; }
      const bx = await page.locator("[data-stress]").boundingBox();
      await page.mouse.move(bx.x + bx.width / 2, bx.y + Math.min(bx.height / 2, 40));
      await page.mouse.wheel(0, (rnd() - 0.5) * 200);
      await page.waitForTimeout(120);
      const L2 = await page.evaluate(snapshot);
      const ws = words(L2);
      const op = OPS[r % OPS.length];
      const w = ws.length ? ws[Math.floor(rnd() * ws.length)] : null;
      const after = async () => { await page.waitForTimeout(80); return page.evaluate(snapshot); };
      const diff = (A, expect) => { let p = 0; while (p < A.length && A[p] === expect[p]) p++; return `…${JSON.stringify(A.slice(Math.max(0, p - 12), p + 20))} (expected …${JSON.stringify(expect.slice(Math.max(0, p - 12), p + 20))})`; };
      if (!w && op !== "tagback" && op !== "selectall") continue;
      if (op === "dblclick") {
        await page.mouse.dblclick((w.first.x + w.last.x + w.last.w) / 2, w.first.y + w.first.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        if (S.selText.trim() !== w.text) note(r, `double-clicked "${w.text}" → selected "${S.selText}"`);
        await page.keyboard.press("Backspace");
        const A = await after();
        const exp = S.model.slice(0, S.s) + S.model.slice(S.e);
        const smart = [S.model.slice(0, S.s - 1) + S.model.slice(S.e), S.model.slice(0, S.s) + S.model.slice(S.e + 1)];
        if (A.model !== exp && !smart.includes(A.model)) note(r, `Backspace after selecting "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "clickback") {
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        if (S.s !== w.end) note(r, `clicked after "${w.text}" → caret at ${S.s}, expected ${w.end}`);
        for (let k = 0; k < 3; k++) await page.keyboard.press("Backspace");
        const A = await after();
        const exp = S.model.slice(0, S.s - 3) + S.model.slice(S.s);
        if (A.model !== exp) note(r, `Backspace×3 after "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "shiftsel") {
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(60);
        for (let k = 0; k < w.text.length; k++) await page.keyboard.press("Shift+ArrowLeft");
        const S = await page.evaluate(snapshot);
        if (S.selText !== w.text) note(r, `Shift-selected "${w.text}" → "${S.selText}"`);
        await page.keyboard.type("NEW", { delay: 10 });
        const A = await after();
        const exp = S.model.slice(0, S.s) + "NEW" + S.model.slice(S.e);
        if (A.model !== exp) note(r, `typing over "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "delkey") {
        await page.mouse.click(w.first.x + 0.5, w.first.y + w.first.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        if (S.s !== w.start) note(r, `clicked before "${w.text}" → caret at ${S.s}, expected ${w.start}`);
        await page.keyboard.press("Delete"); await page.keyboard.press("Delete");
        const A = await after();
        const exp = S.model.slice(0, S.s) + S.model.slice(S.s + 2);
        if (A.model !== exp) note(r, `Delete×2 before "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "paste") {
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        const chunk = " (pasted: “Light & Shadow” — 2nd place)";
        if (name === "chromium") { await page.evaluate((t) => navigator.clipboard.writeText(t), chunk); await page.keyboard.press("Control+V"); }
        else await page.keyboard.insertText(chunk);
        const A = await after();
        const exp = S.model.slice(0, S.s) + chunk + S.model.slice(S.e);
        if (A.model !== exp) note(r, `paste after "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "spellfix") {
        // spell-check / autocorrect / phone keyboard: the BROWSER selects a word and replaces it in one step
        await page.mouse.click(ws[0].last.x + ws[0].last.w - 1, ws[0].last.y + ws[0].last.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        await page.evaluate(([fx, fy, lx, ly]) => {
          const a = document.caretRangeFromPoint ? document.caretRangeFromPoint(fx, fy) : null;
          const z = document.caretRangeFromPoint ? document.caretRangeFromPoint(lx, ly) : null;
          if (!a || !z) return;
          const r = document.createRange(); r.setStart(a.startContainer, a.startOffset); r.setEnd(z.startContainer, z.startOffset);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.execCommand("insertText", false, "FIXED");
        }, [w.first.x + 0.5, w.first.y + w.first.h / 2, w.last.x + w.last.w - 0.5, w.last.y + w.last.h / 2]);
        const A = await after();
        const exp = S.model.slice(0, w.start) + "FIXED" + S.model.slice(w.end);
        if (A.model !== exp) note(r, `browser replaced "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "tagback") {
        // bring a random tag into the middle of the box
        await page.evaluate((f) => {
          const box = document.querySelector("[data-stress]");
          const all = [...box.querySelectorAll(".composer-tag")];
          const t = all[Math.floor(f * all.length)];
          if (t) box.scrollTop += t.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2;
        }, rnd());
        await page.waitForTimeout(80);
        const ts = tags(await page.evaluate(snapshot));
        if (!ts.length) { if (L2.tagCount) note(r, `${L2.tagCount} tags in the text but none on screen at the top`); continue; }
        const t = ts[Math.floor(rnd() * ts.length)]; const last = t.chars[t.chars.length - 1];
        const name_ = t.chars.map((c) => c.c).join("");
        await page.mouse.click(last.x + last.w - 0.5, last.y + last.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        const end = t.start + t.chars.length;
        if (S.s !== end && S.s !== t.start) note(r, `clicked at the end of tag "${name_}" → caret ${S.s} (tag ${t.start}–${end})`);
        if (S.s !== end) { await page.keyboard.press("End"); continue; }
        await page.keyboard.press("Backspace");
        const A = await after();
        const exp = S.model.slice(0, t.start) + S.model.slice(end);
        tagOps++;
        if (A.model !== exp) note(r, `Backspace after tag "${name_}" → ${diff(A.model, exp)}`);
        if (A.tagCount !== S.tagCount - 1) note(r, `tag count ${S.tagCount} → ${A.tagCount} after deleting one tag`);
      } else if (op === "typemid") {
        await page.mouse.click(w.last.x + w.last.w - 1, w.last.y + w.last.h / 2); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        await page.keyboard.type(" and more", { delay: 10 });
        const A = await after();
        const exp = S.model.slice(0, S.s) + " and more" + S.model.slice(S.s);
        if (A.model !== exp) note(r, `typing after "${w.text}" → ${diff(A.model, exp)}`);
      } else if (op === "selectall") {
        await page.evaluate(() => { const t = document.querySelector("[data-stress]"); t.scrollTop = 0; });
        await page.waitForTimeout(60);
        const S0 = await page.evaluate(snapshot);
        const vis = S0.chars.filter((c) => c.vis && c.c.trim());
        const a = vis[0], z = vis[vis.length - 1];
        await page.mouse.move(a.x + 0.5, a.y + a.h / 2); await page.mouse.down();
        await page.mouse.move(z.x + z.w - 0.5, z.y + z.h / 2, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(60);
        const S = await page.evaluate(snapshot);
        if (S.s !== a.i || S.e !== z.i + 1) note(r, `drag from "${a.c}"(${a.i}) to "${z.c}"(${z.i + 1}) selected ${S.s}..${S.e}`);
        await page.keyboard.press("ArrowRight");
      }
    }
    await page.screenshot({ path: `${OUT}/stress-${name}-${vp.w}${EDIT ? "-edit" : ""}.png` });
    console.log(fails.length ? fails.map((f) => "  ✗ " + f).join("\n") : "  ✓ every action hit the words on screen; screen = saved text throughout");
    console.log(`  ${fails.length} wrong of ${ROUNDS} (tags deleted with Backspace: ${tagOps})`);
    failsAll += fails.length;
    await b.close();
  }
}
if (pickProblems.length) console.log("SUGGESTION LIST PROBLEMS:\n  " + pickProblems.join("\n  "));
console.log(failsAll ? `RESULT: ${failsAll} WRONG` : "RESULT: all actions correct");
process.exit(failsAll ? 1 : 0);
