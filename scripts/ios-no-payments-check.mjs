/**
 * Reads a finished iPhone build (dist/) and FAILS if any payment word, any piece of the Photo Marketplace or the
 * "Ask Anything" AI chat is still inside.
 * Run by .github/workflows/ios-build.yml right after `npm run build` with VITE_APP_TARGET=ios.
 * Why: App Store rejection of iOS 1.8 (9 Dec 2026), guideline 2.5.19 — see scripts/ios-no-payments.mjs.
 *
 * Usage: node scripts/ios-no-payments-check.mjs [distDir=dist]
 */
import fs from "node:fs";
import path from "node:path";
import { NOT_IN_APP_WORDS, PAYMENT_WORDS } from "./ios-no-payments.mjs";

const dist = path.resolve(process.argv[2] ?? "dist");
const lists = [new RegExp(PAYMENT_WORDS.source, "gi"), new RegExp(NOT_IN_APP_WORDS.source, "g")];
const textFile = /\.(js|mjs|css|html|json|txt|webmanifest|xml|svg|map)$|^_headers$|^_redirects$/i;
const hits = [];

const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (textFile.test(e.name)) {
      const text = fs.readFileSync(p, "utf8");
      for (const m of lists.flatMap((re) => [...text.matchAll(re)])) {
        const at = m.index ?? 0;
        hits.push(`${path.relative(dist, p)}: "${m[0]}" … ${text.slice(Math.max(0, at - 60), at + 60).replace(/\s+/g, " ")}`);
      }
    }
  }
};

if (!fs.existsSync(dist)) {
  console.error(`::error::${dist} does not exist — build first`);
  process.exit(1);
}
if (fs.existsSync(path.join(dist, "_headers"))) hits.push("_headers: the website CSP file must not be inside the iPhone app");
walk(dist);

if (hits.length) {
  console.error(`::error::iPhone app file still contains payment, shop or AI chat code (${hits.length} hits) — App Store 2.5.19 / 3.1.1:`);
  for (const h of hits.slice(0, 80)) console.error("  " + h);
  process.exit(1);
}
console.log(`OK — no payment word, no shop and no AI chat in ${dist} (iPhone app file is clean).`);
