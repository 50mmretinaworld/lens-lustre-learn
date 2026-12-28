/**
 * SEARCH THIS ISSUE (plan v3.3 §4.6): every page whose text, photo description or story name contains the words,
 * with the words around the first match.
 */

export interface SearchablePage {
  page: number;
  story: string;
  text: string;
  description: string;
}

export interface SearchHit {
  page: number;
  story: string;
  before: string;
  match: string;
  after: string;
}

/** The words a page is found by (and read out in Text view): its story, then its text or its description. */
export function pageHaystack(p: SearchablePage): string {
  const body = p.text.trim() || p.description.trim();
  return p.story ? `${p.story}. ${body}` : body;
}

export function searchPages(pages: readonly SearchablePage[], query: string): SearchHit[] | null {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return null;
  const hits: SearchHit[] = [];
  for (const p of pages) {
    const hay = pageHaystack(p);
    const k = hay.toLowerCase().indexOf(q);
    if (k < 0) continue;
    const s = Math.max(0, k - 50);
    const e = Math.min(hay.length, k + q.length + 70);
    hits.push({
      page: p.page,
      story: p.story,
      before: (s > 0 ? "…" : "") + hay.slice(s, k),
      match: hay.slice(k, k + q.length),
      after: hay.slice(k + q.length, e) + (e < hay.length ? "…" : ""),
    });
  }
  return hits;
}
