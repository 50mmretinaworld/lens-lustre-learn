/** The course as a member will see it, on a computer or a phone: the live page's own pieces, with nothing that can be sent. */
import { ArrowRight, Check, GraduationCap } from "lucide-react";
import CoursePage from "@/components/course/CoursePage";
import { LessonFiles, LessonHomework, LessonQuiz, LessonText, LessonVideo } from "@/components/course/LessonParts";
import ArticleImg from "@/components/journal/ArticleImg";
import { Button } from "@/components/ui/button";
import { formatUSDFixed } from "@/lib/currencyFormat";
import { youTubeId } from "@/lib/articleHtml";
import { priceNow, type CourseDoc, type Lesson } from "@/lib/courses/course";
import { cn } from "@/lib/utils";

function LessonPreview({ doc, lesson: l, narrow }: { doc: CourseDoc; lesson: Lesson; narrow: boolean }) {
  return (
    <div className="cpg">
      <div className="lp">
        <p className="text-sm text-muted-foreground">{doc.course.title}</p>
        <h1>{l.title || "Lesson without a name"}</h1>
        {l.kind === "video" && youTubeId(l.video_url) && <LessonVideo url={l.video_url} title={l.title} />}
        {l.image_url && l.kind !== "video" && <ArticleImg src={l.image_url} alt="" className="max-h-[500px] w-full rounded-xl object-cover" />}
        <LessonText html={l.content} title={l.title} narrow={narrow} />
        {l.kind === "quiz" && <LessonQuiz key={`${l.id}-${l.quiz.length}`} lessonId={l.id} questions={l.quiz} passMark={doc.course.pass_mark} result={null} still />}
        {l.kind === "work" && <LessonHomework lessonId={l.id} work={l.work} sent={[]} wall={null} still />}
        <LessonFiles files={l.files} still />
        <div className="flex justify-end border-t border-border pt-6">
          <Button type="button" tabIndex={-1} className="pointer-events-none">{l.kind === "video" || l.kind === "text" ? <><Check aria-hidden /> Finished, next lesson</> : <>Next lesson <ArrowRight aria-hidden /></>}</Button>
        </div>
      </div>
    </div>
  );
}

export default function CoursePreview({ doc, lesson, device, onLesson }: { doc: CourseDoc; lesson: Lesson | null; device: "computer" | "phone"; onLesson?: (id: string) => void }) {
  const phone = device === "phone", p = priceNow(doc.course);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-muted/40" data-testid="course-preview">
      <div className={cn("bg-background", phone ? "mx-auto my-6 h-[calc(100%-48px)] w-[390px] max-w-[calc(100%-24px)] overflow-y-auto rounded-[28px] border-[6px] border-foreground/80 shadow-xl" : "min-h-full")}
        // the lesson list opens a lesson here, not the live site
        onClickCapture={(e) => { const a = (e.target as HTMLElement).closest("a[href^='#lesson-'], a[href*='/#lesson-']"); if (!a) return; e.preventDefault(); e.stopPropagation(); onLesson?.((a.getAttribute("href") ?? "").split("#lesson-")[1]); }}>
        {lesson ? <LessonPreview doc={doc} lesson={lesson} narrow={phone} /> : (
          <CoursePage
            course={{ ...doc.course }} modules={doc.modules} narrow={phone}
            door={(l) => ({ state: l.free_sample ? "free" : "locked", to: onLesson ? `#lesson-${l.id}` : undefined })}
            buy={<div className="buy"><b>{p.now > 0 ? <>{p.before !== null && <><s>{formatUSDFixed(p.before)}</s> </>}{formatUSDFixed(p.now)}</> : "Free"}</b><Button type="button" size="lg" tabIndex={-1} className="pointer-events-none"><GraduationCap aria-hidden /> Join the course</Button></div>}
          />
        )}
      </div>
    </div>
  );
}
