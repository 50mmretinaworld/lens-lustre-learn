/**
 * BOOK PAIRING (plan v3.3 §4.3 "Correct pairing").
 *
 * The reader shows exactly the uploaded pages. A "slot" is one leaf side the page-turn engine draws; a slot holds
 * an uploaded page (1-based page number) or `null` = the one blank page added for an odd page count.
 *
 *   front cover alone · (2,3) · (4,5) · … · back cover alone
 *
 * An odd page count gets ONE blank inside-back page (inserted just before the last page), so the last uploaded
 * page stays the back cover and every facing pair is (even, odd) like print. A separate library cover is never
 * part of the book (it is only for the library and sharing).
 */

export type Slot = number | null;

/** The slots the book draws, in order. 1 page → [1]; 5 pages → [1,2,3,4,null,5]. */
export function bookSlots(pageCount: number): Slot[] {
  const n = Math.max(0, Math.trunc(pageCount));
  const slots: Slot[] = [];
  for (let p = 1; p <= n; p++) slots.push(p);
  if (n >= 3 && n % 2 === 1) slots.splice(n - 1, 0, null);
  return slots;
}

/** Slot index of an uploaded page (1-based). Out-of-range pages clamp to the first / last page. */
export function slotOfPage(slots: readonly Slot[], page: number): number {
  const i = slots.indexOf(page);
  if (i >= 0) return i;
  let last = 0;
  for (let k = 0; k < slots.length; k++) if (slots[k] !== null) last = k;
  return page < 1 ? 0 : last;
}

/**
 * The slots on screen when slot `i` is current. One page at a time → [i]. Two facing pages → the cover alone,
 * the back cover alone (even slot count), otherwise the (odd, even) slot pair = pages (2,3), (4,5) …
 */
export function spreadSlots(i: number, slotCount: number, two: boolean): number[] {
  if (slotCount <= 0) return [];
  const k = Math.max(0, Math.min(slotCount - 1, Math.trunc(i)));
  if (!two || k === 0) return [k];
  if (slotCount % 2 === 0 && k === slotCount - 1) return [k];
  const left = k % 2 === 1 ? k : k - 1;
  return left + 1 < slotCount ? [left, left + 1] : [left];
}

/** The uploaded pages on screen (blank slot left out), in reading order. */
export function visiblePages(slots: readonly Slot[], i: number, two: boolean): number[] {
  return spreadSlots(i, slots.length, two)
    .map((k) => slots[k])
    .filter((p): p is number => p !== null);
}

/** "5 / 48" or "12–13 / 48" for the page counter. */
export function pageLabel(visible: readonly number[], pageCount: number): string {
  if (!visible.length) return `0 / ${pageCount}`;
  return visible.length === 2 ? `${visible[0]}–${visible[1]} / ${pageCount}` : `${visible[0]} / ${pageCount}`;
}

/**
 * What the bookmark button does: one page on screen → toggle that page; two pages → ask which one
 * (plan §4.3: "the bookmark button asks which page to bookmark (for example page 12 or 13)").
 */
export function bookmarkAction(visible: readonly number[]): { kind: "toggle"; page: number } | { kind: "choose"; pages: number[] } | { kind: "none" } {
  if (visible.length === 0) return { kind: "none" };
  if (visible.length === 1) return { kind: "toggle", page: visible[0] };
  return { kind: "choose", pages: [...visible] };
}
