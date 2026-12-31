/** The right side of the course editor: this lesson, and Details, Access, Google and Checks of the course. */
import { useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import ProfileTypeaheadPicker from "@/components/admin/ProfileTypeaheadPicker";
import { useCourseLabels } from "@/components/course/CourseLabels";
import { Field, NumberBox, Pick, ShownNumbers, SwitchRow } from "@/components/course/studio/fields";
import { CheckList } from "@/components/journal/studio/DetailsPanel";
import MemberName from "@/components/MemberName";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { DateBox } from "@/components/ui/date-box";
import { SITE_HOST } from "@/lib/env";
import { CATEGORIES, googleText, indiaDay, LANGUAGES, LEVELS, type Check, type CourseDoc, type CourseInfo, type Lesson } from "@/lib/courses/course";

const TABS = [["details", "Details"], ["access", "Access"], ["google", "Google"], ["checks", "Checks"]] as const;
type Tab = (typeof TABS)[number][0];
const same = (l: readonly string[], now: string) => (now && !l.includes(now) ? [now, ...l] : [...l]).map((x) => [x, x] as const);
const NEW = "\u0000new";

function Category({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [own, setOwn] = useState(false);
  if (own) return <Field label="Category" hint="A new category for the filter on the Courses page.">{(id) => <input id={id} autoFocus maxLength={60} defaultValue="" placeholder="Name of the category" onChange={(e) => { if (e.target.value.trim()) onChange(e.target.value.trim()); }} onBlur={() => setOwn(false)} onKeyDown={(e) => { if (e.key === "Enter") setOwn(false); }} />}</Field>;
  return <Pick label="Category" value={value} options={[...same(CATEGORIES, value), [NEW, "New category…"]]} onChange={(v) => (v === NEW ? setOwn(true) : onChange(v))} />;
}

function Details({ c, change }: { c: CourseInfo; change: (p: Partial<CourseInfo>) => void }) {
  const { data: labels = [] } = useCourseLabels();
  const all = [...labels, ...c.labels.filter((n) => !labels.some((l) => l.name === n)).map((name) => ({ name, colour: "#64748b" }))];
  return (
    <>
      <Category value={c.category} onChange={(category) => change({ category })} />
      <Pick label="Level" value={c.difficulty} options={same(LEVELS, c.difficulty)} onChange={(difficulty) => change({ difficulty })} />
      <Pick label="Language" value={c.language} options={same(LANGUAGES, c.language)} onChange={(language) => change({ language })} />
      {/* No price in the iPhone app (App Store 3.1.1: nothing is sold there); a course keeps the price it has. */}
      {!isNativeIOSApp() && <SwitchRow label="Free course" on={c.is_free} onChange={(is_free) => change({ is_free })} />}
      {!isNativeIOSApp() && !c.is_free && (
        <>
          <Field label="Price in $" hint="Members pay from their Wallet.">{(id) => <NumberBox id={id} value={c.price || null} step={0.01} onChange={(n) => change({ price: n ?? 0 })} />}</Field>
          <SwitchRow label="Offer price" on={c.sale_price !== null} onChange={(on) => change(on ? { sale_price: Math.max(1, Math.round(c.price * 0.6)), sale_until: c.sale_until } : { sale_price: null, sale_until: "" })} />
          {c.sale_price !== null && (
            <>
              <div className="three">
                <Field label="Offer in $">{(id) => <NumberBox id={id} value={c.sale_price || null} step={0.01} onChange={(n) => change({ sale_price: n ?? 0 })} />}</Field>
                <Field label="Last day">{(id) => <DateBox id={id} type="date" boxed min={indiaDay()} value={c.sale_until} onChange={(e) => change({ sale_until: e.target.value })} />}</Field>
              </div>
              {c.sale_price >= c.price && <small className="over">The offer must be lower than the price.</small>}
            </>
          )}
        </>
      )}
      <div className="f">
        <span className="lb">Labels on the picture</span>
        <div className="pills">{all.map((l) => { const on = c.labels.includes(l.name); return <button key={l.name} type="button" aria-pressed={on} style={{ "--c": l.colour } as CSSProperties} onClick={() => change({ labels: on ? c.labels.filter((x) => x !== l.name) : [...c.labels, l.name] })}>{l.name}</button>; })}</div>
      </div>
      <ShownNumbers students={c.admin_students} rating={c.admin_rating} count={c.admin_rating_count}
        onChange={(p) => change({ ...(p.students !== undefined && { admin_students: p.students }), ...(p.rating !== undefined && { admin_rating: p.rating }), ...(p.count !== undefined && { admin_rating_count: p.count }) })} />
      <SwitchRow label="Students can write reviews" on={c.reviews_enabled} onChange={(reviews_enabled) => change({ reviews_enabled })} />
    </>
  );
}

function Access({ doc, change, edit, canSearch }: { doc: CourseDoc; change: (p: Partial<CourseInfo>) => void; edit: (fn: (d: CourseDoc) => CourseDoc) => void; canSearch: boolean }) {
  const c = doc.course;
  const [turn, setTurn] = useState(0);
  return (
    <>
      <Pick label="Who can join" value={c.who} options={[["everyone", "Everyone"], ["premium", "Premium members"], ["selected", "Selected members"]]} onChange={(who) => change({ who })} />
      {c.who === "selected" && (
        <div className="f">
          {doc.allowed.length > 0 && (
            <ul className="grid gap-1.5">
              {doc.allowed.map((m) => <li key={m.id} className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-1"><span className="min-w-0 truncate"><MemberName userId={m.id} name={m.name} /></span><button type="button" className="ib" aria-label={`Remove ${m.name}`} onClick={() => edit((d) => ({ ...d, allowed: d.allowed.filter((x) => x.id !== m.id) }))}><X size={16} aria-hidden /></button></li>)}
            </ul>
          )}
          {canSearch ? <ProfileTypeaheadPicker key={turn} value={null} label="Add a member" hint="Members you take out keep a course they have already joined."
            onChange={(p) => { if (!p) return; edit((d) => (d.allowed.some((x) => x.id === p.id) ? d : { ...d, allowed: [...d.allowed, { id: p.id, name: p.full_name ?? "Member" }] })); setTurn((n) => n + 1); }} />
            : <small>An admin chooses the members.</small>}
        </div>
      )}
      <SwitchRow label="Lessons open in order" hint="The next lesson opens when the one before is finished." on={c.in_order} onChange={(in_order) => change({ in_order })} />
      <Pick label="New lessons open" hint="Counted from the day a member joins." value={c.drip} options={[["none", "All at once"], ["module_week", "One module a week"], ["lesson_day", "One lesson a day"]]} onChange={(drip) => change({ drip })} />
      <SwitchRow label="Certificate at the end" hint={c.certificate ? `All lessons finished, quiz ${c.pass_mark}% or better, homework accepted.` : undefined} on={c.certificate} onChange={(certificate) => change({ certificate })} />
    </>
  );
}

function Google({ c, address, live, change }: { c: CourseInfo; address: string; live: boolean; change: (p: Partial<CourseInfo>) => void }) {
  const title = c.seo_title.trim() || c.title.trim(), text = googleText(c), cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return (
    <>
      <Field label="Address" hint={live ? "Fixed after publishing, so shared links keep working." : `${SITE_HOST}/courses/${address}`}>{(id) => (
        <input id={id} value={c.slug} placeholder={address} disabled={live} onChange={(e) => change({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").slice(0, 100) })} onBlur={() => change({ slug: c.slug.replace(/^-+|-+$/g, "") })} />
      )}</Field>
      <Field label="Title" hint={<span className={title.length > 60 ? "over" : undefined}>{title.length} of 60 letters</span>}>{(id) => <input id={id} value={c.seo_title} maxLength={120} placeholder={c.title.trim() || "The name of the course"} onChange={(e) => change({ seo_title: e.target.value })} />}</Field>
      <Field label="Text" hint={<span className={text.length > 155 ? "over" : undefined}>{text.length} of 155 letters</span>}>{(id) => <textarea id={id} rows={3} value={c.seo_text} maxLength={320} placeholder={c.description.trim() || "The summary of the course"} onChange={(e) => change({ seo_text: e.target.value })} />}</Field>
      <div className="goo"><small>{SITE_HOST} › courses</small><b>{cut(title || "New course", 60)}</b><p className="soft">{cut(text, 155)}</p></div>
    </>
  );
}

export default function SettingsPanel({ doc, lesson, checks, address, live, canSearch, change, changeLesson, edit }: {
  doc: CourseDoc; lesson: Lesson | null; checks: Check[]; address: string; live: boolean; canSearch: boolean;
  change: (p: Partial<CourseInfo>) => void; changeLesson: (p: Partial<Lesson>) => void; edit: (fn: (d: CourseDoc) => CourseDoc) => void;
}) {
  const [tab, setTab] = useState<Tab>("details");
  const open = checks.filter((c) => !c.ok).length;
  return (
    <aside className="pan" aria-label="Settings">
      {lesson && (
        <section className="les" aria-label="This lesson">
          <h3>This lesson</h3>
          <div className="max-w-[160px]"><Field label="Minutes">{(id) => <NumberBox key={lesson.id} id={id} value={lesson.minutes} min={1} max={6000} onChange={(minutes) => changeLesson({ minutes })} />}</Field></div>
          <SwitchRow label="Free sample" hint="Visitors can open it without joining." on={lesson.free_sample} onChange={(free_sample) => changeLesson({ free_sample })} />
        </section>
      )}
      <div className="tabs" role="group" aria-label="Settings of the course">{TABS.map(([k, w]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{w}{k === "checks" && open > 0 && <> <i>{open}</i></>}</button>)}</div>
      <div className="in">
        {tab === "details" && <Details c={doc.course} change={change} />}
        {tab === "access" && <Access doc={doc} change={change} edit={edit} canSearch={canSearch} />}
        {tab === "google" && <Google c={doc.course} address={address} live={live} change={change} />}
        {tab === "checks" && <CheckList checks={checks} />}
      </div>
    </aside>
  );
}
