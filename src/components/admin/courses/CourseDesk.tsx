/** Admin → Courses, the box at the side: quick changes, the members, where they stop, and homework to answer. */
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, ExternalLink, Loader2, Pencil, Tag as TagIcon, Undo2, X } from "lucide-react";
import { Link } from "react-router-dom";
import { downloadCsv, toCsv } from "@/lib/marketplace/csv";
import MemberName from "@/components/MemberName";
import { useCourseLabels } from "@/components/course/CourseLabels";
import { useSigned } from "@/components/course/LessonParts";
import { NumberBox, ShownNumbers } from "@/components/course/studio/fields";
import ArticleImg from "@/components/journal/ArticleImg";
import { toLocal } from "@/components/journal/studio/PublishDialog";
import { versionTime } from "@/components/journal/studio/VersionList";
import { Button } from "@/components/ui/button";
import { DateBox } from "@/components/ui/date-box";
import { toast } from "@/hooks/core/use-toast";
import { answerHomework, courseDesk, courseErrorText, type AdminCourse, type CourseChange, type CourseDesk as Desk, type DeskHomework } from "@/lib/courses/api";
import { biggestDrop, daysAgo, nameOf, stateOf, STATE_WORDS, statusRow, type CourseState } from "@/lib/courses/adminList";

export type DeskTab = "quick" | "people" | "stops" | "work";
type ChangeFn = (rows: CourseChange[], text: string) => void;
const TONE: Record<CourseState, string> = { published: "ok", planned: "info", draft: "warn", archived: "" };
export function StateTag({ c }: { c: AdminCourse }) {
  const s = stateOf(c);
  return <span className={`tag ${TONE[s]}`}>{s === "planned" && c.publish_at ? `Goes live ${versionTime(c.publish_at)}` : STATE_WORDS[s]}</span>;
}

function Quick({ c, onChange, onStatus, onLabels }: { c: AdminCourse; onChange: ChangeFn; onStatus: (to: CourseState) => void; onLabels: () => void }) {
  const { data: labels = [] } = useCourseLabels();
  const state = stateOf(c), first = { students: c.students, rating: c.rating, count: c.rating_count };
  const [price, setPrice] = useState<number | null>(c.is_free ? 0 : c.price);
  const [shown, setShown] = useState(first);
  const [when, setWhen] = useState("");
  // an Undo or another person's change comes in from outside
  useEffect(() => setPrice(c.is_free ? 0 : c.price), [c.is_free, c.price]);
  useEffect(() => setShown({ students: c.students, rating: c.rating, count: c.rating_count }), [c.students, c.rating, c.rating_count]);
  /** Day, hour and minutes are chosen one after another: saved once, when the calendar closes. */
  const setTimer = () => {
    const at = when ? new Date(when) : null;
    setWhen("");
    if (!at || (c.publish_at && at.getTime() === Date.parse(c.publish_at))) return;
    if (at.getTime() <= Date.now()) { toast({ title: "That time is over", description: "Choose a later one." }); return; }
    onChange([statusRow(c, "planned", at.toISOString())], `Goes live ${versionTime(at.toISOString())}`);
  };
  const all = [...labels, ...c.labels.filter((n) => !labels.some((l) => l.name === n)).map((name) => ({ name, colour: "#64748b" }))];
  return (
    <>
      <div className="f"><label htmlFor="q-state">On the site</label>
        <select id="q-state" value={state} onChange={(e) => onStatus(e.target.value as CourseState)}>{(Object.keys(STATE_WORDS) as CourseState[]).map((s) => <option key={s} value={s}>{STATE_WORDS[s]}</option>)}</select>
        {state === "planned" && c.publish_at && (
          <DateBox boxed type="datetime-local" step={300} aria-label="Goes live on" min={toLocal(new Date())} value={when || toLocal(new Date(c.publish_at))} required
            onChange={(e) => setWhen(e.target.value)} onBlur={setTimer} />
        )}
      </div>
      <div className="f"><label htmlFor="q-price">Price in $</label>
        <NumberBox id="q-price" value={price} step={0.01} onChange={setPrice} onLeave={() => { const n = price ?? 0; if (n !== (c.is_free ? 0 : c.price)) onChange([{ id: c.id, price: n }], n ? `The price is $${n}` : "The course is free"); }} />
        <small>{!c.is_free && c.price_now < (c.price ?? 0) ? `Offer price now: $${c.price_now}. ` : ""}0 is free. Members who are enrolled keep the course.</small>
      </div>
      <div className="f"><span className="lb">Labels on the picture</span>
        <div className="pills">{all.map((l) => { const on = c.labels.includes(l.name); return <button key={l.name} type="button" aria-pressed={on} style={{ "--c": l.colour } as CSSProperties} onClick={() => onChange([{ id: c.id, labels: on ? c.labels.filter((x) => x !== l.name) : [...c.labels, l.name] }], on ? `“${l.name}” is off` : `“${l.name}” is on the picture`)}>{l.name}</button>; })}</div>
        <button type="button" className="txt" onClick={onLabels}><TagIcon size={16} aria-hidden /> Change the labels</button>
      </div>
      <ShownNumbers {...shown} onChange={(p) => setShown((s) => ({ ...s, ...p }))}
        onLeave={() => { if (shown.students !== first.students || shown.rating !== first.rating || shown.count !== first.count) onChange([{ id: c.id, students: shown.students, rating: shown.rating, rating_count: shown.count }], "The numbers are changed"); }}
        hint={`Typed by you, as today. Really enrolled: ${c.joined.toLocaleString()}.`} />
    </>
  );
}

const day = (at: string | null) => (at ? new Date(at).toLocaleDateString("en-CA") : "");

function People({ c, desk }: { c: AdminCourse; desk: Desk }) {
  const [most, setMost] = useState(50);
  if (!desk.people.length) return <p className="soft">Nobody is enrolled yet.</p>;
  return (
    <>
      <p className="soft">{desk.people.length.toLocaleString()} enrolled, {desk.people.filter((p) => p.percent >= 100).length.toLocaleString()} finished. Newest first.</p>
      <ul className="people">
        {desk.people.slice(0, most).map((p) => (
          <li key={p.id}>
            <i aria-hidden>{(p.name ?? "Member").split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}</i>
            <span><b><MemberName userId={p.id} name={p.name ?? "Member"} /></b><small>{p.certificate ? "Has the certificate" : p.lesson ? `Finished “${p.lesson}”` : "Not started"}{p.last ? `, ${daysAgo(p.last)}` : `, joined ${daysAgo(p.joined)}`}</small><i className="bar"><i style={{ width: `${p.percent}%` }} /></i></span>
            <b>{p.percent}%</b>
          </li>
        ))}
      </ul>
      {desk.people.length > most && <Button type="button" variant="outline" onClick={() => setMost((n) => n + 100)}>Show more</Button>}
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => void downloadCsv(`${nameOf(c)} members.csv`, toCsv(["Name", "Joined", "Finished %", "Last lesson finished", "Last day", "Certificate"], desk.people.map((p) => [p.name, day(p.joined), p.percent, p.lesson, day(p.last), p.certificate ? "yes" : ""])))}><Download /> Download the list</Button>
    </>
  );
}

function Stops({ desk }: { desk: Desk }) {
  const joined = desk.people.length, low = biggestDrop([{ count: joined }, ...desk.stops]);
  if (!joined || !desk.stops.some((s) => s.count)) return <p className="soft">This shows when members have finished their first lesson.</p>;
  return (
    <>
      <p className="soft">Members who finished each lesson, of {joined.toLocaleString()}. The biggest step down is in yellow: improve that lesson first.</p>
      <ul className="stops">{desk.stops.map((s, i) => <li key={i}><span>{s.title || "Lesson without a name"}</span><b>{s.count.toLocaleString()}</b><i className="bar"><i className={low === i + 1 ? "low" : undefined} style={{ width: `${(100 * s.count) / joined}%` }} /></i></li>)}</ul>
    </>
  );
}

function Work({ h, onDone }: { h: DeskHomework; onDone: () => void }) {
  const urls = useSigned(h.photos), [text, setText] = useState(""), [busy, setBusy] = useState<"yes" | "again" | null>(null);
  const first = (h.name ?? "the member").split(/\s+/)[0];
  const send = async (yes: boolean) => {
    if (!yes && !text.trim()) { toast({ title: `Write to ${first} what to change`, description: "Then ask for another picture." }); return; }
    setBusy(yes ? "yes" : "again");
    try {
      await answerHomework(h.id, yes, text.trim());
      toast({ title: yes ? "Accepted" : `${first} is asked for another picture`, description: "The member gets your answer." });
      onDone();
    } catch (e) { setBusy(null); toast({ title: "Not sent", description: courseErrorText(e), variant: "destructive" }); }
  };
  return (
    <li>
      <div className="shots">{h.photos.map((p, i) => <a key={p} href={urls[p]} target="_blank" rel="noopener noreferrer" aria-label={`Open picture ${i + 1} of ${h.name ?? "the member"}`}>{urls[p] && <ArticleImg src={urls[p]} alt="" />}</a>)}</div>
      <b><MemberName userId={h.user_id} name={h.name ?? "Member"} /></b>
      <small>{h.lesson}, {daysAgo(h.at)}</small>
      {h.note && <p className="whitespace-pre-line">{h.note}</p>}
      <textarea rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Your answer to ${first}`} aria-label={`Your answer to ${h.name ?? "the member"}`} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" className="h-9" disabled={busy !== null} onClick={() => void send(true)}>{busy === "yes" ? <Loader2 className="animate-spin" /> : <Check />} Accept</Button>
        <Button type="button" size="sm" variant="outline" className="h-9" disabled={busy !== null} onClick={() => void send(false)}>{busy === "again" ? <Loader2 className="animate-spin" /> : <Undo2 />} Ask for another</Button>
      </div>
    </li>
  );
}

export default function CourseDesk({ c, tab, onTab, onClose, onChange, onStatus, onLabels, onAnswered }: {
  c: AdminCourse; tab: DeskTab; onTab: (t: DeskTab) => void; onClose?: () => void; onChange: ChangeFn; onStatus: (to: CourseState) => void; onLabels: () => void; onAnswered: () => void;
}) {
  const client = useQueryClient(), key = useMemo(() => ["course-desk", c.id], [c.id]);
  const { data: desk, isError, refetch } = useQuery({ queryKey: key, queryFn: () => courseDesk(c.id), enabled: tab !== "quick", staleTime: 30_000 });
  const answered = (id: string) => { client.setQueryData<Desk>(key, (d) => d && { ...d, homework: d.homework.filter((h) => h.id !== id) }); void client.invalidateQueries({ queryKey: key }); onAnswered(); };
  return (
    <div className="desk">
      <header>
        <div><b>{nameOf(c)}</b><span className="tags items-center"><StateTag c={c} /> <small>changed {daysAgo(c.updated_at)}</small></span></div>
        {onClose && <button type="button" className="ib" aria-label="Close" title="Close" onClick={onClose}><X size={18} aria-hidden /></button>}
      </header>
      <div className="tabs" role="group" aria-label="Parts of the course">
        {([["quick", "Quick"], ["people", "Members"], ["stops", "Lessons"], ["work", "Homework"]] as const).map(([k, w]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => onTab(k)}>{w}{k === "work" && c.waiting > 0 && <> <i>{c.waiting}</i></>}</button>)}
      </div>
      <div className="in">
        {tab === "quick" ? <Quick key={c.id} c={c} onChange={onChange} onStatus={onStatus} onLabels={onLabels} />
          : isError ? <p className="soft">This could not be loaded. <button type="button" className="txt" onClick={() => void refetch()}>Try again</button></p>
          : !desk ? <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />
          : tab === "people" ? <People c={c} desk={desk} />
          : tab === "stops" ? <Stops desk={desk} />
          : desk.homework.length ? <ul className="works">{desk.homework.map((h) => <Work key={h.id} h={h} onDone={() => answered(h.id)} />)}</ul>
          : <p className="soft">No homework is waiting.</p>}
      </div>
      <footer>
        <Button asChild size="sm" className="h-9"><Link to={`/courses/edit/${c.id}`}><Pencil /> Open the editor</Link></Button>
        {c.status === "published" && <Button asChild size="sm" variant="outline" className="h-9"><a href={`/courses/${c.slug}`} target="_blank" rel="noopener noreferrer"><ExternalLink /> Open on the site</a></Button>}
      </footer>
    </div>
  );
}
