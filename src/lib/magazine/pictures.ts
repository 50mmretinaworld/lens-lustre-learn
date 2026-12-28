/**
 * Making page pictures in the Admin's desktop browser (plan v3.3 §5.2, §10.2). Browser only.
 *
 * A source page (a drawn PDF page or a picked image) becomes 3 WebP files. Each file is opened again
 * (decoded) after it is made; one that cannot be opened, or opens at the wrong size, is made once more and
 * then refused — a broken picture never reaches the upload.
 */
import type { PageSize } from "./keys";
import { planSizes, WEBP_QUALITY, type Dim } from "./sizes";
import { md5OfBlob } from "./md5";

export interface MadeFile { blob: Blob; bytes: number; md5: string; w: number; h: number }
export type MadeSet = Record<PageSize, MadeFile>;

export function newCanvas(d: Dim): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = d.w;
  c.height = d.h;
  return c;
}

/** Give a canvas's memory back at once (large canvases add up over 100 pages). */
export function freeCanvas(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

function toWebp(c: HTMLCanvasElement, quality = WEBP_QUALITY): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => {
      if (!b) reject(new Error("The browser could not make the picture."));
      else if (b.type !== "image/webp") reject(new Error("This browser cannot make WebP pictures. Use Chrome, Edge or Firefox on a computer."));
      else resolve(b);
    }, "image/webp", quality),
  );
}

/** Open the made file again; true when it decodes at exactly the expected size. */
async function opensAt(blob: Blob, d: Dim): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(blob);
    const ok = bmp.width === d.w && bmp.height === d.h;
    bmp.close();
    return ok;
  } catch {
    return false;
  }
}

/** Draw `src` scaled into a new canvas of size `d` (white under transparent parts: pages are paper). */
function scaled(src: CanvasImageSource, d: Dim): HTMLCanvasElement {
  const c = newCanvas(d);
  const g = c.getContext("2d");
  if (!g) throw new Error("The browser could not draw the page.");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, d.w, d.h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, d.w, d.h);
  return c;
}

async function makeOne(src: CanvasImageSource, d: Dim): Promise<MadeFile> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const c = scaled(src, d);
    try {
      const blob = await toWebp(c);
      if (await opensAt(blob, d)) return { blob, bytes: blob.size, md5: await md5OfBlob(blob), w: d.w, h: d.h };
    } finally {
      freeCanvas(c);
    }
  }
  throw new Error(`A ${d.w} × ${d.h} picture could not be made correctly twice.`);
}

/** The 3 WebP sizes of one page. `src` is the drawn page at (about) the large size. */
export async function makePageSet(src: CanvasImageSource, srcSize: Dim): Promise<MadeSet> {
  const sizes = planSizes(srcSize);
  const l = await makeOne(src, sizes.l);
  const m = await makeOne(src, sizes.m);
  const s = await makeOne(src, sizes.s);
  return { l, m, s };
}

/** A picked picture file as something drawable, with its size. Caller closes it. */
export async function openImageFile(file: Blob): Promise<{ bmp: ImageBitmap; size: Dim }> {
  try {
    const bmp = await createImageBitmap(file);
    return { bmp, size: { w: bmp.width, h: bmp.height } };
  } catch {
    throw new Error("This picture could not be opened. Use JPG, PNG or WebP.");
  }
}

/** Any picked picture → one WebP (cover). Long edge at most `longEdge`. */
export async function imageToWebp(file: Blob, longEdge = 2048): Promise<MadeFile> {
  const { bmp, size } = await openImageFile(file);
  try {
    const k = Math.min(1, longEdge / Math.max(size.w, size.h));
    return await makeOne(bmp, { w: Math.round(size.w * k), h: Math.round(size.h * k) });
  } finally {
    bmp.close();
  }
}
