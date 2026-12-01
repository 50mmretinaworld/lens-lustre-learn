/**
 * The problem lists the Admin sees after "Check files on server" and "Publish" (plan v3.3 §5.4, §10.2).
 * The words come from the database / file service and are shown exactly as returned; this only turns the
 * answer into a list and adds "… and N more" when the service cut the list short.
 */

export interface CheckAnswer {
  ok?: boolean;
  problems?: unknown;
  more?: unknown;
  pages_confirmed?: unknown;
  error?: unknown;
}

/** The lines to show, exactly as returned. An answer with an `error` and no list shows the error. */
export function problemLines(answer: CheckAnswer | null | undefined): string[] {
  if (!answer) return ["No answer from the server. Nothing was changed; try again."];
  const list = Array.isArray(answer.problems) ? answer.problems.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  const more = Number(answer.more ?? 0);
  if (more > 0) list.push(`… and ${more} more`);
  if (list.length === 0 && typeof answer.error === "string" && answer.error) return [answer.error];
  if (list.length === 0 && answer.ok === false) return ["The server said no but gave no reason. Try again."];
  return list;
}

/** Pages the file service named as broken ("page 37: medium size missing"), in order, each once. */
export function brokenPages(problems: readonly string[]): number[] {
  const out = new Set<number>();
  for (const p of problems) {
    const m = /^page (\d{1,4}):/.exec(p);
    if (m) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/** "1, 2, 3, 7, 9, 10" → "1–3, 7, 9–10" (sorted, each once). */
export function pageRanges(pages: readonly number[]): string {
  const s = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(i === j ? String(s[i]) : `${s[i]}–${s[j]}`);
    i = j;
  }
  return parts.join(", ");
}
