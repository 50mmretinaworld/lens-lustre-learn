/**
 * Photo Marketplace · the image work for one original (pure: bytes in, results out; no network).
 *
 *   sha256   of the original bytes (exact-copy check)
 *   phash    16 hex, the SAME 8×8 DCT recipe as the browser's src/lib/imageHash.ts (32×32 sample, Rec. 709
 *            luminance, median of the 8×8 low block without DC), so marketplace photos and feed uploads compare.
 *   preview  WebP, long side min(1200, original), EXIF orientation applied, ALL metadata dropped (no GPS),
 *            tiled diagonal watermark "50mm Retina World · Preview · #<id8>", quality 70.
 *
 * Refuses (throws PreviewError with a code mp_preview_fail accepts): not_an_image, unsupported, too_many_pixels.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";

export const LONG_SIDE = 1200;
export const MAX_PIXELS = 150_000_000;   // 150 MP — bigger than any camera; refuses decompression bombs
const FORMATS = { jpeg: "image/jpeg", png: "image/png", tiff: "image/tiff" };

export class PreviewError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Width/height as the photo is SEEN (EXIF orientation 5–8 swaps them). */
export function orientedSize(meta) {
  const swap = meta.orientation >= 5 && meta.orientation <= 8;
  return swap ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

/** Preview size: long side min(1200, original), the short side rounded, never 0. */
export function previewSize(width, height) {
  const long = Math.max(width, height);
  if (long <= LONG_SIDE) return { width, height };
  const s = LONG_SIDE / long;
  return width >= height
    ? { width: LONG_SIDE, height: Math.max(1, Math.round(height * s)) }
    : { width: Math.max(1, Math.round(width * s)), height: LONG_SIDE };
}

function dct1d(input) {
  const N = input.length;
  const out = new Float64Array(N);
  const f = Math.PI / N;
  for (let k = 0; k < N; k++) {
    let sum = 0;
    for (let n = 0; n < N; n++) sum += input[n] * Math.cos((n + 0.5) * k * f);
    out[k] = sum;
  }
  return out;
}

/** pHash from 32×32 RGB(A) pixels — the browser recipe, line for line. */
export function phashFromPixels(data, channels) {
  const S = 32;
  const lum = new Float64Array(S * S);
  for (let i = 0; i < S * S; i++) {
    lum[i] = 0.2126 * data[i * channels] + 0.7152 * data[i * channels + 1] + 0.0722 * data[i * channels + 2];
  }
  const rowDct = new Float64Array(S * S);
  for (let y = 0; y < S; y++) rowDct.set(dct1d(lum.subarray(y * S, (y + 1) * S)), y * S);
  const dct = new Float64Array(S * S);
  const col = new Float64Array(S);
  for (let x = 0; x < S; x++) {
    for (let y = 0; y < S; y++) col[y] = rowDct[y * S + x];
    const out = dct1d(col);
    for (let y = 0; y < S; y++) dct[y * S + x] = out[y];
  }
  const block = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (x || y) block.push(dct[y * S + x]);
  const median = [...block].sort((a, b) => a - b)[Math.floor(block.length / 2)];
  let bits = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += dct[y * S + x] > median ? "1" : "0";
  let hex = "";
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The watermark layer: the label repeated on diagonal rows across the whole picture. */
export function watermarkSvg(width, height, label) {
  const size = Math.max(14, Math.round(Math.max(width, height) / 38));
  const stepX = Math.round(size * label.length * 0.62);
  const stepY = Math.round(size * 3.2);
  const diag = Math.ceil(Math.hypot(width, height));
  const rows = [];
  for (let y = -diag; y < diag; y += stepY) {
    const shift = (Math.round(y / stepY) % 2) * Math.round(stepX / 2);
    for (let x = -diag + shift; x < diag; x += stepX) {
      rows.push(`<text x="${x}" y="${y}">${esc(label)}</text>`);
    }
  }
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<g transform="translate(${width / 2} ${height / 2}) rotate(-30)" font-family="DejaVu Sans, Arial, sans-serif" ` +
    `font-size="${size}" font-weight="700" fill="#ffffff" fill-opacity="0.38" stroke="#000000" stroke-opacity="0.28" ` +
    `stroke-width="${Math.max(1, Math.round(size / 18))}">${rows.join("")}</g></svg>`,
  );
}

/** The perceptual hash of ANY image (the theft scan, scan.mjs) — exactly the recipe makePreview uses. */
export async function phashOf(bytes) {
  const small = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate()
    .resize(32, 32, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return phashFromPixels(small.data, small.info.channels);
}

/** All the work for one original. `id` is the photo id (its first 8 characters go into the watermark). */
export async function makePreview(bytes, id, { expectedMime } = {}) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let meta;
  try {
    meta = await sharp(bytes, { limitInputPixels: false }).metadata();
  } catch {
    throw new PreviewError("not_an_image", "the file could not be read as an image");
  }
  const mime = FORMATS[meta.format];
  if (!mime) throw new PreviewError("unsupported", `format ${meta.format} is not JPEG, PNG or TIFF`);
  if (expectedMime && mime !== expectedMime) throw new PreviewError("not_an_image", `the file is ${mime}, not ${expectedMime}`);
  if (!meta.width || !meta.height) throw new PreviewError("not_an_image", "the image has no size");
  if (meta.width * meta.height > MAX_PIXELS) throw new PreviewError("too_many_pixels", `${meta.width}x${meta.height} is over 150 MP`);

  const { width, height } = orientedSize(meta);
  const size = previewSize(width, height);
  const open = () => sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate();
  try {
    const small = await open().resize(32, 32, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const phash = phashFromPixels(small.data, small.info.channels);
    const label = `50mm Retina World · Preview · #${String(id).slice(0, 8)}`;
    const preview = await open()
      .resize(size.width, size.height, { fit: "fill" })
      .composite([{ input: watermarkSvg(size.width, size.height, label), top: 0, left: 0 }])
      .webp({ quality: 70 })
      .toBuffer({ resolveWithObject: true });
    if (preview.info.width !== size.width || preview.info.height !== size.height) {
      throw new PreviewError("unsupported", "the preview came out at the wrong size");
    }
    return { sha256, phash, width, height, preview: preview.data, previewWidth: size.width, previewHeight: size.height };
  } catch (e) {
    if (e instanceof PreviewError) throw e;
    throw new PreviewError("not_an_image", `the image could not be decoded (${String(e?.message ?? e).slice(0, 120)})`);
  }
}
