/**
 * "In this issue" rows and the automatic page description (plan v3.3 §5.2, §10.6).
 *
 * A page with no PDF text and no text read from the picture still needs words for Text view and screen
 * readers: it gets "Photograph from ‘Monsoon Streets’ by Rahul Sen, page 12", built from the contents row
 * the page belongs to. The Admin can improve it; the page is flagged "Needs check".
 */

export interface ContentsRow {
  /** Book page the story starts on (1 = first uploaded page). */
  page: number;
  title: string;
  /** Optional: who made the pictures of this story. */
  photographer?: string;
}

/** Contents rows as the database accepts them: page ≥ 1, title 1–200 characters, at most 200 rows. */
export function cleanContents(rows: readonly ContentsRow[]): ContentsRow[] {
  return rows.map((r) => {
    const out: ContentsRow = { page: Math.trunc(Number(r.page)), title: String(r.title ?? "").trim() };
    const ph = String(r.photographer ?? "").trim();
    if (ph) out.photographer = ph;
    return out;
  });
}

/** null when the rows can be saved; else the first problem in plain words. `pageCount` null = no pages yet. */
export function contentsProblem(rows: readonly ContentsRow[], pageCount: number | null): string | null {
  if (rows.length > 200) return "\"In this issue\" can have at most 200 rows.";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = i + 1;
    if (!Number.isInteger(r.page) || r.page < 1) return `Row ${n}: the page number must be 1 or more.`;
    if (pageCount !== null && r.page > pageCount) return `Row ${n}: page ${r.page} does not exist (this issue has ${pageCount} pages).`;
    if (!r.title || r.title.length > 200) return `Row ${n}: the title must have 1 to 200 characters.`;
  }
  return null;
}

/** The story a page belongs to: the row with the highest start page that is not after it. */
export function rowForPage(rows: readonly ContentsRow[], pageNo: number): ContentsRow | null {
  let best: ContentsRow | null = null;
  for (const r of rows) if (r.page <= pageNo && (!best || r.page >= best.page)) best = r;
  return best;
}

/** The automatic description for a page without readable text (at most 1000 characters). */
export function autoDescription(issueTitle: string, rows: readonly ContentsRow[], pageNo: number): string {
  const row = rowForPage(rows, pageNo);
  const issue = issueTitle.trim() || "this issue";
  const text = row
    ? `Photograph from ‘${row.title}’${row.photographer ? ` by ${row.photographer}` : ""}, page ${pageNo}`
    : `Page ${pageNo} of ‘${issue}’`;
  return text.slice(0, 1000);
}

export type TextSource = "pdf" | "ocr" | "admin" | "none";

export const TEXT_SOURCE_LABEL: Record<TextSource, string> = {
  pdf: "From the PDF",
  ocr: "Read from the picture",
  admin: "Typed by Admin",
  none: "No text",
};

export const MAX_PAGE_TEXT = 20000;
export const MAX_PAGE_DESCRIPTION = 1000;

/** Join PDF text items into readable text: a space between items, a line break where the PDF ends a line. */
export function joinPdfText(items: readonly { str?: string; hasEOL?: boolean }[]): string {
  let out = "";
  for (const it of items) {
    const s = it.str ?? "";
    if (s) out += (out && !/\s$/.test(out) && !/^\s/.test(s) ? " " : "") + s;
    if (it.hasEOL) out += "\n";
  }
  return tidyText(out);
}

/** Collapse runs of spaces and blank lines; cut to the database limit. */
export function tidyText(s: string): string {
  return s
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_PAGE_TEXT);
}

/** Text worth keeping: at least `min` letters or digits (a photo read as "|| ~ ." is not text). */
export function hasRealText(s: string, min = 8): boolean {
  return (s.match(/[\p{L}\p{N}]/gu) ?? []).length >= min;
}

/** Does this page need the Admin's eyes? (read from the picture, or no words at all) */
export function pageNeedsCheck(p: { text: string; description: string; text_source: TextSource; needs_check: boolean }): boolean {
  return p.needs_check || p.text_source === "ocr" || (!p.text.trim() && !p.description.trim());
}
