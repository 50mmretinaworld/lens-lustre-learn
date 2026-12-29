/** One lesson: video, text, files, quiz or homework; the lessons of the course beside it (a sheet on a phone). */
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Clock, GraduationCap, List, Loader2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/core/use-toast";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useCourseDetail } from "@/hooks/content/useCourses";
import { queryKeys } from "@/lib/queryKeys";
import LearningTopBar from "@/components/LearningTopBar";
import { LessonList } from "@/components/course/CoursePage";
import { lessonDoorOf } from "@/components/course/lessonDoor";
import { LessonFiles, LessonHomework, LessonQuiz, LessonText, LessonVideo } from "@/components/course/LessonParts";
import ArticleImg from "@/components/journal/ArticleImg";
import PageSEO from "@/components/PageSEO";
import { courseErrorText, openLesson } from "@/lib/courses/api";
import { NO_WORK } from "@/lib/courses/course";
import { isLessonUnlocked } from "@/utils/courseAccess";
import { useT } from "@/i18n/I18nContext";

const LessonView = () => {
  const t = useT();
  const { slug, lessonId } = useParams<{ slug: string; lessonId: string }>();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const top = useRef<HTMLDivElement>(null);
  const [sheet, setSheet] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data: courseData, isLoading: courseLoading } = useCourseDetail(slug, user?.id);
  const lessonKey = useMemo(() => ["lesson-content", lessonId, user?.id ?? "visitor"], [lessonId, user?.id]);
  const { data: lesson, isLoading: lessonLoading } = useQuery({ queryKey: lessonKey, queryFn: () => openLesson(lessonId as string), enabled: !!lessonId && !authLoading });

  const course = courseData?.course;
  const lessons = useMemo(() => courseData?.lessons ?? [], [courseData]);
  const enrolled = courseData?.enrolled ?? false;
  const completed = useMemo(() => new Set(courseData?.completedLessonIds ?? []), [courseData]);
  const rules = courseData?.rules;
  const loading = authLoading || courseLoading || lessonLoading;
  const sample = lessons.find((l) => l.id === lessonId)?.free_sample ?? false;
  const unlocked = !!lessonId && isLessonUnlocked(lessonId, lessons, completed, enrolled, rules);

  // --- URL Guard: back to the course page when this person has not joined, or the lesson before is not finished ---
  const mustJoin = !loading && !!course && !!lesson && !enrolled && !sample;
  const tooEarly = !loading && !!course && !!lesson && !("closed" in lesson) && enrolled && !unlocked && !sample && !completed.has(lesson.id);
  useEffect(() => {
    if (!mustJoin && !tooEarly) return;
    if (tooEarly) toast({ title: t("crs.finishBefore", "Finish the lesson before this one first"), variant: "destructive" });
    navigate(`/courses/${slug}`, { replace: true });
  }, [mustJoin, tooEarly, navigate, slug, t]);
  useEffect(() => { top.current?.scrollTo?.({ top: 0 }); setSheet(false); }, [lessonId]);

  if (loading || mustJoin || tooEarly) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground text-sm">{t("common.loading")}</div>
      </main>
    );
  }
  if (!lesson || !course || !courseData) {
    return (
      <main className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{t("crs.lessonNotFound", "Lesson not found.")}</p>
        <Link to="/courses" className="text-primary text-sm underline">{t("crs.backToCourses")}</Link>
      </main>
    );
  }

  const index = lessons.findIndex((l) => l.id === lessonId), prev = index > 0 ? lessons[index - 1] : null, next = index >= 0 && index < lessons.length - 1 ? lessons[index + 1] : null;
  const isDone = completed.has(lesson.id), done = lessons.filter((l) => completed.has(l.id)).length;
  const nextOpen = !!next && (isLessonUnlocked(next.id, lessons, completed, enrolled, rules) || next.free_sample || completed.has(next.id));
  const go = (id: string) => navigate(`/courses/${slug}/lessons/${id}`);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: queryKeys.courseDetail(slug || "") }), queryClient.invalidateQueries({ queryKey: lessonKey })]);

  const mark = async (value: boolean) => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("lesson_progress").upsert({ user_id: user.id, lesson_id: lesson.id, completed: value, completed_at: value ? new Date().toISOString() : null }, { onConflict: "user_id,lesson_id" });
    if (error) toast({ title: t("crs.markFailed", "This was not saved"), description: courseErrorText(error), variant: "destructive" });
    else {
      await refresh();
      if (value && next) go(next.id); else if (value) navigate(`/courses/${slug}`);
    }
    setSaving(false);
  };

  const list = <div className="cpg px-3 py-4"><LessonList modules={courseData.modules} door={lessonDoorOf({ slug: slug ?? "", lessons, completed, enrolled, rules, here: lessonId, t })} /></div>;

  return (
    <main className="h-[calc(100dvh_-_80px_-_var(--banner-h)_-_var(--safe-top))] flex flex-col overflow-hidden bg-background text-foreground">
      <PageSEO title={!("closed" in lesson) ? `${lesson.title} · ${course.title}` : course.title} noindex />
      <LearningTopBar
        courseTitle={course.title}
        courseSlug={slug || ""}
        completedCount={done}
        totalLessons={lessons.length}
        nextLessonId={nextOpen ? next?.id ?? null : null}
      />

      <div className="flex flex-1 overflow-hidden">
        <div ref={top} className="cpg flex-1 overflow-y-auto">
          <div className="lp">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">{t("crs.lesson", "Lesson")} {index + 1} {t("crs.of")} {lessons.length}</p>
              <Sheet open={sheet} onOpenChange={setSheet}>
                <SheetTrigger asChild><Button variant="outline" size="sm" className="lg:hidden"><List aria-hidden /> {t("crs.lessons")}</Button></SheetTrigger>
                <SheetContent side="right" className="w-[min(340px,92vw)] overflow-y-auto p-0 pt-10"><SheetTitle className="px-5 text-base">{course.title}</SheetTitle>{list}</SheetContent>
              </Sheet>
            </div>

            {"closed" in lesson ? (
              <div className="box justify-items-start" role="status">
                <h1>{lessons[index]?.title}</h1>
                <p className="flex items-center gap-2"><Clock size={18} aria-hidden /> {t("crs.opensOn", "Opens")} {new Date(lesson.closed).toLocaleString([], { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}</p>
                <Button asChild variant="outline"><Link to={`/courses/${slug}`}>{t("crs.backToCourse", "Back to the course")}</Link></Button>
              </div>
            ) : (
              <>
                <h1>{lesson.title}</h1>
                {lesson.video_url && <LessonVideo url={lesson.video_url} title={lesson.title} />}
                {lesson.image_url && !lesson.video_url && <ArticleImg src={lesson.image_url} alt="" className="max-h-[500px] w-full rounded-xl object-cover" />}
                <LessonText html={lesson.content} title={lesson.title} />
                {lesson.kind === "quiz" && lesson.quiz && <LessonQuiz key={lesson.id} lessonId={lesson.id} questions={lesson.quiz} passMark={lesson.pass_mark} result={lesson.result} still={!enrolled} onDone={() => void refresh()} />}
                {lesson.kind === "work" && <LessonHomework lessonId={lesson.id} work={lesson.work ?? NO_WORK} sent={lesson.homework} wall={lesson.wall} userId={user?.id} still={!enrolled} onSent={() => void refresh()} />}
                <LessonFiles files={lesson.files} />

                <div className="flex flex-wrap items-center gap-3 border-t border-border pb-8 pt-6">
                  {prev && <Button variant="ghost" onClick={() => go(prev.id)}><ArrowLeft aria-hidden /> {t("crs.previous", "Previous")}</Button>}
                  <span className="flex-1" />
                  {!enrolled ? (
                    <Button asChild><Link to={`/courses/${slug}`}><GraduationCap aria-hidden /> {t("crs.join", "Join the course")}</Link></Button>
                  ) : isDone || lesson.kind === "quiz" || lesson.kind === "work" ? (
                    <>
                      {isDone && (lesson.kind === "video" || lesson.kind === "text") && <Button variant="ghost" disabled={saving} onClick={() => void mark(false)}>{t("crs.notFinished", "Not finished yet")}</Button>}
                      {next ? <Button disabled={!nextOpen} onClick={() => go(next.id)}>{t("crs.nextLesson", "Next lesson")} <ArrowRight aria-hidden /></Button> : <Button asChild variant="outline"><Link to={`/courses/${slug}`}>{t("crs.backToCourse", "Back to the course")}</Link></Button>}
                    </>
                  ) : (
                    <Button disabled={saving} onClick={() => void mark(true)}>{saving ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} {next ? t("crs.finishedNext", "Finished, next lesson") : t("crs.finished", "Finished")}</Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <aside aria-label={t("crs.lessons")} className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-border lg:block">{list}</aside>
      </div>
    </main>
  );
};

export default LessonView;
