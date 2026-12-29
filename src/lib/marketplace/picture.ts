/**
 * Photo Marketplace — search by picture. The picture NEVER leaves the browser: it is measured here (the same 64-bit
 * fingerprint every photo on sale already has, its main colours, its shape) and only those few values are sent.
 *
 * The colour rules are the ones of tools/market-preview/colours.mjs, so a photo and its copy get the same names.
 */
import { computeImageHash } from "@/lib/imageHash";
import type { ShopColour, ShopShape } from "./shop";

export interface PictureClues { phash: string; colours: ShopColour[]; shape: ShopShape }

export const PICTURE_TYPES = "image/jpeg,image/png,image/webp";
/** The picture stays on the device, so a photographer can use the full original (the shop itself takes up to 100 MB). */
export const PICTURE_MAX_MB = 100;

const HUES: [number, ShopColour][] = [[14, "red"], [42, "orange"], [68, "yellow"], [165, "green"], [198, "teal"], [255, "blue"], [290, "purple"], [345, "pink"], [361, "red"]];

/** One pixel (0–255) → a colour name, or null for greys. */
export function colourName(r: number, g: number, b: number): ShopColour | null {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn, s = mx ? d / mx : 0;
  if (mx < 0.16) return "black";
  if (s < 0.1 && mx > 0.86) return "white";
  if (s < 0.17) return null;
  const R = r / 255, G = g / 255, B = b / 255;
  let h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h >= 10 && h < 50 && mx < 0.62) return "brown";
  if ((h < 14 || h >= 345) && s < 0.45 && mx > 0.7) return "pink";
  return (HUES.find(([to]) => h < to) ?? HUES[0])[1];
}

/** Up to 3 main colours, the largest first. A picture without colour is ["bw"]. `data` = RGBA. */
export function coloursOf(data: Uint8ClampedArray): ShopColour[] {
  const count = new Map<ShopColour, number>();
  const total = data.length / 4;
  let coloured = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 22) coloured++;
    const n = colourName(r, g, b);
    if (n) count.set(n, (count.get(n) ?? 0) + 1);
  }
  if (coloured / total < 0.03) return ["bw"];
  return [...count.entries()]
    .filter(([n, v]) => v / total >= (n === "black" || n === "white" ? 0.35 : 0.12))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([n]) => n);
}

/** The shape names of SQL 20261226_8120. */
export function shapeOf(w: number, h: number): ShopShape {
  const r = w / h;
  return r >= 2 ? "panorama" : r > 1.05 ? "landscape" : r < 0.95 ? "portrait" : "square";
}

/** Measures a picture. Throws a plain sentence when it cannot be read. */
export async function readPicture(file: File): Promise<PictureClues> {
  if (!PICTURE_TYPES.split(",").includes(file.type)) throw new Error("Choose a JPG, PNG or WebP picture.");
  if (file.size > PICTURE_MAX_MB * 1024 * 1024) throw new Error(`This picture is larger than ${PICTURE_MAX_MB} MB. Choose a smaller one.`);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error("This picture could not be opened. Try another one."));
      i.src = url;
    });
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const { phash } = await computeImageHash(file);
    if (!ctx || !phash) throw new Error("This picture could not be read. Try another one.");
    ctx.drawImage(img, 0, 0, 64, 64);
    return { phash, colours: coloursOf(ctx.getImageData(0, 0, 64, 64).data), shape: shapeOf(img.naturalWidth, img.naturalHeight) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
