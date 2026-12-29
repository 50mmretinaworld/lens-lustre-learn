/** Admin → Courses: what the list shows, and every change as rows that also hold the way back (Undo). */
import type { AdminCourse, CourseChange } from "@/lib/courses/api";

/** "Planned" is a draft with a time on which it goes live by itself. */
export type CourseState = "published" | "planned" | "draft" | "archived";
export type ListTab = "all" | CourseState;
export type ListOrder = "mine" | "joined" | "name";
export const STATE_WORDS: Record<CourseState, string> = { published: "Published", planned: "Planned", draft: "Draft", archived: "Archived" };
export const stateOf = (c: Pick<AdminCourse, "status" | "publish_at">): CourseState => (c.status === "draft" && c.publish_at ? "planned" : c.status);
export const inTab = (c: AdminCourse, tab: ListTab) => (tab === "all" ? c.status !== "archived" : stateOf(c) === tab);
export const nameOf = (c: Pick<AdminCourse, "title">) => c.title.trim() || "Course without a name";
export const finishPercent = (c: Pick<AdminCourse, "joined" | "finished">) => (c.joined ? Math.round((100 * c.finished) / c.joined) : 0);

export interface ListView { tab: ListTab; q: string; category: string; level: string; order: ListOrder }
export const FIRST_VIEW: ListView = { tab: "all", q: "", category: "", level: "", order: "mine" };
/** The site's own order: the starred course first, then the order the admin dragged. */
const byPlace = (a: AdminCourse, b: AdminCourse) => Number(b.star) - Number(a.star) || a.order - b.order;
export function visible(all: AdminCourse[], v: ListView): AdminCourse[] {
  const words = v.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const l = all.filter((c) => inTab(c, v.tab) && (!v.category || c.category === v.category) && (!v.level || c.level === v.level)
    && words.every((w) => `${c.title} ${c.category} ${c.level}`.toLowerCase().includes(w)));
  // sort() keeps equal ones as the database gave them (newest first)
  return [...l].sort(v.order === "joined" ? (a, b) => b.joined - a.joined : v.order === "name" ? (a, b) => nameOf(a).localeCompare(nameOf(b)) : byPlace);
}
/** Dragging changes the place among all courses, so the whole list must be on the screen. */
export const canDrag = (v: ListView) => v.order === "mine" && v.tab === "all" && !v.q.trim() && !v.category && !v.level;

/** The new places after a drag inside the shown list. Archived courses keep their place after the others. */
export function reorder(all: AdminCourse[], shown: AdminCourse[], from: number, to: number): CourseChange[] {
  const l = [...shown];
  l.splice(to, 0, ...l.splice(from, 1));
  const rest = all.filter((c) => !shown.includes(c)).sort(byPlace);
  return [...l, ...rest].map((c, i) => ({ id: c.id, order: i + 1 })).filter((r) => all.find((c) => c.id === r.id)?.order !== r.order);
}
/** One course at a time can stand first. */
export const starRows = (all: AdminCourse[], c: AdminCourse): CourseChange[] =>
  c.star ? [{ id: c.id, star: false }] : [...all.filter((x) => x.star && x.id !== c.id).map((x) => ({ id: x.id, star: false })), { id: c.id, star: true }];
export const statusRow = (c: AdminCourse, to: CourseState, at?: string): CourseChange => ({ id: c.id, status: to === "planned" ? "draft" : to, publish_at: to === "planned" ? at ?? c.publish_at : null });

const FIELDS = ["status", "publish_at", "price", "labels", "star", "order", "students", "rating", "rating_count"] as const;
/** The rows that bring back what these rows change. */
export function undoOf(all: AdminCourse[], rows: CourseChange[]): CourseChange[] {
  return rows.flatMap((r) => {
    const c = all.find((x) => x.id === r.id);
    if (!c) return [];
    const old: Record<string, unknown> = { id: c.id };
    for (const k of FIELDS) if (k in r) old[k] = k === "price" && c.is_free ? 0 : c[k];
    return [old as unknown as CourseChange];
  });
}
/** The list as it will be, shown at once while the database is asked. */
export function patched(all: AdminCourse[], rows: CourseChange[]): AdminCourse[] {
  return all.map((c) => {
    const r = rows.find((x) => x.id === c.id);
    if (!r) return c;
    const next = { ...c, ...Object.fromEntries(FIELDS.filter((k) => k in r).map((k) => [k, r[k]])) } as AdminCourse;
    if (r.price !== undefined) { next.is_free = r.price <= 0; next.price_now = r.price; }
    return next;
  });
}

/** Which lesson loses the most members: the biggest step down from the lesson before, when it is worth a look. */
export function biggestDrop(stops: { count: number }[]): number | null {
  let at: number | null = null, most = Math.max(2, Math.ceil((stops[0]?.count ?? 0) * 0.1)) - 1;
  stops.forEach((s, i) => { const d = i ? stops[i - 1].count - s.count : 0; if (d > most) { most = d; at = i; } });
  return at;
}
export const daysAgo = (at: string, now = Date.now()) => { const n = Math.floor((now - Date.parse(at)) / 86_400_000); return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`; };
