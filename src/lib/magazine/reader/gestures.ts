/**
 * PHONE GESTURES ON THE BOOK (plan v3.3 §4.8, Owner test on his Android phone, 1 Dec 2026).
 *
 *  · Swipe ANYWHERE on the page with one finger turns it (left = next, right = previous), the page following the
 *    finger with the curl — not only from the corners.
 *  · Pinch with two fingers zooms the page like a photo, then one finger drags it around; double-tap zooms in
 *    and out. Pinching never turns the page; while zoomed, one finger pans instead of turning.
 *
 * Pure maths only — the reader's gesture layer feeds pointer positions in and applies the answers.
 */

export const DRAG_SLOP = 10;
export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 30;
/** Below this a pinch "meant to go back to fit": snap to 1. */
export const SNAP_BACK_BELOW = 1.05;

/** What a one-finger drag is, once it has moved past the slop: a page turn (horizontal) or nothing for us. */
export function dragIntent(dx: number, dy: number, slop = DRAG_SLOP): "horizontal" | "vertical" | null {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy) * 1.2 ? "horizontal" : "vertical";
}

/**
 * When the finger lifts after a horizontal drag: turn, or let the page fall back.
 * A long drag (≥ 18 % of a page, at most 60 px) or a quick flick (≥ 25 px at ≥ 0.35 px/ms) turns.
 */
export function swipeTurn(dx: number, dy: number, ms: number, pageW: number): "next" | "prev" | "cancel" {
  const ax = Math.abs(dx);
  if (ax <= Math.abs(dy)) return "cancel";
  const far = ax >= Math.min(60, Math.max(24, pageW * 0.18));
  const flick = ax >= 25 && ax / Math.max(1, ms) >= 0.35;
  if (!far && !flick) return "cancel";
  return dx < 0 ? "next" : "prev";
}

export interface Zoom {
  scale: number;
  /** Translation in CSS px, applied as translate(x, y) scale(s) with the origin at the box centre. */
  x: number;
  y: number;
}

export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };

export function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number.isFinite(s) ? s : 1));
}

/** Keep the zoomed box covering its frame: no empty edge can be dragged into view. */
export function clampPan(z: Zoom, boxW: number, boxH: number): Zoom {
  const mx = ((z.scale - 1) * boxW) / 2;
  const my = ((z.scale - 1) * boxH) / 2;
  return { scale: z.scale, x: Math.min(mx, Math.max(-mx, z.x)), y: Math.min(my, Math.max(-my, z.y)) };
}

/**
 * Zoom to `scale` keeping the point under `focus` (px from the box centre) still — the pinch midpoint or the
 * double-tap point.
 */
export function zoomAround(z: Zoom, scale: number, focusX: number, focusY: number, boxW: number, boxH: number): Zoom {
  const s = clampScale(scale);
  const cx = (focusX - z.x) / z.scale;
  const cy = (focusY - z.y) / z.scale;
  return clampPan({ scale: s, x: focusX - cx * s, y: focusY - cy * s }, boxW, boxH);
}

/** Double-tap: zoomed → back to fit; fitted → 2.5× at the tapped point. */
export function doubleTapZoom(z: Zoom, focusX: number, focusY: number, boxW: number, boxH: number): Zoom {
  if (z.scale > SNAP_BACK_BELOW) return NO_ZOOM;
  return zoomAround(z, DOUBLE_TAP_SCALE, focusX, focusY, boxW, boxH);
}

export function isDoubleTap(prev: { t: number; x: number; y: number } | null, t: number, x: number, y: number): boolean {
  return !!prev && t - prev.t <= DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) <= DOUBLE_TAP_PX;
}

/** After a pinch ends: a scale just above 1 snaps back to fit. */
export function settle(z: Zoom): Zoom {
  return z.scale < SNAP_BACK_BELOW ? NO_ZOOM : z;
}

export const isZoomed = (z: Zoom) => z.scale > 1.001;
