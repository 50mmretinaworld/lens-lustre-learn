/**
 * THE COURSE PAGE — picture, name, facts, price and Join, what you will learn, the text, what you need, the lessons.
 * One drawing for the live page, the preview in the editor and the private draft link.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Award, Camera, Check, CheckCircle, CircleHelp, Clock, FileText, Lock, Play, type LucideIcon } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import ArticleBody from "@/components/journal/ArticleBody";
import TrustRatingRow from "@/components/shared/TrustRatingRow";
import CourseLabels from "@/components/course/CourseLabels";
import { lessonsText, timeText, totalMinutes, type CourseInfo, type LessonKind } from "@/lib/courses/course";
import { useT } from "@/i18n/I18nContext";
import { cn } from "@/lib/utils";
import "@/styles/course-page.css";

export const KIND_ICON: Record<LessonKind, LucideIcon> = { video: Play, text: FileText, quiz: CircleHelp, work: Camera };
export interface PageLesson { id: string; title: string; kind: LessonKind; minutes: number | null; free_sample: boolean }
export interface PageModule { id: string; title: string; lessons: PageLesson[] }
/** done / open / free (a sample for everyone) / locked; `note`: why it is closed, or that homework waits for its answer. */
export interface LessonDoor { state: "done" | "open" | "free" | "locked"; to?: string; here?: boolean; note?: string }
export type PageCourse = Pick<CourseInfo, "title" | "description" | "about" | "cover_image_url" | "cover_focus" | "learn" | "needs" | "category" | "difficulty" | "language" | "certificate" | "labels" | "admin_students" | "admin_rating" | "admin_rating_count">;

export function LessonRow({ lesson: l, door }: { lesson: PageLesson; door: LessonDoor }) {
  const t = useT(), Icon = KIND_ICON[l.kind];
  const inside = (
    <>
      {door.state === "done" ? <CheckCircle className="done" size={16} aria-label={t("crs.lessonDone", "Finished")} /> : <Icon size={16} aria-hidden />}
      <span>{l.title}{door.note && <small>{door.note}</small>}</span>
      {door.state === "free" ? <em>{t("crs.free")}</em> : door.state === "locked" ? (door.note ? <Clock size={14} aria-hidden /> : <Lock size={14} aria-label={t("crs.lessonLocked", "Locked")} />) : null}
      {l.minutes ? <small className="mins">{timeText(l.minutes)}</small> : null}
    </>
  );
  return <li>{door.to ? <Link to={door.to} className={cn(door.here && "here")} aria-current={door.here ? "step" : undefined}>{inside}</Link> : <div>{inside}</div>}</li>;
}

export function LessonList({ modules, door }: { modules: PageModule[]; door: (l: PageLesson) => LessonDoor }) {
  const shown = modules.filter((m) => m.lessons.length);
  return (
    <>
      {shown.map((m) => (
        <section key={m.id}>
          {(shown.length > 1 || m.title) && <h3>{m.title}</h3>}
          <ul className="ll">{m.lessons.map((l) => <LessonRow key={l.id} lesson={l} door={door(l)} />)}</ul>
        </section>
      ))}
    </>
  );
}

export default function CoursePage({ course: c, modules, door, buy, author, side, narrow = false }: {
  course: PageCourse; modules: PageModule[]; door: (l: PageLesson) => LessonDoor;
  /** Price and Join, or the member's progress. */
  buy: ReactNode;
  author?: ReactNode;
  /** Under the lessons: the certificate a member can take. Default: that there is one. */
  side?: ReactNode;
  narrow?: boolean;
}) {
  const t = useT();
  const lessons = modules.flatMap((m) => m.lessons), mins = totalMinutes(lessons);
  const learn = c.learn.filter((x) => x.trim()), needs = c.needs.filter((x) => x.trim());
  return (
    <div className="cpg">
      {c.cover_image_url && <ArticleImg src={c.cover_image_url} alt="" className="hero" style={{ objectPosition: c.cover_focus || undefined }} />}
      <div className="hd">
        <CourseLabels names={c.labels} />
        <h1>{c.title || "New course"}</h1>
        {c.description && <p className="sum">{c.description}</p>}
        <TrustRatingRow rating={c.admin_rating} ratingCount={c.admin_rating_count} readers={c.admin_students} readersLabel={t("crs.studentsEnrolled")} />
        <p className="facts">
          {author}
          <span>{c.category}</span><span>{c.difficulty}</span><span>{c.language}</span>
          <span>{lessonsText(lessons.length)}{mins > 0 && `, ${timeText(mins)}`}</span>
        </p>
        {buy}
      </div>
      <div className="cols">
        <div>
          {learn.length > 0 && <><h2>{t("crs.willLearn", "What you will learn")}</h2><ul className="ticks">{learn.map((x, i) => <li key={i}><Check size={18} aria-hidden />{x}</li>)}</ul></>}
          {c.about && <ArticleBody body={c.about} gallery={[]} title={c.title} narrow={narrow} dropcap={false} />}
          {needs.length > 0 && <><h2>{t("crs.willNeed", "What you need")}</h2><ul className="ticks">{needs.map((x, i) => <li key={i}><Camera size={18} aria-hidden />{x}</li>)}</ul></>}
        </div>
        <div>
          <h2>{t("crs.lessons")}</h2>
          <LessonList modules={modules} door={door} />
          {side ?? (c.certificate && <p className="cert"><Award size={22} aria-hidden /> {t("crs.certAtEnd", "Certificate at the end")}</p>)}
        </div>
      </div>
    </div>
  );
}
