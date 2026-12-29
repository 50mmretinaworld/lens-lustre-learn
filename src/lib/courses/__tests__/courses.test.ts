/** The rules of the course editor, the admin list and the lesson order (29 Dec 2026). */
import { describe, expect, it } from "vitest";
import type { AdminCourse } from "@/lib/courses/api";
import { biggestDrop, canDrag, FIRST_VIEW, patched, reorder, starRows, stateOf, statusRow, undoOf, visible } from "@/lib/courses/adminList";
import { copyLesson, courseChecks, emptyDoc, newLesson, placeLesson, priceNow, readDoc, stepLesson, timeText, type CourseModule } from "@/lib/courses/course";
import { getNextUnlockedLessonId, isLessonUnlocked, type CourseRules } from "@/utils/courseAccess";

const course = (id: string, p: Partial<AdminCourse> = {}): AdminCourse => ({
  id, title: id, slug: id, cover: null, cover_focus: null, category: "Portrait", level: "Beginner", status: "published", publish_at: null, preview_token: null, is_free: false, price: 50, price_now: 50,
  labels: [], star: false, order: 1, students: 0, rating: 0, rating_count: 0, updated_at: "", published_at: null, lessons: 1, joined: 0, finished: 0, waiting: 0, oldest: null, ...p,
});
const mods = (...l: string[][]): CourseModule[] => l.map((ids, i) => ({ id: `m${i}`, title: `M${i}`, lessons: ids.map((id) => ({ ...newLesson("text"), id, title: id })) }));
const order = (m: CourseModule[] | null) => m?.map((x) => x.lessons.map((l) => l.id).join(""));

describe("moving lessons", () => {
  it("up and down, over the edge of a module, and not past the ends", () => {
    const m = mods(["a", "b"], ["c"]);
    expect(order(stepLesson(m, "a", 1))).toEqual(["ba", "c"]);
    expect(order(stepLesson(m, "b", 1))).toEqual(["a", "bc"]);
    expect(order(stepLesson(m, "c", -1))).toEqual(["abc", ""]);
    expect(stepLesson(m, "a", -1)).toBeNull();
    expect(stepLesson(m, "c", 1)).toBeNull();
  });
  it("a drop puts it before the lesson it is dropped on, and never loses it", () => {
    const m = mods(["a", "b"], ["c"]);
    expect(order(placeLesson(m, "c", "m0", 1))).toEqual(["acb", ""]);
    expect(order(placeLesson(m, "a", "m1", 1e6))).toEqual(["b", "ca"]);
    expect(placeLesson(m, "a", "gone", 0)).toBe(m);
  });
  it("a copy stands right after, under its own id", () => {
    const c = copyLesson(mods(["a", "b"]), "a");
    expect(c?.modules[0].lessons.map((l) => l.title)).toEqual(["a", "a (copy)", "b"]);
    expect(c?.id).not.toBe("a");
  });
});

describe("price, time, old courses", () => {
  it("the offer runs through its last day and only when it is lower", () => {
    const c = { is_free: false, price: 49, sale_price: 29, sale_until: "2026-12-31" };
    expect(priceNow(c, "2026-12-31")).toEqual({ now: 29, before: 49 });
    expect(priceNow(c, "2027-01-01")).toEqual({ now: 49, before: null });
    expect(priceNow({ ...c, sale_price: 60 }, "2026-12-01")).toEqual({ now: 49, before: null });
    expect(priceNow({ ...c, is_free: true })).toEqual({ now: 0, before: null });
  });
  it("minutes as people say them", () => { expect([timeText(12), timeText(60), timeText(95)]).toEqual(["12 min", "1 h", "1 h 35 min"]); });
  it("an old course: first paragraph = summary, loose lessons in a module of their own", () => {
    const d = readDoc({ course: { title: "Old", description: "Short.\n\nLong text.", price: "49.00", about: null }, modules: [], loose: [{ id: "x", title: "L", kind: "video", video_url: "https://youtu.be/abcdefghijk" }] });
    expect(d.course.description).toBe("Short.");
    expect(d.course.about).toContain("Long text.");
    expect(d.course.price).toBe(49);
    expect(d.modules[0].lessons[0]).toMatchObject({ id: "x", kind: "video", quiz: [], files: [] });
  });
  it("a new course cannot be published; a video lesson without a video is named", () => {
    const d = emptyDoc();
    expect(courseChecks(d).filter((c) => c.must && !c.ok).map((c) => c.id)).toEqual(["title", "cover", "lessons"]);
    d.modules[0].lessons.push({ ...newLesson("video"), title: "Light" });
    expect(courseChecks(d).find((c) => c.id === "videos")).toMatchObject({ ok: false, help: "Light" });
  });
});

describe("the admin list", () => {
  const all = [course("a", { order: 1 }), course("b", { order: 2, star: true }), course("c", { order: 3, status: "draft", publish_at: "2027-01-05T04:30:00Z" }), course("d", { order: 4, status: "archived" })];
  it("star first, archived apart, planned is a draft with a time", () => {
    expect(visible(all, FIRST_VIEW).map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(stateOf(all[2])).toBe("planned");
    expect(visible(all, { ...FIRST_VIEW, tab: "planned" })).toHaveLength(1);
    expect(visible([course("Light", {}), course("Birds", { category: "Wildlife" })], { ...FIRST_VIEW, q: "beginner wild" }).map((c) => c.id)).toEqual(["Birds"]);
  });
  it("dragging is only possible when every course is on the screen, and keeps the archived ones last", () => {
    expect(canDrag(FIRST_VIEW)).toBe(true);
    expect(canDrag({ ...FIRST_VIEW, q: "x" })).toBe(false);
    const rows = reorder(all, visible(all, FIRST_VIEW), 2, 1);
    expect(visible(patched(all, rows), FIRST_VIEW).map((c) => c.id)).toEqual(["b", "c", "a"]);
    expect(patched(all, rows).find((c) => c.id === "d")?.order).toBe(4);
  });
  it("one star at a time; Undo brings every old value back", () => {
    const rows = starRows(all, all[0]);
    expect(rows).toEqual([{ id: "b", star: false }, { id: "a", star: true }]);
    expect(patched(patched(all, rows), undoOf(all, rows))).toEqual(all);
    const off = [statusRow(all[2], "archived")];
    expect(patched(patched(all, off), undoOf(all, off))).toEqual(all);
    expect(undoOf([course("f", { is_free: true, price: 20 })], [{ id: "f", price: 5 }])).toEqual([{ id: "f", price: 0 }]);
  });
  it("names the lesson where most members stop, and stays quiet about small steps", () => {
    expect(biggestDrop([{ count: 100 }, { count: 95 }, { count: 60 }, { count: 55 }])).toBe(2);
    expect(biggestDrop([{ count: 100 }, { count: 95 }])).toBeNull();
    expect(biggestDrop([])).toBeNull();
  });
});

describe("which lesson is open", () => {
  const l = [{ id: "a", sort_order: 0, module_id: "m0" }, { id: "b", sort_order: 1, module_id: "m0" }, { id: "c", sort_order: 2, module_id: "m1" }];
  const rules = (p: Partial<CourseRules>): CourseRules => ({ in_order: true, drip: "none", enrolledAt: "2026-12-01T00:00:00Z", modules: [{ id: "m0" }, { id: "m1" }], homework: {}, ...p });
  const at = Date.parse("2026-12-01T12:00:00Z"), none = new Set<string>();
  it("in order, and homework that was sent is enough to go on", () => {
    expect(isLessonUnlocked("b", l, none, true, rules({}))).toBe(false);
    expect(isLessonUnlocked("b", l, new Set(["a"]), true, rules({}))).toBe(true);
    expect(isLessonUnlocked("b", l, none, true, rules({ homework: { a: "waiting" } }))).toBe(true);
    expect(isLessonUnlocked("b", l, none, true, rules({ homework: { a: "again" } }))).toBe(false);
    expect(getNextUnlockedLessonId(l, none, rules({ homework: { a: "waiting" } }))).toBe("b");
    expect(isLessonUnlocked("c", l, none, true, rules({ in_order: false }))).toBe(true);
    expect(isLessonUnlocked("a", l, none, false, rules({}))).toBe(false);
  });
  it("one lesson a day, one module a week, from the day of joining", () => {
    const day = rules({ in_order: false, drip: "lesson_day" }), week = rules({ in_order: false, drip: "module_week" });
    expect(isLessonUnlocked("b", l, none, true, day, at)).toBe(false);
    expect(isLessonUnlocked("b", l, none, true, day, at + 86_400_000)).toBe(true);
    expect(isLessonUnlocked("b", l, none, true, week, at)).toBe(true);
    expect(isLessonUnlocked("c", l, none, true, week, at + 6 * 86_400_000)).toBe(false);
    expect(isLessonUnlocked("c", l, none, true, week, at + 7 * 86_400_000)).toBe(true);
  });
});
