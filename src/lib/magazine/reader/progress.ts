/**
 * READING PROGRESS (plan v3.3 §4.6): "35% · about 6 min left" — reading time from the page text at about
 * 200 words a minute, plus a few seconds per photograph (a page with little text is a picture page).
 */

export const WORDS_PER_MINUTE = 200;
/** A page that is mostly a photograph: about 7 seconds of looking. */
export const PHOTO_PAGE_MIN = 0.12;
/** A text page still gets a glance at its pictures. */
export const TEXT_PAGE_MIN = 0.05;
/** Fewer words than this = a picture page. */
export const PHOTO_PAGE_WORDS = 40;

export function wordCount(s: string | null | undefined): number {
  const t = (s ?? "").trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Minutes one page takes to read. */
export function pageMinutes(text: string | null | undefined): number {
  const w = wordCount(text);
  return w / WORDS_PER_MINUTE + (w < PHOTO_PAGE_WORDS ? PHOTO_PAGE_MIN : TEXT_PAGE_MIN);
}

export interface Progress {
  /** 0–100, by the LAST page on screen. */
  pct: number;
  /** Whole minutes left after the pages on screen. */
  minutesLeft: number;
  finished: boolean;
}

/**
 * @param lastVisible the last page on screen (1-based)
 * @param minutes     minutes per page, index 0 = page 1
 */
export function progressAt(lastVisible: number, minutes: readonly number[]): Progress {
  const n = minutes.length;
  if (n === 0) return { pct: 0, minutesLeft: 0, finished: false };
  const last = Math.max(1, Math.min(n, Math.trunc(lastVisible)));
  const left = minutes.slice(last).reduce((a, b) => a + b, 0);
  return { pct: Math.round((last / n) * 100), minutesLeft: Math.max(0, Math.round(left)), finished: last >= n };
}

/** The words beside the percentage. */
export function progressWords(p: Progress): string {
  if (p.finished) return "finished";
  if (p.minutesLeft < 1) return "under a minute left";
  return `about ${p.minutesLeft} min left`;
}
