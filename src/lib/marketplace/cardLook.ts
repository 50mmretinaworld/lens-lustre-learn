/**
 * Photo Marketplace — the browser part of Card Design: measure Auto from a picture once, and make a small copy of a
 * chosen file for the view editor (a 100 MB original is never drawn on the screen as it is).
 * Everything else is pure maths in ./cardView.
 */
import { autoOf, detailOf, LOOK_N, type CardAuto, type Dims } from "./cardView";

type Drawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

/** Auto of every shape and the photo's colour, from a picture that is already loaded. null = it cannot be read here. */
export function measure(src: Drawable, dims: Dims): CardAuto | null {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = LOOK_N;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g || !dims.w || !dims.h) return null;
    g.drawImage(src, 0, 0, LOOK_N, LOOK_N);
    const { map, tone } = detailOf(g.getImageData(0, 0, LOOK_N, LOOK_N).data);
    return autoOf(map, dims.w / dims.h, tone);
  } catch {
    return null;   // a picture from another site without permission, or no canvas
  }
}

export function loadImage(url: string, cors = false): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const i = new Image();
    if (cors) i.crossOrigin = "anonymous";
    i.decoding = "async";
    i.onload = () => ok(i);
    i.onerror = () => no(new Error("This picture could not be opened."));
    i.src = url;
  });
}

/** Auto of a preview on the CDN (it allows the site to read its pixels). */
export async function measureUrl(url: string): Promise<{ auto: CardAuto; dims: Dims } | null> {
  try {
    const i = await loadImage(url, true);
    const dims = { w: i.naturalWidth, h: i.naturalHeight };
    const auto = measure(i, dims);
    return auto ? { auto, dims } : null;
  } catch { return null; }
}

/** A chosen photo for the editor: a copy at most `max` pixels long, its real size, and Auto. null = the browser cannot draw it (TIFF). */
export async function smallCopy(file: Blob, max = 1600): Promise<{ blob: Blob; dims: Dims; auto: CardAuto | null } | null> {
  const url = URL.createObjectURL(file);
  try {
    const i = await loadImage(url);
    const dims = { w: i.naturalWidth, h: i.naturalHeight };
    if (!dims.w || !dims.h) return null;
    const f = Math.min(1, max / Math.max(dims.w, dims.h));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(dims.w * f));
    c.height = Math.max(1, Math.round(dims.h * f));
    const g = c.getContext("2d");
    if (!g) return null;
    g.imageSmoothingQuality = "high";
    g.drawImage(i, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.86));
    return blob ? { blob, dims, auto: measure(c, dims) } : null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
