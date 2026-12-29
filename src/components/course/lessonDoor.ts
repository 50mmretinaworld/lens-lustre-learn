/** Is a lesson open for this member, and what stands beside it. One answer for the course page and the lesson page. */
import type { LessonDoor, PageLesson } from "@/components/course/CoursePage";
import { isLessonUnlocked, lessonOpensAt, type CourseRules, type FlatLesson } from "@/utils/courseAccess";

export function lessonDoorOf({ slug, lessons, completed, enrolled, rules, here, t }: {
  slug: string; lessons: readonly FlatLesson[]; completed: Set<string>; enrolled: boolean; rules?: CourseRules; here?: string | null; t: (key: string, fallback?: string) => string;
}) {
  return (l: PageLesson): LessonDoor => {
    const to = `/courses/${slug}/lessons/${l.id}`, me = here === l.id;
    if (completed.has(l.id)) return { state: "done", to, here: me };
    const sent = rules?.homework[l.id];
    const note = sent === "waiting" ? t("crs.noteWaiting", "Waits for the teacher's answer") : sent === "again" ? t("crs.noteAgain", "One more try") : undefined;
    if (isLessonUnlocked(l.id, lessons, completed, enrolled, rules)) return { state: "open", to, here: me, note };
    if (l.free_sample) return { state: "free", to, here: me };
    const flat = lessons.find((x) => x.id === l.id), opens = enrolled && flat ? lessonOpensAt(flat, lessons, rules) : null;
    return { state: "locked", note: opens && opens.getTime() > Date.now() ? `${t("crs.opensOn", "Opens")} ${opens.toLocaleDateString([], { day: "numeric", month: "short" })}` : undefined };
  };
}
