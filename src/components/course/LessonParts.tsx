/** What a lesson is made of, for the member: video, text, files, quiz, homework. The editor's preview shows the same pieces. */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, Check, Clock, Download, FileText, Loader2, RotateCcw, X } from "lucide-react";
import ArticleBody from "@/components/journal/ArticleBody";
import ArticleImg from "@/components/journal/ArticleImg";
import LessonVideoGate from "@/components/course/LessonVideoGate";
import MemberName from "@/components/MemberName";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { useT } from "@/i18n/I18nContext";
import {
  answerQuiz, courseErrorText, courseFileUrl, dropHomeworkPhoto, HOMEWORK_BUCKET, sendHomework, signedUrls, sizeText, uploadHomeworkPhoto, type MemberHomework, type OpenLesson,
} from "@/lib/courses/api";
import { toYouTubeNoCookie } from "@/lib/native/iosReview";
import type { CourseFile, Homework, QuizQuestion } from "@/lib/courses/course";
import "@/styles/course-page.css";

/** S7b-6: a YouTube embed cannot be saved on the phone — offline it says so. */
export function LessonVideo({ url, title }: { url: string; title: string }) {
  return (
    <div className="aspect-video overflow-hidden rounded-xl bg-black">
      <LessonVideoGate>
        <iframe
          src={toYouTubeNoCookie(url)}
          title={title}
          className="h-full w-full"
          allowFullScreen
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        />
      </LessonVideoGate>
    </div>
  );
}

export function LessonText({ html, title, narrow }: { html: string; title: string; narrow?: boolean }) {
  return html ? <ArticleBody body={html} gallery={[]} title={title} narrow={narrow} dropcap={false} /> : null;
}

export function LessonFiles({ files, still }: { files: CourseFile[]; still?: boolean }) {
  const t = useT();
  const get = async (f: CourseFile) => {
    try { window.location.assign(await courseFileUrl(f)); } catch (e) { toast({ title: t("crs.fileFailed", "The file could not be opened"), description: courseErrorText(e), variant: "destructive" }); }
  };
  if (!files.length) return null;
  return (
    <section className="files">
      <h2>{t("crs.files", "Files to download")}</h2>
      {files.map((f) => (
        <Button key={f.path} type="button" variant="outline" className="h-auto min-h-11 justify-start whitespace-normal text-left" disabled={still} onClick={() => void get(f)}>
          <FileText aria-hidden /> <span className="min-w-0 flex-1 break-words">{f.name}</span> <span className="text-xs text-muted-foreground">{sizeText(f.size)}</span> <Download aria-hidden />
        </Button>
      ))}
    </section>
  );
}

/** `still`: the preview, nothing is sent. */
export function LessonQuiz({ lessonId, questions, passMark, result, still, onDone }: {
  lessonId: string; questions: QuizQuestion[]; passMark: number; result: OpenLesson["result"]; still?: boolean; onDone?: (passed: boolean) => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState<(number | null)[]>(() => questions.map(() => null));
  const [answer, setAnswer] = useState<{ score: number; passed: boolean; right: boolean[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = picked.filter((p) => p === null).length;
  const send = async () => {
    setBusy(true);
    try {
      const r = await answerQuiz(lessonId, picked as number[]);
      setAnswer(r);
      onDone?.(r.passed);
    } catch (e) { toast({ title: t("crs.quizFailed", "The answers were not sent"), description: courseErrorText(e), variant: "destructive" }); }
    setBusy(false);
  };
  return (
    <form className="quiz" onSubmit={(e) => { e.preventDefault(); if (!still && !missing && !busy) void send(); }}>
      {result && !answer && <p className="verdict ok" role="status">{result.passed ? <Check size={18} aria-hidden /> : <RotateCcw size={18} aria-hidden />}{t("crs.quizBest", "Your best result")}: {result.score}%{result.passed ? `, ${t("crs.quizPassed", "passed")}` : ""}</p>}
      {questions.map((q, i) => (
        <fieldset key={i} disabled={busy}>
          <legend>{i + 1}. {q.q}</legend>
          {q.a.map((a, j) => (
            <label key={j} className="ans"><input type="radio" name={`${lessonId}-${i}`} checked={picked[i] === j} onChange={() => { setPicked((p) => p.map((x, k) => (k === i ? j : x))); if (answer) setAnswer(null); }} /> {a}</label>
          ))}
          {answer && <p className={answer.right[i] ? "verdict ok" : "verdict text-destructive"}>{answer.right[i] ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}{answer.right[i] ? t("crs.quizRight", "Right") : t("crs.quizWrong", "Not right")}</p>}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={still || missing > 0 || busy}>{busy && <Loader2 className="animate-spin" />}{t("crs.quizSend", "Check my answers")}</Button>
        <p className="text-sm" role="status">
          {answer ? `${answer.score}%. ${answer.passed ? t("crs.quizDone", "You passed.") : `${t("crs.quizAgain", "You can try again. Needed")}: ${passMark}%.`}` : `${t("crs.quizNeed", "Right answers needed")}: ${passMark}%`}
        </p>
      </div>
    </form>
  );
}

export const useSigned = (paths: string[]) => useQuery({ queryKey: ["course-photos", ...paths], queryFn: () => signedUrls(HOMEWORK_BUCKET, paths), enabled: paths.length > 0, staleTime: 45 * 60_000 }).data ?? {};

function SentHomework({ h }: { h: MemberHomework }) {
  const t = useT(), urls = useSigned(h.photos);
  return (
    <div className="box">
      <h2 className="flex items-center gap-2">
        {h.status === "accepted" ? <Check size={18} className="text-primary" aria-hidden /> : h.status === "waiting" ? <Clock size={18} aria-hidden /> : <RotateCcw size={18} aria-hidden />}
        {h.status === "accepted" ? t("crs.workAccepted", "Your homework is accepted") : h.status === "waiting" ? t("crs.workWaiting", "Sent. A teacher will answer.") : t("crs.workAgain", "One more try, please")}
      </h2>
      <div className="shots">{h.photos.map((p) => <span key={p}>{urls[p] && <ArticleImg src={urls[p]} alt="" />}</span>)}</div>
      {h.note && <p className="text-sm">{h.note}</p>}
      {h.answer && <p className="whitespace-pre-line text-sm"><b className="font-semibold">{t("crs.teacher", "Teacher")}:</b> {h.answer}</p>}
    </div>
  );
}

function SendHomework({ lessonId, work, userId, still, onSent }: { lessonId: string; work: Homework; userId?: string; still?: boolean; onSent?: () => void }) {
  const t = useT(), file = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<{ path: string; url: string }[]>([]);
  const [note, setNote] = useState(""), [busy, setBusy] = useState<"photo" | "send" | null>(null);
  const held = useRef(photos);
  held.current = photos;
  useEffect(() => () => held.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  const room = work.photos - photos.length;
  const add = async (files: File[]) => {
    if (!userId || !files.length) return;
    setBusy("photo");
    for (const f of files.slice(0, room)) {
      try { const path = await uploadHomeworkPhoto(f, userId); setPhotos((p) => [...p, { path, url: URL.createObjectURL(f) }]); }
      catch (e) { toast({ title: t("crs.photoFailed", "The photo was not added"), description: courseErrorText(e), variant: "destructive" }); }
    }
    setBusy(null);
  };
  const drop = (path: string) => { setPhotos((p) => p.filter((x) => { if (x.path === path) URL.revokeObjectURL(x.url); return x.path !== path; })); void dropHomeworkPhoto(path); };
  const send = async () => {
    setBusy("send");
    try { await sendHomework(lessonId, photos.map((p) => p.path), note); toast({ title: t("crs.workSent", "Homework sent") }); onSent?.(); }
    catch (e) { toast({ title: t("crs.workNotSent", "The homework was not sent"), description: courseErrorText(e), variant: "destructive" }); }
    setBusy(null);
  };
  return (
    <div className="box">
      <h2>{t("crs.workYours", "Your homework")}</h2>
      {photos.length > 0 && <div className="shots">{photos.map((p, i) => <span key={p.path}><ArticleImg src={p.url} alt={`${i + 1}`} /><button type="button" aria-label={t("crs.photoRemove", "Remove this photo")} onClick={() => drop(p.path)} className="absolute right-1 top-1 rounded-full bg-background/90 p-2 text-foreground"><X size={14} aria-hidden /></button></span>)}</div>}
      {room > 0 && (
        <button type="button" disabled={still || busy !== null} onClick={() => file.current?.click()} className="grid w-full justify-items-center gap-1 rounded-xl border-2 border-dashed border-border py-7 text-sm hover:border-primary disabled:hover:border-border">
          {busy === "photo" ? <Loader2 className="animate-spin" aria-hidden /> : <Camera size={26} aria-hidden />}
          <b className="font-semibold">{t("crs.photoAdd", "Add photos")}</b><small className="text-xs text-muted-foreground">{t("crs.photoMax", "At most")}: {work.photos}</small>
        </button>
      )}
      <input ref={file} type="file" accept="image/*" multiple className="hidden" data-testid="homework-file" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void add(f); }} />
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} disabled={still} placeholder={t("crs.workNote", "A word to the teacher, if you like")} aria-label={t("crs.workNote", "A word to the teacher, if you like")} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" disabled={still || !photos.length || busy !== null} onClick={() => void send()}>{busy === "send" && <Loader2 className="animate-spin" />}{t("crs.workSend", "Send homework")}</Button>
        <p className="text-sm text-muted-foreground">{t("crs.workDays", "Days until the answer, at most")}: {work.days}</p>
      </div>
    </div>
  );
}

function Wall({ wall }: { wall: NonNullable<OpenLesson["wall"]> }) {
  const t = useT(), urls = useSigned(wall.map((w) => w.photo));
  if (!wall.length) return null;
  return (
    <section className="grid gap-3">
      <h2 className="text-base font-semibold">{t("crs.workWall", "Pictures of the others")}</h2>
      <div className="shots">{wall.map((w) => <span key={w.photo}>{urls[w.photo] && <ArticleImg src={urls[w.photo]} alt="" loading="lazy" />}<small><MemberName userId={w.user_id} name={w.name ?? "Member"} /></small></span>)}</div>
    </section>
  );
}

export function LessonHomework({ lessonId, work, sent, wall, userId, still, onSent }: {
  lessonId: string; work: Homework; sent: MemberHomework[]; wall: OpenLesson["wall"]; userId?: string; still?: boolean; onSent?: () => void;
}) {
  const last = sent[0];
  return (
    <>
      <p className="whitespace-pre-line text-base leading-relaxed">{work.ask}</p>
      {sent.map((h) => <SentHomework key={h.id} h={h} />)}
      {(!last || last.status === "again") && <SendHomework key={last?.id ?? "first"} lessonId={lessonId} work={work} userId={userId} still={still} onSent={onSent} />}
      {wall && <Wall wall={wall} />}
    </>
  );
}
