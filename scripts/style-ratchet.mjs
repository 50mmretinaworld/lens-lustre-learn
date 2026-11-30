#!/usr/bin/env node
/**
 * ONE MODERN STYLE, SITE-WIDE RATCHET (Owner 30 Nov 2026: "one button style, central policy";
 * "20% done, 80% still OLD").
 *
 * Scans EVERY .tsx under src/ (tests excluded) for the four old-style marks:
 *   caps     – spaced capital labels: `uppercase`, `tracking-[…]`, `tracking-wide|wider|widest`
 *   sharp    – square corners: `rounded-sm`, `rounded-none`
 *   handBtn  – a hand-drawn button: a <button>, <Link>, <NavLink> or <a> whose own class list draws a bordered,
 *              padded box instead of using the shared <Button> / buttonVariants / chipCls (Links styled as
 *              buttons slipped through the old 11-file check, so links are scanned too)
 *   tiny     – unreadable text: `text-[5px]` … `text-[9px]`
 *
 * The per-file counts are frozen in scripts/style-ratchet.baseline.json and may only go DOWN:
 * src/__tests__/oneStyleSiteWide.test.ts fails when a file has MORE than its entry (a new old-style spot) and
 * when it has FEWER (lower the entry in the same PR, so the gain is locked in). A file not listed must be clean.
 *
 *   node scripts/style-ratchet.mjs            report the current totals and every file that differs from the baseline
 *   node scripts/style-ratchet.mjs --write    lower the baseline to the current counts (refuses to raise one)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KINDS = /** @type {const} */ (["caps", "sharp", "handBtn", "tiny"]);
export const BASELINE_FILE = "scripts/style-ratchet.baseline.json";

/** Remove comments (block and whole-line) so a rule quoted in a comment is not counted. */
export function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** The class text a tag gives itself: a plain string, a template, or the string arguments of cn(…). */
function ownClasses(tag) {
  const plain = /className="([^"]*)"/.exec(tag);
  if (plain) return plain[1];
  const tpl = /className=\{`([^`]*)`\}/.exec(tag);
  if (tpl) return tpl[1];
  const cnCall = /className=\{cn\(([\s\S]*?)\)\}/.exec(tag);
  if (cnCall) return [...cnCall[1].matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]).join(" ");
  return "";
}

/** Count the four marks in one file's source. */
export function scanSource(src) {
  // Line endings first: a Windows checkout has \r\n, CI has \n, and the 800-character tag cap below must count the
  // same text on both (it did not: one long tag was found on Linux and missed on Windows).
  const s = stripComments(src.replace(/\r\n/g, "\n"));
  const caps = (s.match(/\buppercase\b|\btracking-(?:\[[^\]\s]*\]|wide\b|wider\b|widest\b)/g) || []).length;
  const sharp = (s.match(/\brounded-(?:sm|none)\b/g) || []).length;
  const tiny = (s.match(/\btext-\[[5-9]px\]/g) || []).length;
  // The opening tag can hold `() =>` in onClick, so take everything up to the tag's own children: from `<tag` to
  // the first `>` that ends a line (or the closing tag), capped at 800 characters.
  const tags = s.match(/<(button|Link|NavLink|a)\b[\s\S]{0,800}?(?:>\s*\n|<\/(?:button|Link|NavLink|a)>)/g) || [];
  const handBtn = tags.filter((tag) => {
    if (/chipCls\(|buttonVariants\(/.test(tag)) return false;
    const cls = ownClasses(tag);
    // A full box: the bare `border` (or `border-2`) utility, not a one-side line such as `border-b` on a tab.
    return /(?:^|\s)border(?:-2)?(?=\s|$)/.test(cls) && /(?:^|\s)px-\d/.test(cls);
  }).length;
  return { caps, sharp, handBtn, tiny };
}

/** Every .tsx under src/ that the rule covers, as repo-relative forward-slash paths. */
export function listFiles(root) {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) {
        if (name !== "__tests__" && name !== "test") walk(p);
      } else if (name.endsWith(".tsx") && !/\.(test|spec)\.tsx$/.test(name)) {
        out.push(path.relative(root, p).replace(/\\/g, "/"));
      }
    }
  })(path.join(root, "src"));
  return out.sort();
}

/** { file: counts } for every covered file with at least one mark. */
export function scanTree(root) {
  const res = {};
  for (const f of listFiles(root)) {
    const c = scanSource(fs.readFileSync(path.join(root, f), "utf8"));
    if (KINDS.some((k) => c[k] > 0)) res[f] = c;
  }
  return res;
}

export function readBaseline(root) {
  return JSON.parse(fs.readFileSync(path.join(root, BASELINE_FILE), "utf8")).files;
}

/** Differences between the tree and the baseline: `up` = new old-style spots, `down` = entry must be lowered. */
export function compare(current, baseline) {
  const up = [], down = [];
  for (const f of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
    for (const k of KINDS) {
      const now = current[f]?.[k] ?? 0, allowed = baseline[f]?.[k] ?? 0;
      if (now > allowed) up.push({ file: f, kind: k, now, allowed });
      else if (now < allowed) down.push({ file: f, kind: k, now, allowed });
    }
  }
  return { up, down };
}

export function totals(map) {
  const t = { files: 0, caps: 0, sharp: 0, handBtn: 0, tiny: 0 };
  for (const c of Object.values(map)) { t.files++; for (const k of KINDS) t[k] += c[k] ?? 0; }
  return t;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = process.cwd();
  const current = scanTree(root);
  const write = process.argv.includes("--write");
  let baseline = {};
  try { baseline = readBaseline(root); } catch { if (!write) throw new Error(`${BASELINE_FILE} missing — run with --write`); }
  const { up, down } = compare(current, baseline);
  const t = totals(current);
  console.log(`style ratchet: ${t.files} files with old style — caps ${t.caps} · sharp ${t.sharp} · hand-drawn buttons ${t.handBtn} · tiny text ${t.tiny}`);
  for (const d of up) console.log(`  UP   ${d.file} ${d.kind} ${d.allowed} → ${d.now}`);
  for (const d of down) console.log(`  down ${d.file} ${d.kind} ${d.allowed} → ${d.now}`);
  if (write) {
    const firstWrite = Object.keys(baseline).length === 0;
    if (up.length && !firstWrite && !process.argv.includes("--allow-raise")) {
      console.error("Refusing to write: the counts above went UP. Fix those files (the ratchet only turns one way).");
      process.exit(1);
    }
    const files = Object.fromEntries(Object.keys(current).sort().map((f) => [f, current[f]]));
    const body = {
      $comment:
        "One modern style ratchet (Owner 30 Nov 2026). Per-file counts of old-style marks; a count may only go DOWN. Lower entries with `node scripts/style-ratchet.mjs --write`. Rule and kinds: scripts/style-ratchet.mjs. Test: src/__tests__/oneStyleSiteWide.test.ts.",
      files,
    };
    fs.writeFileSync(path.join(root, BASELINE_FILE), JSON.stringify(body, null, 2) + "\n");
    console.log(`wrote ${BASELINE_FILE} (${Object.keys(files).length} files)`);
  } else if (up.length || down.length) {
    process.exit(1);
  }
}
