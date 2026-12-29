/**
 * Course access & lesson locking utilities.
 *
 * Rules:
 *  - Both free and paid courses require enrollment (a free sample lesson is for everyone).
 *  - Lesson 0 (first by sort_order) is always unlocked for enrolled users.
 *  - "Lessons open in order": the next lesson opens when the one before is finished. Homework that was SENT is enough,
 *    so nobody waits for the teacher's answer before going on.
 *  - "One module a week" / "one lesson a day" is counted from the day the member joined. The database holds the same rule
 *    (SQL course_lesson_access) and does not give out a lesson before its day.
 */

export interface FlatLesson {
  id: string;
  sort_order: number;
  module_id?: string | null;
}

/** How the teacher lets lessons open. Left out: in order, all at once (every course before 29 Dec 2026). */
export interface CourseRules {
  in_order: boolean;
  drip: string;
  enrolledAt: string | null;
  /** The course's modules, in order. */
  modules: readonly { id: string }[];
  /** Homework this member sent: lesson id → its newest state. */
  homework: Readonly<Record<string, string>>;
}

const DAY = 86_400_000;

/** The moment a lesson opens for this member, or null when there is no waiting. */
export function lessonOpensAt(lesson: FlatLesson, sortedLessons: readonly FlatLesson[], rules: CourseRules | undefined): Date | null {
  if (!rules?.enrolledAt || rules.drip === "none") return null;
  const steps = rules.drip === "lesson_day" ? sortedLessons.findIndex((l) => l.id === lesson.id) : rules.modules.findIndex((m) => m.id === lesson.module_id) * 7;
  return steps > 0 ? new Date(Date.parse(rules.enrolledAt) + steps * DAY) : null;
}

/** Whether a specific lesson is unlocked for the user. */
export function isLessonUnlocked(
  lessonId: string,
  sortedLessons: readonly FlatLesson[],
  completedLessons: Set<string>,
  enrolled: boolean,
  rules?: CourseRules,
  now = Date.now(),
): boolean {
  if (!enrolled) return false;

  const idx = sortedLessons.findIndex((l) => l.id === lessonId);
  if (idx < 0) return false;
  const opens = lessonOpensAt(sortedLessons[idx], sortedLessons, rules);
  if (opens && opens.getTime() > now) return false;
  if (idx === 0 || rules?.in_order === false) return true;

  const before = sortedLessons[idx - 1].id;
  return completedLessons.has(before) || ["waiting", "accepted"].includes(rules?.homework[before] ?? "");
}

/** The lesson to go on with: the first open one that is not finished (homework that waits for its answer is passed over). */
export function getNextUnlockedLessonId(
  sortedLessons: readonly FlatLesson[],
  completedLessons: Set<string>,
  rules?: CourseRules,
): string | null {
  return sortedLessons.find((l) => !completedLessons.has(l.id) && rules?.homework[l.id] !== "waiting" && isLessonUnlocked(l.id, sortedLessons, completedLessons, true, rules))?.id ?? null;
}
