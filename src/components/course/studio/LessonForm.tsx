/** The middle of the course editor: what stands around the text of the course page and of each kind of lesson. */
import { useEffect, useRef, useState } from "react";
import { Check, FileText, Loader2, Plus, SquarePlay, Trash2, Upload, X } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { GrowingText } from "@/components/editor/studioParts";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/core/use-toast";
import { youTubeId } from "@/lib/articleHtml";
import { courseErrorText, sizeText, uploadCourseFile } from "@/lib/courses/api";
import type { CourseInfo, Lesson, QuizQuestion } from "@/lib/courses/course";
import { LessonHomework } from "@/components/course/LessonParts";
import { NumberBox, SwitchRow } from "@/components/course/studio/fields";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";

type Change = (p: Partial<Lesson>) => void;

export function LessonName({ module, lesson, change }: { module: string; lesson: Lesson; change: Change }) {
  return (
    <div className="mb-6">
      <p className="soft mb-2">{module}</p>
      <GrowingText value={lesson.title} onChange={(title) => change({ title })} maxLength={200} placeholder="Name of the lesson" aria-label="Name of the lesson" className="big" />
    </div>
  );
}

/** Old lessons can have a picture above the text; new ones put it in the text. */
export function OldPicture({ url, onRemove }: { url: string; onRemove: () => void }) {
  return <div className="mb-8 grid justify-items-start gap-2"><ArticleImg src={url} alt="Picture of the lesson" className="max-h-[340px] w-full rounded-xl object-cover" /><button type="button" className="txt" onClick={onRemove}><X size={16} aria-hidden /> Remove the picture</button></div>;
}

/** The player tells its length by itself (YouTube's own messages between a page and its player). */
export function VideoBox({ lesson, change }: { lesson: Lesson; change: Change }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [typed, setTyped] = useState(lesson.video_url);
  const id = youTubeId(lesson.video_url);
  const empty = useRef(lesson.minutes === null);
  empty.current = lesson.minutes === null;
  useEffect(() => setTyped(lesson.video_url), [lesson.video_url]);
  useEffect(() => {
    if (!id) return;
    const hear = (e: MessageEvent) => {
      if (e.origin !== "https://www.youtube-nocookie.com" || e.source !== frame.current?.contentWindow || typeof e.data !== "string") return;
      try {
        const seconds = Number((JSON.parse(e.data) as { info?: { duration?: number } }).info?.duration);
        if (seconds > 0 && empty.current) { empty.current = false; change({ minutes: Math.max(1, Math.round(seconds / 60)) }); }
      } catch { /* not a message for us */ }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [id, change]);
  // the player answers only when it is asked after it has started
  useVisibilityInterval(() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1 }), "https://www.youtube-nocookie.com"), id && lesson.minutes === null ? 1000 : null);
  const bad = typed.trim() !== "" && !youTubeId(typed);
  return (
    <div className="mb-8 grid gap-3.5">
      {id
        ? <div className="aspect-video overflow-hidden rounded-xl bg-black"><iframe ref={frame} src={`https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1`} title={lesson.title || "Video of the lesson"} className="h-full w-full" allowFullScreen allow="encrypted-media; picture-in-picture" /></div>
        : <div className="drop"><SquarePlay size={28} aria-hidden /><b>Paste a YouTube link</b><small>The picture and the minutes come by themselves.</small></div>}
      <div className="f">
        <label htmlFor="l-url">YouTube link</label>
        <input id="l-url" value={typed} inputMode="url" placeholder="https://youtu.be/..." aria-invalid={bad} aria-describedby={bad ? "l-url-bad" : undefined} onChange={(e) => { setTyped(e.target.value); change({ video_url: e.target.value.trim(), ...(youTubeId(e.target.value) !== id ? { minutes: null } : {}) }); }} />
        {bad && <small id="l-url-bad" className="over">This is not a YouTube link.</small>}
      </div>
    </div>
  );
}

export function QuizBox({ quiz, passMark, change, onPass }: { quiz: QuizQuestion[]; passMark: number; change: Change; onPass: (n: number) => void }) {
  const set = (i: number, q: QuizQuestion) => change({ quiz: quiz.map((x, k) => (k === i ? q : x)) });
  return (
    <>
      <ol className="qlist">
        {quiz.map((q, i) => (
          <li key={i}>
            <div className="q">
              <input value={q.q} maxLength={400} placeholder={`Question ${i + 1}`} aria-label={`Question ${i + 1}`} onChange={(e) => set(i, { ...q, q: e.target.value })} />
              <button type="button" className="ib" aria-label={`Delete question ${i + 1}`} onClick={() => change({ quiz: quiz.filter((_, k) => k !== i) })}><Trash2 size={18} aria-hidden /></button>
            </div>
            {q.a.map((a, j) => (
              <div key={j} className="qa">
                <input type="radio" name={`ok-${i}`} checked={q.ok === j} onChange={() => set(i, { ...q, ok: j })} aria-label={`Answer ${j + 1} of question ${i + 1} is right`} />
                <input value={a} maxLength={300} placeholder={`Answer ${j + 1}`} aria-label={`Answer ${j + 1} of question ${i + 1}`} onChange={(e) => set(i, { ...q, a: q.a.map((x, k) => (k === j ? e.target.value : x)) })} />
                {q.ok === j && <small>right answer</small>}
                {q.a.length > 2 && <button type="button" className="ib" aria-label={`Remove answer ${j + 1} of question ${i + 1}`} onClick={() => set(i, { ...q, a: q.a.filter((_, k) => k !== j), ok: q.ok === j ? 0 : (q.ok ?? 0) > j ? (q.ok ?? 0) - 1 : q.ok })}><X size={16} aria-hidden /></button>}
              </div>
            ))}
            {q.a.length < 8 && <button type="button" className="txt" onClick={() => set(i, { ...q, a: [...q.a, ""] })}><Plus size={16} aria-hidden /> Add an answer</button>}
          </li>
        ))}
      </ol>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => change({ quiz: [...quiz, { q: "", a: ["", ""], ok: 0 }] })}><Plus /> Add a question</Button>
      <div className="f max-w-[280px]"><label htmlFor="d-pass">Right answers needed to pass, in %</label><NumberBox id="d-pass" value={passMark} min={0} max={100} onChange={(n) => onPass(n ?? 0)} /><small>The same for every quiz of this course.</small></div>
    </>
  );
}

export function WorkBox({ lesson, change }: { lesson: Lesson; change: Change }) {
  const w = lesson.work, set = (p: Partial<Lesson["work"]>) => change({ work: { ...w, ...p } });
  return (
    <>
      <div className="f"><label htmlFor="w-ask">What must the member photograph?</label><textarea id="w-ask" rows={4} maxLength={2000} value={w.ask} onChange={(e) => set({ ask: e.target.value })} /></div>
      <div className="three max-w-[420px]">
        <div className="f"><label htmlFor="w-photos">Photos, at most</label><NumberBox id="w-photos" value={w.photos} min={1} max={10} onChange={(n) => set({ photos: n ?? 1 })} /></div>
        <div className="f"><label htmlFor="w-days">Answer within days</label><NumberBox id="w-days" value={w.days} min={1} max={60} onChange={(n) => set({ days: n ?? 1 })} /></div>
      </div>
      <SwitchRow label="Members of the course see each other's pictures" hint={w.wall ? "Only members who sent their own picture see the others." : "Off: only the teacher sees them."} on={w.wall} onChange={(wall) => set({ wall })} />
      <section className="cpg grid gap-4 rounded-xl border border-border p-5" aria-label="The member sees"><h3 className="font-semibold">The member sees</h3><LessonHomework lessonId={lesson.id} work={w} sent={[]} wall={null} still /></section>
    </>
  );
}

export function FilesBox({ files, onAdd, onRemove }: { files: Lesson["files"]; onAdd: (f: Lesson["files"][number]) => void; onRemove: (path: string) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const add = async (list: File[]) => {
    setBusy(true);
    for (const f of list) {
      try { onAdd(await uploadCourseFile(f)); } catch (e) { toast({ title: "The file was not added", description: courseErrorText(e), variant: "destructive" }); }
    }
    setBusy(false);
  };
  return (
    <div className="files">
      <h3>Files to download</h3>
      {files.map((f) => <span key={f.path}><FileText size={16} aria-hidden /> {f.name} <small>{sizeText(f.size)}</small> <button type="button" className="ib" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.path)}><X size={16} aria-hidden /></button></span>)}
      <button type="button" className="txt" disabled={busy} onClick={() => pick.current?.click()}>{busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Upload size={16} aria-hidden />} {busy ? "Uploading" : "Add a file"}</button>
      <small>PDF, ZIP or a picture, up to 10 MB.</small>
      <input ref={pick} type="file" multiple accept=".pdf,.zip,.jpg,.jpeg,.png,.webp" className="hidden" data-testid="lesson-file" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void add(f); }} />
    </div>
  );
}

function Lines({ title, name, lines, onChange }: { title: string; name: string; lines: string[]; onChange: (l: string[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const add = (at = lines.length) => { onChange([...lines.slice(0, at), "", ...lines.slice(at)]); window.setTimeout(() => box.current?.querySelectorAll<HTMLInputElement>("li input")[at]?.focus(), 30); };
  return (
    <div className="lines" ref={box}>
      <h3>{title}</h3>
      <ul>{lines.map((v, i) => (
        <li key={i}><Check size={18} aria-hidden />
          <input value={v} maxLength={200} aria-label={`${title}, line ${i + 1}`} onChange={(e) => onChange(lines.map((x, k) => (k === i ? e.target.value : x)))}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(i + 1); } if (e.key === "Backspace" && !v) { e.preventDefault(); onChange(lines.filter((_, k) => k !== i)); } }} />
          <button type="button" className="ib" aria-label={`Remove line ${i + 1}: ${name}`} onClick={() => onChange(lines.filter((_, k) => k !== i))}><X size={16} aria-hidden /></button>
        </li>
      ))}</ul>
      {lines.length < 20 && <button type="button" className="txt" onClick={() => add()}><Plus size={16} aria-hidden /> Add a line</button>}
    </div>
  );
}
export function LearnAndNeed({ course, change }: { course: CourseInfo; change: (p: Partial<CourseInfo>) => void }) {
  return (
    <div className="two-c">
      <Lines title="What you will learn" name="learn" lines={course.learn} onChange={(learn) => change({ learn })} />
      <Lines title="What you need" name="need" lines={course.needs} onChange={(needs) => change({ needs })} />
    </div>
  );
}
