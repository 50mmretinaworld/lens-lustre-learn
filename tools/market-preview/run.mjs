#!/usr/bin/env node
/**
 * Photo Marketplace · the preview job (market-preview.yml, started by the database — SQL 8100 — or by hand).
 *
 * As the converter account (MEDIA_WORKER_JWT_FILE — see tools/media-derivatives/worker-session.mjs):
 *   repeat up to --max times:
 *     POST /api/market/preview/claim       → one queued photo + a 10-minute If-Match GET of its private original
 *     download, check the size             → else  /preview/fail retry (back to the queue, failed after 3 tries)
 *     preview.mjs: sha256, pHash, watermarked WebP ≤ 1200 px
 *     plan.mjs + POST /api/market/preview/plan: what a download changes (location out, licence number in; SQL 8110)
 *     PUT  /api/market/preview/done?…      → the Function checks the claim, writes market/preview/<id>.webp, and
 *                                             SQL moves the photo to 'review' (or 'failed' too_small)
 *   then POST /api/market/sweep once (abandoned / failed originals deleted).
 *   --scan: then the theft scan (scan.mjs, step 8): member photos hashed and compared with photos on sale.
 * Prints counts and photo ids only — never a URL, never a token.
 *
 * USAGE  MEDIA_WORKER_JWT_FILE=… node tools/market-preview/run.mjs --site https://staging.50mmretina.com [--max 10]
 */
import { readFileSync } from "node:fs";
import { makePreview, PreviewError } from "./preview.mjs";
import { planAndCheck } from "./plan.mjs";
import { scan } from "./scan.mjs";
import { colourAll } from "./colours.mjs";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const site = String(arg("site", "")).replace(/\/+$/, "");
const max = Number(arg("max", "10"));
if (!/^https:\/\/(staging\.|www\.)?50mmretina\.com$/.test(site)) {
  console.error("usage: --site https://staging.50mmretina.com | https://www.50mmretina.com");
  process.exit(2);
}
if (!Number.isInteger(max) || max < 1 || max > 100) { console.error("--max must be 1..100"); process.exit(2); }
const jwtFile = process.env.MEDIA_WORKER_JWT_FILE;
if (!jwtFile) { console.error("MEDIA_WORKER_JWT_FILE is not set"); process.exit(2); }
const jwt = readFileSync(jwtFile, "utf8").trim();

async function call(path, init = {}) {
  const res = await fetch(`${site}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${jwt}`, ...(init.headers ?? {}) },
  });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

/** The same signed call for a file: its bytes, or an error. */
async function getBytes(path) {
  const res = await fetch(`${site}${path}`, { headers: { authorization: `Bearer ${jwt}` } });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const say = (s) => console.log(s);
let made = 0, failed = 0, retried = 0;

for (let n = 0; n < max; n++) {
  const c = await call("/api/market/preview/claim", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (c.status !== 200) { say(`claim answered ${c.status} ${c.body?.error ?? ""}`); if (c.status === 409) continue; break; }
  if (!c.body?.job) { say("queue empty"); break; }
  const { photo_id: id, claim_token: token, mime, bytes } = c.body.job;
  const fail = async (code) => {
    const r = await call("/api/market/preview/fail", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photo_id: id, token, code }),
    });
    say(`${id}: ${code} → ${r.body?.status ?? r.status}`);
    if (code === "retry") retried++; else failed++;
  };

  let original;
  try {
    const dl = await fetch(c.body.source.url, { headers: c.body.source.headers });
    if (!dl.ok) throw new Error(`download ${dl.status}`);
    original = Buffer.from(await dl.arrayBuffer());
    if (original.length !== Number(bytes)) throw new Error(`got ${original.length} bytes, expected ${bytes}`);
  } catch (e) {
    say(`${id}: download problem (${String(e?.message ?? e).slice(0, 80)})`);
    await fail("retry");
    continue;
  }

  let out, plan;
  try {
    out = await makePreview(original, id, { expectedMime: mime });
    plan = await planAndCheck(original, mime);
  } catch (e) {
    await fail(e instanceof PreviewError ? e.code : "retry");
    continue;
  }
  original = null;

  // Without a stored plan SQL refuses the photo below, so a problem here ends in a retry, never in a photo on sale.
  const pl = await call("/api/market/preview/plan", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ photo_id: id, token, plan }),
  });
  if (pl.status !== 200) say(`${id}: plan answered ${pl.status} ${pl.body?.error ?? ""}`);

  const q = new URLSearchParams({
    photo_id: id, token, width: String(out.width), height: String(out.height), sha256: out.sha256, phash: out.phash,
  });
  const put = await call(`/api/market/preview/done?${q}`, {
    method: "PUT", headers: { "content-type": "image/webp" }, body: out.preview,
  });
  if (put.status === 200) {
    made++;
    say(`${id}: ${out.width}x${out.height} → preview ${out.previewWidth}x${out.previewHeight}, ${put.body?.status}`);
  } else {
    say(`${id}: done answered ${put.status} ${put.body?.error ?? ""}`);
    if (put.status !== 404) await fail("retry");
  }
}

const sw = await call("/api/market/sweep", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
say(`sweep: ${sw.status === 200 ? `listed ${sw.body.listed}, deleted ${sw.body.deleted}, marked ${sw.body.marked}` : `answered ${sw.status}`}`);
say(`DONE: previews ${made}, failed ${failed}, back to queue ${retried}`);

const col = await colourAll({ call, get: getBytes });
say(col.available ? `COLOURS: stored ${col.stored}, try later ${col.later}` : "COLOURS: not on this lane yet (20261226_8120 not applied)");

if (process.argv.includes("--scan")) {
  const s = await scan({ call, say });
  say(s.available
    ? `SCAN: hashed ${s.scanned}, flagged ${s.flagged}, could not read ${s.failed}, try later ${s.later}`
    : "SCAN: not on this lane yet (20261224_8070 not applied)");
}
