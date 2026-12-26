/**
 * Photo Marketplace · the file plan of one original, made and PROVEN here before the photo can go on sale.
 *
 * shared/marketFilePlan.mjs says what a download changes (location out, licence number in). This file applies that plan
 * to the real original in both positions of the Admin GPS switch and refuses the photo unless
 *   - the picture's pixels are exactly the same,
 *   - the licence number is in the file,
 *   - a second look finds no location any more (switch ON).
 * Refusal = PreviewError "metadata_unreadable": the seller is asked to export the photo again.
 */
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import sharp from "sharp";
import { MAX_PIXELS, PreviewError } from "./preview.mjs";
import { PlanError, applyPlan, planFile } from "../../shared/marketFilePlan.mjs";

const SAMPLE = "50MM-2026-000000-TEST";
const MAX_TEXT = 8 * 1024 * 1024; // a compressed text block opening to more than this is refused
const inflate = (b) => inflateSync(b, { maxOutputLength: MAX_TEXT });

async function pixels(b) {
  const h = createHash("sha256");
  for await (const part of sharp(b, { limitInputPixels: MAX_PIXELS, failOn: "error" }).raw()) h.update(part);
  return h.digest("hex");
}

export async function planAndCheck(original, mime) {
  try {
    const plan = planFile(original, mime, inflate);
    const want = await pixels(original);
    for (const gps of [true, false]) {
      const out = Buffer.from(applyPlan(original, plan, { gps, licence: SAMPLE }));
      if (out.indexOf(SAMPLE, 0, "latin1") < 0) throw new PlanError("metadata_unreadable", "the licence number is not in the file");
      if (gps && planFile(out, mime, inflate).gps) throw new PlanError("metadata_unreadable", "a location is still in the file");
      if ((await pixels(out)) !== want) throw new PlanError("metadata_unreadable", "the picture changed");
    }
    return plan;
  } catch (e) {
    if (e instanceof PlanError) throw new PreviewError(e.code, e.message);
    throw e;
  }
}
