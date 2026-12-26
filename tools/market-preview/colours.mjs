/**
 * Photo Marketplace · the MAIN COLOURS of a photo (SQL 20261226_8120). Runs inside the preview job (run.mjs), after the
 * previews, so new photos and photos from before this step take the same path:
 *
 *   POST /api/market/preview/colours {}                      → photos with a preview and no colours yet
 *   GET  /api/market/preview/colours?photo_id=…              → that photo's watermarked preview
 *   POST /api/market/preview/colours { photo_id, colours }   → stored once
 *
 * A preview that cannot be read now is left out and tried again on the next run.
 */
import sharp from "sharp";

export const COLOURS = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "black", "white", "bw"];

const HUES = [[14, "red"], [42, "orange"], [68, "yellow"], [165, "green"], [198, "teal"], [255, "blue"], [290, "purple"], [345, "pink"], [361, "red"]];

/** One pixel (0–255) → a colour name, or null for greys. */
export function nameOf(r, g, b) {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn, s = mx ? d / mx : 0;
  if (mx < 0.16) return "black";
  if (s < 0.1 && mx > 0.86) return "white";
  if (s < 0.17) return null;
  const [R, G, B] = [r / 255, g / 255, b / 255];
  let h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 10 && h < 50 && mx < 0.62) return "brown";
  if ((h < 14 || h >= 345) && s < 0.45 && mx > 0.7) return "pink";
  return HUES.find(([to]) => h < to)[1];
}

/** Up to 3 main colours, the largest first. A photo without colour is ["bw"]. */
export async function coloursOf(bytes) {
  const { data, info } = await sharp(bytes, { failOn: "error" }).removeAlpha().toColourspace("srgb")
    .resize(64, 64, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const count = {};
  const total = data.length / info.channels;
  let coloured = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = info.channels >= 3 ? [data[i], data[i + 1], data[i + 2]] : [data[i], data[i], data[i]];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 22) coloured++;
    const n = nameOf(r, g, b);
    if (n) count[n] = (count[n] ?? 0) + 1;
  }
  if (coloured / total < 0.03) return ["bw"];
  return Object.entries(count)
    .filter(([n, v]) => v / total >= (n === "black" || n === "white" ? 0.35 : 0.12))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([n]) => n);
}

/** Finds the colours of every photo that has none yet. `call` = run.mjs's signed call, `get` = the same for bytes. */
export async function colourAll({ call, get, rounds = 10 }) {
  const out = { stored: 0, later: 0, available: true };
  const post = (body) => call("/api/market/preview/colours", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  for (let n = 0; n < rounds; n++) {
    const c = await post({});
    if (c.status !== 200) { out.available = false; break; }
    const items = Array.isArray(c.body?.items) ? c.body.items : [];
    const before = out.stored;
    for (const { photo_id } of items) {
      try {
        const bytes = await get(`/api/market/preview/colours?photo_id=${encodeURIComponent(photo_id)}`);
        const s = await post({ photo_id, colours: await coloursOf(bytes) });
        if (s.status === 200) out.stored++; else out.later++;
      } catch { out.later++; }
    }
    if (items.length < 50 || out.stored === before) break;   // all seen, or nothing worked: the next run tries again
  }
  return out;
}
