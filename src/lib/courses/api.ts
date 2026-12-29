/** Courses: every question to the database that is more than one plain read (SQL 20261229_8370). */
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { CourseDoc, CourseFile, CourseStatus, Homework, LessonKind, QuizQuestion } from "@/lib/courses/course";
import { compressImage } from "@/lib/imageCompression";
import { safeRandomUUID } from "@/lib/safeUuid";

/** The database's own words are written for people; the technical rest gets one plain sentence. */
export function courseErrorText(e: unknown): string {
  const err = e as { message?: string; code?: string } | null;
  const m = err?.message ?? "";
  if (err?.code === "23505" && m.includes("slug")) return "This address is already used by another course. Change it under Google.";
  if (/failed to fetch|network|load failed/i.test(m)) return "No connection. Please try again.";
  if (!m || /^COURSES-|violates|syntax|function|column|relation/i.test(m)) return "Something went wrong. Please try again.";
  return m;
}
const ok = <T,>({ data, error }: { data: T; error: unknown }): T => { if (error) throw error; return data; };

/* ── the editor ───────────────────────────────────────────────────────────── */
export interface EditorCourse { id: string; status: CourseStatus; updated_at: string; published_at: string | null; publish_at: string | null; preview_token: string | null; tell_members: boolean }
export const courseForEditor = async (id: string) => ok(await supabase.rpc("course_for_editor", { _id: id })) as unknown as (EditorCourse & Record<string, unknown>) | null;

export type Saved = { id: string; status: CourseStatus; updated_at: string; published_at: string | null; publish_at: string | null; slug: string } | { clash: string };
export async function saveCourse(a: { id: string | null; seen: string | null; doc: CourseDoc; slug: string; to: CourseStatus; publishAt?: string | null; tell?: boolean }): Promise<Saved> {
  const doc = { ...a.doc, course: { ...a.doc.course, slug: a.slug } };
  return ok(await supabase.rpc("course_save", {
    _id: a.id as string, _seen: a.seen as string, _doc: doc as unknown as Json, _to: a.to, _publish_at: a.publishAt ?? undefined, _tell: a.tell ?? false,
  })) as unknown as Saved;
}
export const courseVersions = async (id: string) => ok(await supabase.rpc("course_version_list", { _id: id })) as unknown as { id: string; at: string; doc: unknown }[];
export const shareCourseDraft = async (id: string, on: boolean) => ok(await supabase.rpc("course_share_draft", { _id: id, _on: on })) as string | null;
export const coursePreview = async (token: string) => ok(await supabase.rpc("course_preview", { _token: token })) as unknown;
export const copyCourse = async (id: string) => ok(await supabase.rpc("admin_course_copy", { _id: id })) as string;

/* ── the admin list ───────────────────────────────────────────────────────── */
export interface AdminCourse {
  id: string; title: string; slug: string; cover: string | null; cover_focus: string | null; category: string; level: string; status: CourseStatus; publish_at: string | null;
  preview_token: string | null; is_free: boolean; price: number | null; price_now: number; labels: string[]; star: boolean; order: number;
  students: number; rating: number; rating_count: number; updated_at: string; published_at: string | null;
  lessons: number; joined: number; finished: number; waiting: number; oldest: string | null;
}
export interface AdminCourses { new_this_month: number; courses: AdminCourse[] }
export async function adminCourses(): Promise<AdminCourses> {
  const r = ok(await supabase.rpc("admin_courses")) as unknown as AdminCourses;
  return { ...r, courses: r.courses.map((c) => ({ ...c, price: Number(c.price) || 0, price_now: Number(c.price_now) || 0, students: c.students ?? 0, rating: Number(c.rating) || 0, rating_count: c.rating_count ?? 0, labels: c.labels ?? [] })) };
}
/** Only the fields that change; the old values sent back the same way are the Undo. */
export interface CourseChange { id: string; status?: CourseStatus; publish_at?: string | null; price?: number; labels?: string[]; star?: boolean; order?: number; students?: number; rating?: number; rating_count?: number }
export const changeCourses = async (rows: CourseChange[]) => ok(await supabase.rpc("admin_courses_change", { _rows: rows as unknown as Json })) as number;

export interface DeskPerson { id: string; name: string | null; percent: number; lesson: string | null; joined: string; last: string | null; certificate: boolean }
export interface DeskHomework { id: string; user_id: string; name: string | null; lesson: string; photos: string[]; note: string | null; at: string }
export interface CourseDesk { people: DeskPerson[]; stops: { title: string; count: number }[]; homework: DeskHomework[] }
export const courseDesk = async (id: string) => ok(await supabase.rpc("admin_course_desk", { _id: id })) as unknown as CourseDesk;
export const answerHomework = async (id: string, accept: boolean, answer: string) => { ok(await supabase.rpc("course_homework_answer", { _id: id, _ok: accept, _answer: answer })); };

export interface CourseLabel { id: string | null; name: string; colour: string }
export const courseLabels = async (): Promise<CourseLabel[]> => ok(await supabase.from("course_labels").select("id, name, colour").order("ord"));
export const saveCourseLabels = async (l: CourseLabel[]) => { ok(await supabase.rpc("admin_course_labels", { _labels: l as unknown as Json })); };

/* ── members ──────────────────────────────────────────────────────────────── */
export interface MemberHomework { id: string; photos: string[]; note: string | null; status: "waiting" | "accepted" | "again"; answer: string | null; at: string }
export interface OpenLesson {
  id: string; course_id: string; title: string; kind: LessonKind; minutes: number | null; content: string; video_url: string | null; image_url: string | null; files: CourseFile[];
  work: Homework | null; pass_mark: number; quiz: QuizQuestion[] | null; result: { score: number; passed: boolean; tries: number } | null;
  homework: MemberHomework[]; wall: { user_id: string; name: string | null; photo: string }[] | null;
}
/** `closed`: "join" (join the course first) or the moment this lesson opens. Null: there is no such lesson. */
export type LessonAnswer = OpenLesson | { id: string; closed: string } | null;
export const openLesson = async (id: string) => ok(await supabase.rpc("course_lesson", { _lesson_id: id })) as unknown as LessonAnswer;
export const answerQuiz = async (id: string, answers: number[]) => ok(await supabase.rpc("course_quiz_answer", { _lesson_id: id, _answers: answers })) as unknown as { score: number; passed: boolean; right: boolean[] };
export const sendHomework = async (id: string, photos: string[], note: string) => ok(await supabase.rpc("course_homework_send", { _lesson_id: id, _photos: photos, _note: note })) as string;

/* ── private files ────────────────────────────────────────────────────────── */
export const HOMEWORK_BUCKET = "course-homework";
export const FILES_BUCKET = "course-files";
/** A homework photo, drawn again as WebP (no camera or place data stays in it), in the member's own private folder. */
export async function uploadHomeworkPhoto(file: File, userId: string): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error(`${file.name} is not a photo.`);
  const { webp } = await compressImage(file, { maxDimension: 2048, webpQuality: 0.86 });
  const path = `${userId}/${safeRandomUUID()}.webp`;
  ok(await supabase.storage.from(HOMEWORK_BUCKET).upload(path, webp, { contentType: "image/webp", upsert: false }));
  return path;
}
export const dropHomeworkPhoto = async (path: string) => { await supabase.storage.from(HOMEWORK_BUCKET).remove([path]); };
export async function signedUrls(bucket: string, paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const data = ok(await supabase.storage.from(bucket).createSignedUrls(paths, 3600));
  return Object.fromEntries((data ?? []).filter((d) => d.path && d.signedUrl).map((d) => [d.path as string, d.signedUrl]));
}

export const FILE_TYPES: Record<string, string> = { pdf: "application/pdf", zip: "application/zip", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
export const FILE_LIMIT = 10_000_000;
export async function uploadCourseFile(file: File): Promise<CourseFile> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "", type = FILE_TYPES[ext];
  if (!type) throw new Error(`${file.name}: only PDF, ZIP and pictures.`);
  if (file.size > FILE_LIMIT) throw new Error(`${file.name} is larger than 10 MB.`);
  const path = `${safeRandomUUID()}.${ext}`;
  ok(await supabase.storage.from(FILES_BUCKET).upload(path, file, { contentType: type, upsert: false }));
  return { name: file.name.slice(0, 120), path, size: file.size };
}
/** A link that downloads the file under its own name. */
export async function courseFileUrl(f: CourseFile): Promise<string> {
  return (ok(await supabase.storage.from(FILES_BUCKET).createSignedUrl(f.path, 600, { download: f.name })) as { signedUrl: string }).signedUrl;
}
export const sizeText = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
