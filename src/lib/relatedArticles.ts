/** The five to read next: most tags in common first, then the order they came in (newest first). */
export function relatedFirst<T extends { tags: string[] | null }>(rows: T[], tags: string[]): T[] {
  const mine = new Set(tags.map((t) => t.toLowerCase()));
  const shared = (o: T) => (o.tags ?? []).filter((t) => mine.has(t.toLowerCase())).length;
  return rows.map((o, i) => ({ o, i, n: shared(o) })).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 5).map((x) => x.o);
}
