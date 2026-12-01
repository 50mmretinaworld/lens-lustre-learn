/**
 * THE PAGE FILLS THE SCREEN (plan v3.3 §4.8, Owner test on his Android phone, 1 Dec 2026).
 *
 * The book is sized from the REAL visible screen — `window.visualViewport` (after the browser's own bars, the
 * keyboard and the notch) — and laid out again on every resize and turn of the phone. Upright phone = one page,
 * sideways / computer = two facing pages (Book view).
 *
 * Phones: the bars always float over the page and hide while reading (tap shows them). Bigger screens: the bars
 * take room only when that costs the page little (≤ 15 % of its height). Otherwise they
 * float over the page and fade while reading (phone sideways, tablet sideways), so there is never a big empty
 * band around a small page.
 */

export interface Area { width: number; height: number }

export interface BookFit {
  /** One page, CSS px. */
  pageW: number;
  pageH: number;
  /** The whole book block (one or two pages). */
  bookW: number;
  bookH: number;
  /** Book's top-left inside the reader area. */
  left: number;
  top: number;
  /** True = the bars float over the page (and fade while reading). */
  overlayBars: boolean;
  two: boolean;
}

export const BAR_TOP = 56;
export const BAR_BOTTOM = 56;
/** Bars take room only while the page keeps at least this share of its full-screen height. */
export const KEEP_SHARE = 0.85;

/** Two facing pages: Book view on a screen that is wide (sideways phone, tablet sideways, computer). */
export function showsTwoPages(view: "book" | "single" | "scroll", area: Area): boolean {
  return view === "book" && area.width >= 560 && area.width >= area.height * 0.9;
}

/** A phone: its short side is under 600 CSS px. */
export const isPhone = (area: Area) => Math.min(area.width, area.height) < 600;

/** Margin kept around the book: none on phones (the page runs edge to edge), a little air on big screens. */
export function marginFor(area: Area): number {
  return isPhone(area) ? 0 : 12;
}

function fitInto(w: number, h: number, ratio: number, two: boolean): { pageW: number; pageH: number } {
  const cols = two ? 2 : 1;
  const pageW = Math.max(1, Math.min(w / cols, h * ratio));
  return { pageW, pageH: pageW / ratio };
}

/**
 * @param area   the reader's visible area (visual viewport)
 * @param ratio  page width / height (from the issue's page size)
 * @param two    two facing pages
 */
export function fitBook(area: Area, ratio: number, two: boolean, bars = { top: BAR_TOP, bottom: BAR_BOTTOM }): BookFit {
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 900 / 1230;
  const m = marginFor(area);
  const W = Math.max(1, area.width - 2 * m);
  const H = Math.max(1, area.height - 2 * m);
  const full = fitInto(W, H, r, two);
  const reserved = fitInto(W, Math.max(1, H - bars.top - bars.bottom), r, two);
  // Phones (upright and sideways): the bars always float over the page and hide while reading, so the page
  // gets the whole visible screen. Bigger screens: bars in their own rows unless that costs the page > 15 %.
  const overlayBars = isPhone(area) || reserved.pageH < full.pageH * KEEP_SHARE;
  const pick = overlayBars ? full : reserved;
  const pageW = Math.floor(pick.pageW);
  const pageH = Math.floor(pageW / r);
  const bookW = pageW * (two ? 2 : 1);
  const bookH = pageH;
  const top0 = overlayBars ? 0 : bars.top;
  const room = overlayBars ? area.height : area.height - bars.top - bars.bottom;
  return {
    pageW,
    pageH,
    bookW,
    bookH,
    left: Math.round((area.width - bookW) / 2),
    top: Math.round(top0 + (room - bookH) / 2),
    overlayBars,
    two,
  };
}

/** The visible screen right now (visual viewport where the browser has one). */
export function visibleArea(): Area {
  if (typeof window === "undefined") return { width: 1280, height: 800 };
  const vv = window.visualViewport;
  // Pinch-zooming the browser itself changes vv.scale; the reader blocks that, but never size to a zoomed view.
  if (vv && vv.width > 0 && vv.height > 0 && Math.abs((vv.scale ?? 1) - 1) < 0.01) return { width: vv.width, height: vv.height };
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Sharpest picture worth downloading for a page drawn `cssWidth` wide (key_m = 1080 long edge, key_l = 2048). */
export function pickPageSize(cssWidth: number, dpr: number, pageW: number, pageH: number): "l" | "m" {
  const longCss = cssWidth * Math.max(pageH / Math.max(1, pageW), 1);
  return longCss * Math.max(1, dpr) > 1080 * 1.1 ? "l" : "m";
}
