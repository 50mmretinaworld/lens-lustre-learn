/**
 * Which pages an upload still has to make (plan v3.3 §10.8 "Resume must check files, not just records").
 *
 * A page counts as done ONLY when the file service confirmed its 3 files (verified_at set) AND the latest
 * server re-check did not name it as broken. Everything else is made again:
 *   new     – no record yet
 *   redone  – a record exists but its files were never confirmed, or the re-check found them broken
 *   checked – confirmed and still fine: skipped
 */

export interface PageState { page_no: number; verified_at: string | null }

export interface WorkPlan {
  todo: number[];
  newPages: number[];
  redo: number[];
  checked: number[];
}

export function planWork(expected: number, existing: readonly PageState[], broken: readonly number[] = []): WorkPlan {
  const rec = new Map(existing.map((p) => [p.page_no, p]));
  const bad = new Set(broken);
  const plan: WorkPlan = { todo: [], newPages: [], redo: [], checked: [] };
  for (let n = 1; n <= expected; n++) {
    const r = rec.get(n);
    if (!r) { plan.newPages.push(n); plan.todo.push(n); }
    else if (!r.verified_at || bad.has(n)) { plan.redo.push(n); plan.todo.push(n); }
    else plan.checked.push(n);
  }
  return plan;
}

/** Split into groups of `size` (server checks after every few pages; re-checks in groups whose problem list
 *  stays under the service's 100-line cap: 3 files per page → 30 pages = at most 90 lines). */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const VERIFY_EVERY = 5;
export const RECHECK_GROUP = 30;

/** Image files in reading order: by name, with numbers compared as numbers (page2 before page10). */
export function sortByName<T extends { name: string }>(files: readonly T[]): T[] {
  const coll = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...files].sort((a, b) => coll.compare(a.name, b.name));
}
