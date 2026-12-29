/**
 * ONE COURSE BEING WRITTEN — the whole course as one document, and when it is saved. The same rules as an article
 * (components/journal/studio/useArticleDraft):
 *
 *   a draft          saves itself to the site a moment after typing stops (once it has a name)
 *   a live course    changes on the site only when the person presses Update; its publish date never moves
 *   a set time       stays a draft until the site's own timer publishes it (SQL course_publish_due)
 *   two people       a save never goes over somebody else's newer one: it stops and asks which to keep
 *   always           a copy stays on this device until the site has it
 *
 * Course, modules, lessons and quiz go to the site in ONE step (course_save): all of it is saved or nothing is.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { slugFrom, type SaveState } from "@/components/journal/studio/useArticleDraft";
import { supabase } from "@/integrations/supabase/client";
import { courseErrorText, courseForEditor, saveCourse, shareCourseDraft, type EditorCourse } from "@/lib/courses/api";
import { emptyDoc, readDoc, type CourseDoc, type CourseInfo, type CourseStatus, type Lesson } from "@/lib/courses/course";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";

const AUTOSAVE_MS = 2500;
interface DeviceCopy { at: number; doc: CourseDoc }
const copyKey = (id: string | null) => `course-copy:${id ?? "new"}`;
function readCopy(id: string | null): DeviceCopy | null {
  try {
    const raw = localStorage.getItem(copyKey(id)), c = raw ? (JSON.parse(raw) as DeviceCopy) : null;
    return c && typeof c.at === "number" && Array.isArray(c.doc?.modules) ? { at: c.at, doc: readDoc(c.doc) } : null;
  } catch { return null; }
}
function writeCopy(id: string | null, doc: CourseDoc | null) {
  try {
    if (doc) localStorage.setItem(copyKey(id), JSON.stringify({ at: Date.now(), doc } satisfies DeviceCopy)); else localStorage.removeItem(copyKey(id));
  } catch { /* storage full or blocked: the site copy still saves */ }
}
const same = (a: CourseDoc, b: CourseDoc) => JSON.stringify(a) === JSON.stringify(b);
/** A new course with nothing typed: its own module id differs every time, so compare what a person sees. */
const untouched = (d: CourseDoc) => !d.course.title.trim() && !d.course.about && !d.course.cover_image_url && d.modules.every((m) => !m.lessons.length);

export function useCourseDraft(routeId: string | undefined, allowed: boolean, onMade: (id: string) => void) {
  const startId = !routeId || routeId === "new" ? null : routeId;
  const idRef = useRef<string | null>(startId);
  const [doc, setDoc] = useState<CourseDoc>(emptyDoc);
  const [status, setStatus] = useState<CourseStatus>("draft");
  const [phase, setPhase] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<DeviceCopy | null>(null);
  const [clash, setClash] = useState<string | null>(null);
  const [publishAt, setPublishAt] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [everLive, setEverLive] = useState(false);
  const seen = useRef<string | null>(null);
  const publishAtRef = useRef<string | null>(null), tell = useRef(false);
  const now = useRef(doc), onSite = useRef(doc);
  const statusRef = useRef<CourseStatus>("draft");
  const suffix = useRef(Date.now().toString(36));
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const adopt = useCallback((d: CourseDoc) => { now.current = d; setDoc(d); }, []);
  const adoptStatus = useCallback((s: CourseStatus) => { statusRef.current = s; setStatus(s); }, []);
  const adoptTime = useCallback((at: string | null) => { publishAtRef.current = at; setPublishAt(at); }, []);
  const address = useCallback((d: CourseDoc = now.current) => d.course.slug || `${slugFrom(d.course.title) || "course"}-${suffix.current}`, []);

  const adoptRow = useCallback((r: EditorCourse & Record<string, unknown>): CourseDoc => {
    const d = readDoc(r);
    const auto = r.status === "draft" ? /^(.*)-([a-z0-9]{6,12})$/.exec(d.course.slug) : null;
    if (auto && auto[1] === (slugFrom(d.course.title) || "course")) { suffix.current = auto[2]; d.course.slug = ""; }
    onSite.current = d;
    seen.current = r.updated_at;
    tell.current = r.tell_members;
    adopt(d);
    adoptStatus(r.status);
    adoptTime(r.publish_at);
    setPreviewToken(r.preview_token);
    setEverLive(!!r.published_at);
    setSavedAt(new Date(r.updated_at));
    return d;
  }, [adopt, adoptStatus, adoptTime]);

  useEffect(() => {
    if (!allowed) return;
    // A step Back (the crop box) tells the router the address our first save gave: that course is open here already.
    if (startId && startId === idRef.current && seen.current) return;
    let live = true;
    void (async () => {
      if (!startId) {
        const c = readCopy(null);
        if (c && !untouched(c.doc)) setCopy(c);
        setPhase("ready");
        return;
      }
      try {
        const r = await courseForEditor(startId);
        if (!live) return;
        if (!r) { setPhase("missing"); return; }
        const d = adoptRow(r), c = readCopy(startId);
        if (c && c.at > Date.parse(r.updated_at) && !same(c.doc, d)) setCopy(c); else writeCopy(startId, null);
        setPhase("ready");
      } catch (e) { if (live) setPhase((e as { code?: string }).code === "42501" || (e as { code?: string }).code === "22P02" ? "missing" : "error"); }
    })();
    return () => { live = false; };
  }, [startId, allowed, adoptRow]);

  /** Saves run one after another, so two quick saves of a new course can never make two courses. */
  const save = useCallback((to?: CourseStatus): Promise<boolean> => {
    const fail = (m: string) => { setSaveState("error"); setError(m); return false; };
    const run = async (): Promise<boolean> => {
      const d = now.current, target = to ?? statusRef.current, isNew = idRef.current === null, slug = address(d);
      setSaveState("saving");
      setError(null);
      const r = await saveCourse({ id: idRef.current, seen: seen.current, doc: d, slug, to: target, publishAt: target === "draft" ? publishAtRef.current : null, tell: tell.current });
      if ("clash" in r) { setClash(r.clash); setSaveState("dirty"); return false; }
      idRef.current = r.id;
      seen.current = r.updated_at;
      if (isNew) { writeCopy(null, null); onMade(r.id); }
      if (window.location.pathname === "/courses/new") {
        // Reload opens this course. Not a router move: that would rebuild the page and lose the caret.
        window.history.replaceState(window.history.state, "", `/courses/edit/${r.id}`);
      }
      adoptStatus(r.status);
      adoptTime(r.publish_at);
      if (r.published_at) setEverLive(true);
      if (r.status === "published") setPreviewToken(null);
      // Publishing fixes the address.
      const fixed = r.status === "published" && !d.course.slug ? { ...d, course: { ...d.course, slug: r.slug } } : d;
      if (fixed !== d) adopt({ ...now.current, course: { ...now.current.course, slug: r.slug } });
      onSite.current = fixed;
      const clean = same(now.current, fixed);
      if (clean) writeCopy(idRef.current, null);
      setSavedAt(new Date());
      setSaveState(clean ? "saved" : "dirty");
      return true;
    };
    const next = queue.current.then(run).catch((e: unknown) => fail(courseErrorText(e)));
    queue.current = next;
    return next;
  }, [address, adopt, adoptStatus, adoptTime, onMade]);

  /** Every change goes through here, on top of the newest course, so an upload that ends late cannot undo typing. */
  const edit = useCallback((fn: (d: CourseDoc) => CourseDoc) => {
    const d = fn(now.current);
    if (d === now.current || same(d, now.current)) return;
    adopt(d);
    setSaveState("dirty");
  }, [adopt]);
  const change = useCallback((p: Partial<CourseInfo>) => edit((d) => ({ ...d, course: { ...d.course, ...p } })), [edit]);
  const changeLesson = useCallback((id: string, p: Partial<Lesson>) => edit((d) => ({ ...d, modules: d.modules.map((m) => (m.lessons.some((l) => l.id === id) ? { ...m, lessons: m.lessons.map((l) => (l.id === id ? { ...l, ...p } : l)) } : m)) })), [edit]);

  const named = !!doc.course.title.trim();
  useEffect(() => {
    if (saveState !== "dirty") return;
    const keep = window.setTimeout(() => writeCopy(idRef.current, now.current), 600);
    const auto = statusRef.current === "draft" && named && !clash ? window.setTimeout(() => void save(), AUTOSAVE_MS) : undefined;
    return () => { window.clearTimeout(keep); window.clearTimeout(auto); };
  }, [doc, named, saveState, save, clash]);

  const unsaved = saveState === "dirty" || saveState === "saving" || saveState === "error";
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { writeCopy(idRef.current, now.current); e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  // Is somebody else saving the same course? Looked at when the page comes back into view and once a minute.
  const look = useCallback(async () => {
    if (document.hidden || !idRef.current || !seen.current) return;
    const before = seen.current;
    const { data } = await supabase.from("courses").select("updated_at").eq("id", idRef.current).maybeSingle();
    await queue.current; // a save of ours may be on its way
    if (data && Date.parse(data.updated_at) !== Date.parse(before) && seen.current === before) setClash(data.updated_at);
  }, []);
  useVisibilityInterval(() => void look(), phase === "ready" ? 60_000 : null, { runOnVisible: true });
  useEffect(() => {
    if (phase !== "ready") return;
    const onFocus = () => void look();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [phase, look]);

  /** Drop what is on this page and open the newer version. */
  const takeTheirs = useCallback(async (): Promise<CourseDoc | null> => {
    const r = await courseForEditor(idRef.current as string).catch(() => null);
    if (!r) return null;
    writeCopy(idRef.current, now.current); // what was here stays on this device
    setClash(null);
    setSaveState("idle");
    return adoptRow(r);
  }, [adoptRow]);
  /** Save this page over it. The other version stays under "Earlier versions". */
  const keepMine = useCallback(() => { seen.current = clash; setClash(null); return save(); }, [clash, save]);

  /** Publish now, or by itself at a set time (null stops the timer). `tellAll`: tell every member when it goes live. */
  const publish = useCallback((tellAll: boolean) => { tell.current = tellAll; return save("published"); }, [save]);
  const schedule = useCallback(async (at: Date | null, tellAll = false) => {
    const old = publishAtRef.current, oldTell = tell.current;
    tell.current = at ? tellAll : false;
    adoptTime(at ? at.toISOString() : null);
    const ok = await save("draft");
    if (!ok) { adoptTime(old); tell.current = oldTell; }
    return ok;
  }, [adoptTime, save]);

  /** A link that opens this draft for anyone who has it. `on: false` closes it. */
  const shareDraft = useCallback(async (on: boolean): Promise<string | null> => {
    if (!(await save())) return null;
    try {
      const token = await shareCourseDraft(idRef.current as string, on);
      setPreviewToken(token);
      return token;
    } catch (e) { setError(courseErrorText(e)); return null; }
  }, [save]);

  const courseId = useCallback(() => idRef.current, []);
  const restoreCopy = useCallback(() => {
    if (!copy) return null;
    adopt(copy.doc);
    setSaveState("dirty");
    setCopy(null);
    return copy.doc;
  }, [copy, adopt]);
  const dropCopy = useCallback(() => { writeCopy(idRef.current, null); setCopy(null); }, []);
  const keepCopy = useCallback(() => writeCopy(idRef.current, now.current), []);
  const isUnsaved = useCallback(() => !same(now.current, onSite.current) && !(idRef.current === null && untouched(now.current)), []);
  const willTell = useCallback(() => tell.current, []);

  return { doc, edit, change, changeLesson, address, status, phase, saveState, savedAt, error, unsaved, isUnsaved, save, copy, restoreCopy, dropCopy, keepCopy, clash, takeTheirs, keepMine, publishAt, publish, schedule, willTell, previewToken, shareDraft, courseId, everLive };
}
