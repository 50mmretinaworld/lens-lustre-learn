/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BOX TAKES WHAT THE BROWSER ACTUALLY DID — IT NEVER GUESSES THE EDIT.
 *
 * Owner, 3 Dec 2026 (A2, after the scrollbar fix): "I clicked 'Photographers'
 * to delete but it deleted 'honoured'".
 *
 * Measured (tools/uishot/textbox-stress.mjs, WebKit = iPhone/Safari engine):
 * 14 of 40 "double-click a word + Backspace" removed text somewhere else.
 *
 * Cause: react-mentions (4.4.10) does not read the change from the textarea.
 * It re-builds the stored text from the caret position it REMEMBERED at its
 * last `select` event (`state.selectionStart/End`). When a selection is made
 * without that event reaching it in time (double-click in WebKit, phone
 * selection handles, keyboard autocorrect / predictive text), it applies the
 * Backspace to the OLD caret place and writes that wrong text back into the box.
 *
 * Here: the textarea already holds the browser's own, correct result. The
 * stored text (with @[Name](id) tags) is rebuilt from THAT, by an exact
 * comparison of the old and new visible text, anchored at the caret. A tag the
 * edit touches is removed whole (as before). Nothing depends on a remembered
 * caret. Guarded by src/lib/__tests__/mentionMarkupEdit.test.ts and the stress
 * walk above.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { MENTION_SOURCE } from "@/lib/memberText";

/** The ONE stored-tag pattern (src/lib/memberText.ts): `@[__display__](__id__)`, shown as `display`. */
const TAG = new RegExp(MENTION_SOURCE, "g");

interface Piece {
  /** index range in the stored text */
  ms: number;
  me: number;
  /** index range in the visible (plain) text */
  ps: number;
  pe: number;
  tag: boolean;
}

function pieces(markup: string): { plain: string; list: Piece[] } {
  const list: Piece[] = [];
  let plain = "";
  let last = 0;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(markup); m; m = TAG.exec(markup)) {
    if (m.index > last) {
      const t = markup.slice(last, m.index);
      list.push({ ms: last, me: m.index, ps: plain.length, pe: plain.length + t.length, tag: false });
      plain += t;
    }
    const shown = m[1];
    list.push({ ms: m.index, me: m.index + m[0].length, ps: plain.length, pe: plain.length + shown.length, tag: true });
    plain += shown;
    last = m.index + m[0].length;
  }
  if (last < markup.length) {
    const t = markup.slice(last);
    list.push({ ms: last, me: markup.length, ps: plain.length, pe: plain.length + t.length, tag: false });
    plain += t;
  }
  return { plain, list };
}

/** Visible text of a stored value (tags shown as their name). */
export function plainOf(markup: string): string {
  return pieces(markup).plain;
}

/** Stored-text index for a visible-text index that is NOT inside a tag. */
function toMarkup(list: Piece[], p: number, markupLen: number): number {
  for (const x of list) {
    if (p <= x.ps) return x.ms; // at the start of a piece (a tag's start included)
    if (!x.tag && p <= x.pe) return x.ms + (p - x.ps);
    // inside or at the end of a tag: the next piece (or the end) gives the index
  }
  return markupLen;
}

/**
 * The one change that turns `oldPlain` into `newPlain`, placed where the caret
 * now stands (`caret` = textarea.selectionEnd after the edit). Exact for typing,
 * paste, cut, Backspace, Delete, autocorrect and selection-replace.
 */
export function plainChange(oldPlain: string, newPlain: string, caret: number | null) {
  const tail = caret == null ? -1 : newPlain.length - caret;
  let from: number;
  let removedEnd: number;
  let insertEnd: number;
  if (tail >= 0 && tail <= oldPlain.length && caret! >= 0 && oldPlain.endsWith(newPlain.slice(caret!))) {
    // Everything after the caret is untouched old text.
    removedEnd = oldPlain.length - tail;
    insertEnd = caret!;
    from = 0;
    const lim = Math.min(removedEnd, insertEnd);
    while (from < lim && oldPlain[from] === newPlain[from]) from++;
  } else {
    from = 0;
    const lim = Math.min(oldPlain.length, newPlain.length);
    while (from < lim && oldPlain[from] === newPlain[from]) from++;
    let suf = 0;
    while (suf < lim - from && oldPlain[oldPlain.length - 1 - suf] === newPlain[newPlain.length - 1 - suf]) suf++;
    removedEnd = oldPlain.length - suf;
    insertEnd = newPlain.length - suf;
  }
  return { from, removedEnd, insert: newPlain.slice(from, insertEnd) };
}

/**
 * Rebuild the stored text after the browser changed the visible text.
 * Returns the new stored text and where the caret belongs in the visible text.
 */
export function applyPlainEdit(markup: string, newPlain: string, caret: number | null): { markup: string; plain: string; caret: number } {
  const { plain: oldPlain, list } = pieces(markup);
  if (oldPlain === newPlain) return { markup, plain: oldPlain, caret: caret ?? newPlain.length };
  const { from, removedEnd, insert } = plainChange(oldPlain, newPlain, caret);
  let a = from;
  let b = removedEnd;
  // A tag the edit reaches into (not just touches at its edge) goes whole.
  for (const x of list) {
    if (!x.tag) continue;
    const overlaps = a < x.pe && b > x.ps; // removes part of it
    const insideInsert = a === b && a > x.ps && a < x.pe; // typing inside a name
    if (overlaps || insideInsert) {
      a = Math.min(a, x.ps);
      b = Math.max(b, x.pe);
    }
  }
  const ma = toMarkup(list, a, markup.length);
  const mb = toMarkup(list, b, markup.length);
  const next = markup.slice(0, ma) + insert + markup.slice(mb);
  return { markup: next, plain: plainOf(next), caret: a + insert.length };
}
