#!/usr/bin/env node
/**
 * Self-test for preview.mjs (no network): builds test photos with sharp and checks the results.
 * USAGE  node tools/market-preview/selftest.mjs [--out <folder>]   (--out also writes the preview for a look)
 */
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { makePreview, phashOf, PreviewError, previewSize } from "./preview.mjs";
import { fetchable, hashOne } from "./scan.mjs";
import { planAndCheck } from "./plan.mjs";
import { coloursOf } from "./colours.mjs";
import { applyPlan } from "../../shared/marketFilePlan.mjs";

const outDir = (() => { const i = process.argv.indexOf("--out"); return i > 0 ? process.argv[i + 1] : null; })();
const fail = (m) => { console.error(`SELFTEST FAIL: ${m}`); process.exit(1); };
const ID = "0f1e2d3c-4b5a-4987-a654-3210fedcba98";

async function photo(w, h, format = "jpeg", orientation) {
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#1d4e89"/><stop offset="1" stop-color="#f6ae2d"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.3}" cy="${h * 0.4}" r="${Math.min(w, h) / 5}" fill="#e63946"/></svg>`);
  let img = sharp(svg).withMetadata(orientation ? { orientation } : {});
  img = format === "png" ? img.png() : format === "tiff" ? img.tiff() : img.jpeg({ quality: 90 });
  return img.toBuffer();
}

const big = await photo(4000, 3000);
const r = await makePreview(big, ID, { expectedMime: "image/jpeg" });
if (r.width !== 4000 || r.height !== 3000) fail(`size ${r.width}x${r.height}`);
if (r.previewWidth !== 1200 || r.previewHeight !== 900) fail(`preview ${r.previewWidth}x${r.previewHeight}`);
if (!/^[0-9a-f]{64}$/.test(r.sha256) || !/^[0-9a-f]{16}$/.test(r.phash)) fail("hash shape");
const pm = await sharp(r.preview).metadata();
if (pm.format !== "webp" || pm.width !== 1200 || pm.height !== 900) fail(`preview file ${pm.format} ${pm.width}x${pm.height}`);
if (pm.exif || pm.icc || pm.xmp) fail("preview keeps metadata");
if (r.preview.length > 1_500_000) fail(`preview ${r.preview.length} bytes`);

// same picture re-encoded → near-identical pHash (≤ 6 bits apart); exact sha differs
const again = await makePreview(await sharp(big).jpeg({ quality: 60 }).toBuffer(), ID);
const bits = [...Array(16).keys()].reduce((n, i) => n + ((parseInt(r.phash[i], 16) ^ parseInt(again.phash[i], 16)).toString(2).match(/1/g)?.length ?? 0), 0);
if (bits > 6) fail(`pHash moved ${bits} bits on a re-encode`);
if (again.sha256 === r.sha256) fail("sha256 equal for different bytes");

// EXIF orientation 6 (portrait shot stored sideways) → seen as 3000x4000
const rot = await makePreview(await photo(4000, 3000, "jpeg", 6), ID);
if (rot.width !== 3000 || rot.height !== 4000 || rot.previewWidth !== 900 || rot.previewHeight !== 1200) {
  fail(`orientation: ${rot.width}x${rot.height} → ${rot.previewWidth}x${rot.previewHeight}`);
}
// PNG and TIFF read; small photo kept at its size
const png = await makePreview(await photo(1000, 800, "png"), ID, { expectedMime: "image/png" });
if (png.previewWidth !== 1000 || png.previewHeight !== 800) fail("small png preview size");
await makePreview(await photo(2400, 1600, "tiff"), ID, { expectedMime: "image/tiff" });

// refusals
const code = async (p) => { try { await p; return "accepted"; } catch (e) { return e instanceof PreviewError ? e.code : `other:${e}`; } };
if ((await code(makePreview(Buffer.from("not an image at all"), ID))) !== "not_an_image") fail("text accepted");
if ((await code(makePreview(await sharp({ create: { width: 64, height: 64, channels: 3, background: "#000" } }).gif().toBuffer(), ID))) !== "unsupported") fail("gif accepted");
if ((await code(makePreview(big, ID, { expectedMime: "image/png" }))) !== "not_an_image") fail("jpeg accepted as png");
if (JSON.stringify(previewSize(1201, 1)) !== JSON.stringify({ width: 1200, height: 1 })) fail("previewSize floor");

// THEFT SCAN (step 8): someone re-posts the WATERMARKED preview, or a small feed copy of the original — both must
// stay within mp_theft_max_distance() = 10 bits of the photo's hash; another picture must not.
const dist = (a, b) => [...Array(16).keys()].reduce((n, i) => n + ((parseInt(a[i], 16) ^ parseInt(b[i], 16)).toString(2).match(/1/g)?.length ?? 0), 0);
const stolen = dist(r.phash, await phashOf(r.preview));
if (stolen > 10) fail(`the watermarked preview is ${stolen} bits from its photo (scan would miss it)`);
const feedCopy = dist(r.phash, await phashOf(await sharp(big).resize(600).webp({ quality: 70 }).toBuffer()));
if (feedCopy > 10) fail(`a 600 px WebP copy is ${feedCopy} bits from its photo`);
const otherSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="100%" height="100%" fill="#f4f1de"/><rect x="900" y="100" width="600" height="1000" fill="#264653"/><circle cx="400" cy="900" r="250" fill="#2a9d8f"/></svg>`);
const other = dist(r.phash, await phashOf(await sharp(otherSvg).jpeg().toBuffer()));
if (other <= 10) fail(`a different picture is only ${other} bits away`);
if (fetchable("http://x.example.com/a.jpg") || fetchable("https://10.0.0.1/a.jpg") || fetchable("https://localhost/a")
    || !fetchable("https://cdn.50mmretina.com/a.webp")) fail("scan address rule");
// a redirect to an internal address is refused at the hop, never fetched
{
  const seen = [];
  const fake = async (u) => { seen.push(u); return new Response(null, { status: 302, headers: { location: "https://10.0.0.5/secret" } }); };
  const out = await hashOne({ url: "https://cdn.50mmretina.com/a.webp" }, fake);
  if (!out || out.fail !== "bad_address" || seen.length !== 1) fail("scan redirect rule");
}

// FILE PLAN (SQL 8110): planAndCheck itself proves pixels / licence / no location; here: a real location really goes.
{
  const gps = { IFD0: { Make: "Canon" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 1234/100", GPSLongitudeRef: "E", GPSLongitude: "88/1 21/1 5678/100" } };
  for (const [format, mime] of [["jpeg", "image/jpeg"], ["png", "image/png"]]) {
    const src = await sharp(big).withExif(gps)[format]().toBuffer();
    const plan = await planAndCheck(src, mime);
    if (!plan.gps) fail(`${format}: the location was not found`);
    const sold = applyPlan(src, plan, { gps: true, licence: "50MM-2026-000001-ABCD" });
    if ((await sharp(sold).metadata()).exif?.includes(Buffer.from([0, 0, 4, 0xd2, 0, 0, 0, 100]))) fail(`${format}: the location is still there`);
  }
  if ((await planAndCheck(await photo(2400, 1600, "tiff"), "image/tiff")).gps) fail("tiff: a location that is not there");
}
// a hash that comes with the item (a member's browser) is never taken
if ((await hashOne({ url: "http://x/a.jpg", phash: "0123456789abcdef" }))?.phash) fail("scan took a ready-made hash");

// MAIN COLOURS (SQL 8120): found on the real watermarked preview; the watermark itself adds no colour
{
  const sea = await makePreview(await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 25, g: 95, b: 225 } } }).jpeg().toBuffer(), ID);
  if ((await coloursOf(sea.preview)).join() !== "blue") fail("colours: a blue photo");
  const grey = await makePreview(await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 120, g: 120, b: 120 } } }).jpeg().toBuffer(), ID);
  if ((await coloursOf(grey.preview)).join() !== "bw") fail("colours: a grey photo");
}

if (outDir) writeFileSync(`${outDir}/market-preview-sample.webp`, r.preview);
console.log(`SELFTEST PASS: 4000x3000 → 1200x900 (${r.preview.length} bytes), re-encode pHash Δ${bits} bits, orientation, PNG, TIFF, refusals; file plan JPEG / PNG / TIFF; scan: preview Δ${stolen}, feed copy Δ${feedCopy}, other photo Δ${other}`);
