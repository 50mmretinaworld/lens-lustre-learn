/**
 * ONE COURSE AS ONE DOCUMENT — page, modules, lessons, quiz and homework together, the same shape the database reads and
 * writes in one step (SQL course_doc / course_save, 20261229_8370). Used by the editor, its preview and the private link.
 */
import { ensureHtmlBody, htmlToText, youTubeId } from "@/lib/articleHtml";
import { safeRandomUUID } from "@/lib/safeUuid";

export type LessonKind = "video" | "text" | "quiz" | "work";
export type CourseStatus = "draft" | "published" | "archived";
export interface CourseFile { name: string; path: string; size: number }
export interface QuizQuestion { q: string; a: string[]; ok?: number }
export interface Homework { ask: string; photos: number; days: number; wall: boolean }
export interface Lesson {
  id: string; title: string; kind: LessonKind; minutes: number | null; free_sample: boolean;
  content: string; video_url: string; image_url: string; files: CourseFile[]; work: Homework; quiz: QuizQuestion[];
}
export interface CourseModule { id: string; title: string; lessons: Lesson[] }
export interface CourseInfo {
  title: string; slug: string; description: string; about: string; cover_image_url: string; cover_focus: string;
  learn: string[]; needs: string[]; category: string; difficulty: string; language: string;
  is_free: boolean; price: number; sale_price: number | null; sale_until: string; labels: string[];
  admin_students: number; admin_rating: number; admin_rating_count: number; reviews_enabled: boolean;
  who: "everyone" | "premium" | "selected"; in_order: boolean; drip: "none" | "module_week" | "lesson_day";
  certificate: boolean; pass_mark: number; seo_title: string; seo_text: string;
}
export interface CourseDoc { course: CourseInfo; modules: CourseModule[]; allowed: { id: string; name: string }[] }

export const LEVELS = ["Beginner", "Intermediate", "Advanced"] as const;
export const LANGUAGES = ["English", "Hindi", "Bengali", "Tamil", "Telugu", "Marathi", "Gujarati"] as const;
export const CATEGORIES = ["Portrait", "Wildlife", "Documentary", "Street", "Landscape", "Wedding", "Travel", "Editing", "Basics"] as const;
export const KIND_WORDS: Record<LessonKind, string> = { video: "Video", text: "Text", quiz: "Quiz", work: "Homework" };
export const NO_WORK: Homework = { ask: "", photos: 3, days: 3, wall: false };

const EMPTY_COURSE: CourseInfo = {
  title: "", slug: "", description: "", about: "", cover_image_url: "", cover_focus: "", learn: [], needs: [], category: "Portrait", difficulty: "Beginner",
  language: "English", is_free: true, price: 0, sale_price: null, sale_until: "", labels: [], admin_students: 0, admin_rating: 0, admin_rating_count: 0,
  reviews_enabled: false, who: "everyone", in_order: true, drip: "none", certificate: true, pass_mark: 70, seo_title: "", seo_text: "",
};

export const newLesson = (kind: LessonKind): Lesson => ({
  id: safeRandomUUID(), title: "", kind, minutes: null, free_sample: false, content: "", video_url: "", image_url: "", files: [], work: { ...NO_WORK },
  quiz: kind === "quiz" ? [{ q: "", a: ["", ""], ok: 0 }] : [],
});
export const newModule = (title: string): CourseModule => ({ id: safeRandomUUID(), title, lessons: [] });
export const emptyDoc = (): CourseDoc => ({ course: { ...EMPTY_COURSE }, modules: [newModule("Module 1")], allowed: [] });

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const words = (v: unknown) => list(v).filter((x): x is string => typeof x === "string");
/** Fills what the database left empty (null) with the value of an empty course. */
function filled<T extends object>(base: T, raw: unknown): T {
  const r = obj(raw), out = { ...base } as Record<string, unknown>;
  for (const k of Object.keys(base)) if (r[k] !== null && r[k] !== undefined) out[k] = r[k];
  return out as T;
}

function readLesson(raw: unknown): Lesson {
  const r = obj(raw);
  const l = filled(newLesson("text"), r);
  return {
    ...l, minutes: typeof r.minutes === "number" ? r.minutes : null, content: ensureHtmlBody(l.content), work: filled(NO_WORK, r.work),
    files: list(r.files).map((f) => filled({ name: "", path: "", size: 0 }, f)),
    quiz: list(r.quiz).map((q) => { const x = obj(q); return { q: String(x.q ?? ""), a: words(x.a), ...(typeof x.ok === "number" ? { ok: x.ok } : {}) }; }),
  };
}

/** The database's document as the editor holds it. Old courses: one long description, and lessons outside any module. */
export function readDoc(raw: unknown): CourseDoc {
  const r = obj(raw);
  const course = filled(EMPTY_COURSE, r.course);
  course.learn = words(course.learn); course.needs = words(course.needs); course.labels = words(course.labels);
  course.price = Number(course.price) || 0; course.admin_rating = Number(course.admin_rating) || 0;
  course.sale_price = course.sale_price === null ? null : Number(course.sale_price);
  if (!course.about) {
    // before 29 Dec 2026 the summary was the first paragraph of the description, the long text the rest
    const [first, ...rest] = course.description.split(/\n\s*\n/);
    if (rest.length) { course.description = first.trim(); course.about = ensureHtmlBody(rest.join("\n\n")); }
  }
  const modules: CourseModule[] = list(r.modules).map((m) => { const x = obj(m); return { id: String(x.id ?? safeRandomUUID()), title: String(x.title ?? ""), lessons: list(x.lessons).map(readLesson) }; });
  const loose = list(r.loose).map(readLesson);
  if (loose.length) modules.unshift({ ...newModule("Lessons"), lessons: loose });
  return { course, modules, allowed: list(r.allowed).map((a) => { const x = obj(a); return { id: String(x.id), name: String(x.name ?? "Member") }; }) };
}

export const allLessons = (d: { modules: { lessons: Lesson[] }[] }): Lesson[] => d.modules.flatMap((m) => m.lessons);
export const totalMinutes = (l: readonly { minutes?: number | null }[]) => l.reduce((n, x) => n + (x.minutes ?? 0), 0);
export const timeText = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}` : `${n} min`);
export const lessonsText = (n: number) => `${n} ${n === 1 ? "lesson" : "lessons"}`;

/** Today in India, "YYYY-MM-DD": an offer runs through its last day there, the same rule as SQL course_price_now. */
export const indiaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
export interface Priced { is_free: boolean; price: number | string | null; sale_price?: number | string | null; sale_until?: string | null }
export function priceNow(c: Priced, today = indiaDay()): { now: number; before: number | null } {
  const full = Number(c.price) || 0, sale = Number(c.sale_price) || 0;
  if (c.is_free || full <= 0) return { now: 0, before: null };
  return sale > 0 && sale < full && (!c.sale_until || today <= c.sale_until) ? { now: sale, before: full } : { now: full, before: null };
}

/* ── changes to the outline ───────────────────────────────────────────────── */

/** Puts a lesson before position `at` of module `to` (its place counted without the lesson itself). */
export function placeLesson(mods: CourseModule[], id: string, to: string, at: number): CourseModule[] {
  const l = mods.flatMap((m) => m.lessons).find((x) => x.id === id);
  if (!l || !mods.some((m) => m.id === to)) return mods;
  return mods.map((m) => {
    const rest = m.lessons.filter((x) => x.id !== id);
    if (m.id === to) rest.splice(Math.max(0, Math.min(at, rest.length)), 0, l);
    return rest.length === m.lessons.length && m.id !== to ? m : { ...m, lessons: rest };
  });
}
/** One step up or down; past the end of a module it goes into the next one. Null = it cannot move that way. */
export function stepLesson(mods: CourseModule[], id: string, step: -1 | 1): CourseModule[] | null {
  const mi = mods.findIndex((m) => m.lessons.some((l) => l.id === id));
  if (mi < 0) return null;
  const at = mods[mi].lessons.findIndex((l) => l.id === id) + step;
  if (at >= 0 && at < mods[mi].lessons.length) return placeLesson(mods, id, mods[mi].id, at);
  const next = mods[mi + step];
  return next ? placeLesson(mods, id, next.id, step < 0 ? next.lessons.length : 0) : null;
}
export function copyLesson(mods: CourseModule[], id: string): { modules: CourseModule[]; id: string } | null {
  const m = mods.find((x) => x.lessons.some((l) => l.id === id)), l = m?.lessons.find((x) => x.id === id);
  if (!m || !l) return null;
  const c: Lesson = { ...structuredClone(l), id: safeRandomUUID(), title: `${l.title} (copy)`.trim() };
  const i = m.lessons.indexOf(l) + 1;
  return { modules: mods.map((x) => (x === m ? { ...x, lessons: [...x.lessons.slice(0, i), c, ...x.lessons.slice(i)] } : x)), id: c.id };
}

/* ── before it goes on the site ───────────────────────────────────────────── */

export interface Check { id: string; ok: boolean; must?: boolean; label: string; help: string }
const names = (l: Lesson[]) => l.map((x) => x.title.trim() || "Lesson without a name").join(", ");
export const quizReady = (l: Lesson) => l.quiz.length > 0 && l.quiz.every((q) => q.q.trim() && q.a.filter((a) => a.trim()).length >= 2 && q.a.every((a) => a.trim()) && q.ok !== undefined && q.ok < q.a.length);

export function courseChecks(d: CourseDoc): Check[] {
  const c = d.course, l = allLessons(d), title = (c.seo_title.trim() || c.title.trim()).length;
  const noVideo = l.filter((x) => x.kind === "video" && !youTubeId(x.video_url)), badQuiz = l.filter((x) => x.kind === "quiz" && !quizReady(x)), noAsk = l.filter((x) => x.kind === "work" && !x.work.ask.trim());
  const checks: Check[] = [
    { id: "title", must: true, ok: !!c.title.trim(), label: "A name", help: "Write the name of the course" },
    { id: "cover", must: true, ok: !!c.cover_image_url, label: "A cover picture", help: "Shown on the Courses page and when shared" },
    { id: "lessons", must: true, ok: l.length > 0, label: "At least one lesson", help: "Add a lesson on the left" },
    { id: "names", must: true, ok: l.every((x) => x.title.trim()), label: "Every lesson has a name", help: `${l.filter((x) => !x.title.trim()).length} without a name` },
    { id: "videos", must: true, ok: !noVideo.length, label: "Every video lesson has a video", help: names(noVideo) },
  ];
  if (l.some((x) => x.kind === "quiz")) checks.push({ id: "quiz", must: true, ok: !badQuiz.length, label: "Every question has its answers", help: names(badQuiz) });
  if (l.some((x) => x.kind === "work")) checks.push({ id: "work", must: true, ok: !noAsk.length, label: "Every homework says what to photograph", help: names(noAsk) });
  if (!c.is_free) checks.push({ id: "price", must: true, ok: c.price > 0, label: "A price", help: "Type a price, or make the course free" });
  if (c.who === "selected") checks.push({ id: "who", must: true, ok: d.allowed.length > 0, label: "Members who can join", help: "Choose them under Access" });
  checks.push(
    { id: "summary", ok: !!c.description.trim(), label: "A summary", help: "One line under the name" },
    { id: "sample", ok: l.some((x) => x.free_sample), label: "One free sample lesson", help: "Visitors can try the course before they join" },
    { id: "learn", ok: c.learn.filter((x) => x.trim()).length >= 3, label: "Three things people will learn", help: "On the course page, under the text" },
    { id: "google", ok: title > 0 && title <= 60, label: "Google title up to 60 letters", help: `${title} letters now` },
  );
  return checks;
}
/** What Google shows under the title: the typed text, else the summary, else the start of the long text. */
export const googleText = (c: CourseInfo) => c.seo_text.trim() || c.description.trim() || htmlToText(c.about).slice(0, 155);
