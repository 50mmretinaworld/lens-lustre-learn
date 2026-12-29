/**
 * WRITE A COURSE — /courses/new and /courses/edit/:id (admins and content editors). Drawing approved 29 Dec 2026.
 *
 * One full-screen page, the same frame as the article editor: the parts of the course on the left, the open part in the
 * middle, its settings on the right. On a phone the three are one at a time, chosen below. Saving rules: useCourseDraft.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Check, Clock, CloudOff, Copy, ExternalLink, Eye, History, Link2, ListChecks, Loader2, Monitor, MoreVertical, PenLine, Settings2, Smartphone, Undo2 } from "lucide-react";
import ImageCropModal from "@/components/admin/ImageCropModal";
import { CoursePublish, CourseVersions, type CourseVersion } from "@/components/course/studio/CourseDialogs";
import CoursePreview from "@/components/course/studio/CoursePreview";
import { FilesBox, LearnAndNeed, LessonName, OldPicture, QuizBox, VideoBox, WorkBox } from "@/components/course/studio/LessonForm";
import Outline from "@/components/course/studio/Outline";
import SettingsPanel from "@/components/course/studio/SettingsPanel";
import { useCourseDraft } from "@/components/course/studio/useCourseDraft";
import RichEditor, { type RichEditorHandle } from "@/components/editor/RichEditor";
import { Centre, clock, GrowingText, useMayWrite, ViewButton } from "@/components/editor/studioParts";
import { useEditorPage } from "@/components/editor/useEditorPage";
import CoverBox from "@/components/journal/studio/CoverBox";
import { versionTime } from "@/components/journal/studio/VersionList";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ToastAction } from "@/components/ui/toast";
import { toast } from "@/hooks/core/use-toast";
import { acceptPhoto, uploadArticlePhoto } from "@/lib/articlePhotos";
import { copyCourse, courseErrorText } from "@/lib/courses/api";
import { courseChecks, type Lesson } from "@/lib/courses/course";
import { publicUrl } from "@/lib/publicUrl";
import { copyAddress } from "@/lib/share/shareActions";
import { cn } from "@/lib/utils";
import "@/styles/courses-admin.css";

type ViewMode = "write" | "computer" | "phone";
const inlinePhoto = (f: File) => uploadArticlePhoto(f, "inline");

export default function CourseEditor() {
  const { id, key, onMade } = useEditorPage();
  return <Studio key={key} routeId={id} onMade={onMade} />;
}

function Studio({ routeId, onMade }: { routeId: string | undefined; onMade: (id: string) => void }) {
  const navigate = useNavigate();
  const { isAdmin, may } = useMayWrite();
  const d = useCourseDraft(routeId, may === true, onMade);
  const { doc, change, changeLesson, edit, status, saveState, save } = d;
  const editor = useRef<RichEditorHandle>(null);
  const [at, setAt] = useState("page");
  /** Goes up when the text on screen is replaced from outside, so the text editor is built again with it. */
  const [round, setRound] = useState(0);
  const [view, setView] = useState<ViewMode>("write");
  const [sheet, setSheet] = useState<"" | "out" | "pan">("");
  const [publishing, setPublishing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [takingOff, setTakingOff] = useState(false);
  const [history, setHistory] = useState(false);
  const [version, setVersion] = useState<CourseVersion | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);

  const course = doc.course, live = status === "published", home = isAdmin ? "/admin/courses" : "/courses";
  const inModule = doc.modules.find((m) => m.lessons.some((l) => l.id === at));
  const lesson = inModule?.lessons.find((l) => l.id === at) ?? null, part = lesson?.id ?? "page";
  const checks = useMemo(() => courseChecks(doc), [doc]);
  const waiting = !live && d.publishAt !== null, saving = saveState === "saving", named = !!course.title.trim();

  const setText = useCallback((html: string) => { if (part === "page") change({ about: html }); else changeLesson(part, { content: html }); }, [part, change, changeLesson]);
  const setLesson = useCallback((p: Partial<Lesson>) => changeLesson(part, p), [part, changeLesson]);
  /** The editor reports text a moment late; take what is on screen before a save, a preview or another part. */
  const flush = useCallback(() => {
    const html = editor.current?.takeEdit();
    if (html !== null && html !== undefined) setText(html);
  }, [setText]);
  const saveNow = useCallback(async () => {
    flush();
    if (live) setPublishing(true);
    else if (await save()) toast({ title: "Draft saved" });
  }, [flush, live, save]);
  const open = useCallback((to: string) => { flush(); setAt(to); setSheet(""); }, [flush]);
  const rebuild = () => { setAt("page"); setRound((n) => n + 1); };

  useEffect(() => {
    if (may !== true) return;
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saveNow(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveNow, may]);

  const closeCrop = () => { if (crop) URL.revokeObjectURL(crop); setCrop(null); };
  const storeCover = async (f: File) => {
    closeCrop();
    setCoverBusy(true);
    const url = await uploadArticlePhoto(f, "course");
    if (url) change({ cover_image_url: url, cover_focus: "" });
    setCoverBusy(false);
  };

  const openOnSite = () => window.open(`/courses/${d.address()}`, "_blank", "noopener");
  const leave = async () => {
    flush();
    if (!d.isUnsaved()) return navigate(home);
    if (status === "draft" && named && (await save())) return navigate(home);
    setLeaving(true);
  };
  const publish = async (tell: boolean) => {
    flush();
    const was = live, ok = was ? await save() : await d.publish(tell);
    setPublishing(false);
    if (ok) toast({ title: was ? "The course is updated" : "The course is on the site", action: <ToastAction altText="Open the course" onClick={openOnSite}>Open</ToastAction> });
  };
  const publishLater = async (when: Date | null, tell = false) => {
    flush();
    const ok = await d.schedule(when, tell);
    setPublishing(false);
    if (ok) toast(when ? { title: `Goes live ${versionTime(when.toISOString())}`, description: "You can keep writing until then." } : { title: "The timer is stopped", description: "The course stays a draft." });
  };
  const takeOff = async () => { flush(); if (await save("draft")) toast({ title: "The course is off the site", description: "Members who joined it keep it." }); };
  const copyDraftLink = async () => {
    flush();
    const token = d.previewToken ?? (await d.shareDraft(true));
    if (!token) return;
    await copyAddress(publicUrl(`/courses/draft/${token}`));
    toast({ title: "Private link copied", description: "Anyone who has it can read this draft until you publish or close the link." });
  };
  const closeDraftLink = async () => { flush(); await d.shareDraft(false); toast({ title: "The private link no longer works" }); };
  const makeCopy = async () => {
    flush();
    const id = d.courseId();
    if (!id) return;
    if (d.isUnsaved()) {
      if (live) d.keepCopy(); // the copy is made of what is on the site; what was typed here is offered again
      else if (!(await save())) return;
    }
    try {
      const next = await copyCourse(id);
      toast({ title: "This is the copy", description: "It is a draft." });
      navigate(`/courses/edit/${next}`);
    } catch (e) { toast({ title: "No copy was made", description: courseErrorText(e), variant: "destructive" }); }
  };
  const bringBack = () => {
    if (!version) return;
    // the address of the course stays what it is
    edit((now) => ({ ...version.doc, course: { ...version.doc.course, slug: now.course.slug } }));
    rebuild();
    setVersion(null);
    setHistory(false);
    toast({ title: "The earlier version is back", description: live ? "Press Update to put it on the site." : undefined });
  };
  const show = (v: ViewMode) => { flush(); setView(v); setSheet(""); };

  if (may === null || (may && d.phase === "loading")) return <Centre><Loader2 className="h-6 w-6 animate-spin" aria-label="Loading" /></Centre>;
  if (!may) return <Centre><p>You don't have permission to edit courses.</p><Link to="/courses" className="text-sm text-primary underline">Back to Courses</Link></Centre>;
  if (d.phase === "missing") return <Centre><p>This course was not found.</p><Link to={home} className="text-sm text-primary underline">Back to courses</Link></Centre>;
  if (d.phase === "error") return <Centre><p>The course could not be loaded.</p><Button type="button" variant="outline" onClick={() => window.location.reload()}>Try again</Button></Centre>;

  const saveText = saving ? "Saving"
    : saveState === "error" ? "Not saved"
    : saveState === "dirty" ? (live ? "Changes not live yet" : status === "archived" ? "Changes not saved" : named ? "Saving soon" : "Add a name to save")
    : waiting && d.publishAt ? `Goes live ${versionTime(d.publishAt)}`
    : d.savedAt ? `Saved ${clock(d.savedAt)}` : "Nothing saved yet";
  /** The phone header has room for two or three words. */
  const saveShort = saving ? "Saving"
    : saveState === "error" ? "Not saved"
    : saveState === "dirty" ? (live ? "Not live yet" : named ? "Not saved yet" : "Add a name")
    : waiting ? "Timer set" : d.savedAt ? "Saved" : "Empty";
  const writing = view === "write" && !version, moduleName = inModule?.title.trim() || "Module";
  const before = lesson ? (
    <>
      <LessonName module={moduleName} lesson={lesson} change={setLesson} />
      {lesson.kind === "video" && <VideoBox key={lesson.id} lesson={lesson} change={setLesson} />}
      {lesson.image_url && <OldPicture url={lesson.image_url} onRemove={() => setLesson({ image_url: "" })} />}
    </>
  ) : (
    <>
      <CoverBox url={course.cover_image_url} focus={course.cover_focus} onFocus={(cover_focus) => change({ cover_focus })} busy={coverBusy} onPick={(f) => { if (acceptPhoto(f)) setCrop(URL.createObjectURL(f)); }} onRemove={() => change({ cover_image_url: "", cover_focus: "" })} />
      <GrowingText value={course.title} onChange={(title) => change({ title })} maxLength={200} placeholder="Name of the course" aria-label="Name of the course" className="big mb-4" />
      <GrowingText value={course.description} onChange={(description) => change({ description })} maxLength={500} placeholder="Say in one line what people can do after it" aria-label="Summary" className="sum mb-8" />
    </>
  );

  return (
    <main className={cn("crs flex h-[calc(100dvh-var(--banner-h,0px)-var(--safe-top))] flex-col overflow-hidden bg-background text-foreground", writing && sheet && `sheet-${sheet}`)} data-testid="course-studio" data-writing="">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-2 sm:px-4">
        <Button type="button" variant="ghost" size="icon" onClick={() => void leave()} aria-label="Back to courses" title="Back to courses"><ArrowLeft /></Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{course.title.trim() || "New course"}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
            <span className={cn("h-2 w-2 shrink-0 rounded-full", live ? "bg-green-600" : status === "archived" ? "bg-muted-foreground" : waiting ? "bg-primary" : "bg-amber-500")} />
            <span className="hidden shrink-0 sm:inline">{live ? "Published" : status === "archived" ? "Archived" : "Draft"}</span>
            {saving ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> : saveState === "error" ? <CloudOff className="h-3 w-3 shrink-0 text-destructive" /> : saveState !== "dirty" && d.savedAt ? (waiting ? <Clock className="h-3 w-3 shrink-0" /> : <Check className="h-3 w-3 shrink-0" />) : null}
            <span className={cn("truncate", saveState === "error" && "text-destructive")}><span className="sm:hidden">{saveShort}</span><span className="hidden sm:inline">{saveText}</span></span>
          </p>
        </div>
        <div className="hidden rounded-lg bg-muted p-1 md:flex" role="group" aria-label="View">
          <ViewButton icon={PenLine} label="Write" on={view === "write"} onClick={() => show("write")} />
          <ViewButton icon={Monitor} label="Computer" on={view === "computer"} onClick={() => show("computer")} />
          <ViewButton icon={Smartphone} label="Phone" on={view === "phone"} onClick={() => show("phone")} />
        </div>
        <Button type="button" variant="ghost" size="icon" className="md:hidden" onClick={() => show(view === "write" ? "phone" : "write")} aria-label={view === "write" ? "Preview" : "Back to writing"}>{view === "write" ? <Eye /> : <PenLine />}</Button>
        <Button type="button" size="sm" className="h-9" disabled={live && (saving || !d.unsaved)} onClick={() => { flush(); setPublishing(true); }}>{saving && live && <Loader2 className="animate-spin" />} {live ? "Update" : waiting ? "Timer" : "Publish"}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label="More"><MoreVertical /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {!live && <DropdownMenuItem disabled={!named} onSelect={() => void saveNow()}><Check className="mr-2 h-4 w-4" /> Save now</DropdownMenuItem>}
            <DropdownMenuItem disabled={!d.courseId()} onSelect={() => { flush(); setHistory(true); }}><History className="mr-2 h-4 w-4" /> Earlier versions</DropdownMenuItem>
            {status === "draft" && <DropdownMenuItem disabled={!named} onSelect={() => void copyDraftLink()}><Link2 className="mr-2 h-4 w-4" /> Copy private link</DropdownMenuItem>}
            {status === "draft" && d.previewToken && <DropdownMenuItem onSelect={() => void closeDraftLink()}><span className="mr-2 w-4" /> Close private link</DropdownMenuItem>}
            {isAdmin && <DropdownMenuItem disabled={!d.courseId()} onSelect={() => void makeCopy()}><Copy className="mr-2 h-4 w-4" /> Make a copy</DropdownMenuItem>}
            {live && <DropdownMenuItem onSelect={openOnSite}><ExternalLink className="mr-2 h-4 w-4" /> Open on the site</DropdownMenuItem>}
            {live && <DropdownMenuSeparator />}
            {live && <DropdownMenuItem onSelect={() => setTakingOff(true)}><Undo2 className="mr-2 h-4 w-4" /> Take off the site</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {d.error && <p role="alert" className="shrink-0 bg-destructive/10 px-4 py-2 text-center text-sm text-destructive">{d.error} Your work is kept on this device.</p>}
      {d.copy && (
        <Notice text={`This device has a version from ${versionTime(new Date(d.copy.at).toISOString())} that was not saved to the site.`}>
          <Button type="button" size="sm" className="h-8" onClick={() => { if (d.restoreCopy()) rebuild(); }}>Bring it back</Button>
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={d.dropCopy}>Discard</Button>
        </Notice>
      )}
      {d.clash && (
        <Notice alert text={`This course was changed somewhere else at ${clock(new Date(d.clash))}. Nothing more is saved from here until you choose.`}>
          <Button type="button" size="sm" className="h-8" onClick={() => void d.takeTheirs().then((x) => { if (x) rebuild(); })}>Open the newer one</Button>
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => { flush(); void d.keepMine(); }}>Keep mine</Button>
        </Notice>
      )}
      {version && (
        <Notice text={`Version from ${versionTime(version.at)}`}>
          <Button type="button" size="sm" className="h-8" onClick={bringBack}>Bring it back</Button>
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setVersion(null)}>Back to today's version</Button>
        </Notice>
      )}

      <div className="relative flex min-h-0 flex-1">
        {writing && <Outline doc={doc} at={part} onOpen={open} edit={edit} />}
        {version && <CoursePreview doc={version.doc} lesson={null} device={view === "phone" ? "phone" : "computer"} />}
        {!version && view !== "write" && <CoursePreview doc={doc} lesson={lesson} device={view} onLesson={setAt} />}
        <div className={cn("mid flex min-w-0 flex-1 flex-col", !writing && "hidden")}>
          {lesson && (lesson.kind === "quiz" || lesson.kind === "work") ? (
            <div className="min-h-0 flex-1 overflow-y-auto" key={lesson.id}>
              <div className="paper">
                <LessonName module={moduleName} lesson={lesson} change={setLesson} />
                {lesson.kind === "quiz"
                  ? <QuizBox quiz={lesson.quiz} passMark={course.pass_mark} change={setLesson} onPass={(pass_mark) => change({ pass_mark })} />
                  : <WorkBox lesson={lesson} change={setLesson} />}
              </div>
            </div>
          ) : (
            <RichEditor
              key={`${part}-${round}`} ref={editor} initialHtml={lesson ? lesson.content : course.about} onChange={setText} uploadImage={inlinePhoto} before={before}
              ariaLabel={lesson ? "Text of the lesson" : "Text about the course"}
              placeholder={`Write ${lesson ? "the lesson" : "about the course"}. Type / to add a photo, heading, video or table.`}
              after={lesson
                ? (
                  <FilesBox files={lesson.files} onRemove={(path) => setLesson({ files: lesson.files.filter((f) => f.path !== path) })}
                    onAdd={(f) => edit((x) => ({ ...x, modules: x.modules.map((m) => ({ ...m, lessons: m.lessons.map((l) => (l.id === lesson.id ? { ...l, files: [...l.files, f] } : l)) })) }))} />
                )
                : <LearnAndNeed course={course} change={change} />}
            />
          )}
        </div>
        {history ? (
          <aside aria-label="Earlier versions" className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[340px] shrink-0 flex-col border-l border-border bg-card lg:static">
            <div className="flex h-[49px] shrink-0 items-center justify-between border-b border-border px-4"><h2 className="text-sm font-semibold">Earlier versions</h2><Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => { setHistory(false); setVersion(null); }}>Close</Button></div>
            <div className="min-h-0 flex-1 overflow-y-auto"><CourseVersions courseId={d.courseId() as string} openId={version?.id ?? null} onOpen={setVersion} /></div>
          </aside>
        ) : writing && <SettingsPanel doc={doc} lesson={lesson} checks={checks} address={d.address()} live={d.everLive} canSearch={isAdmin} change={change} changeLesson={setLesson} edit={edit} />}
      </div>

      {writing && (
        <nav className="dock" aria-label="Parts of the page">
          {([["out", ListChecks, "Lessons"], ["", PenLine, "Write"], ["pan", Settings2, "Settings"]] as const).map(([k, Icon, w]) => (
            <button key={w} type="button" aria-pressed={sheet === k} onClick={() => { flush(); setSheet(k); }}><Icon size={20} aria-hidden /> {w}</button>
          ))}
        </nav>
      )}

      {publishing && (
        <CoursePublish checks={checks} saving={saving} live={live} first={!d.everLive} publishAt={d.publishAt} tellAll={d.willTell()}
          onNow={(t) => void publish(t)} onLater={(when, t) => void publishLater(when, t)} onStop={() => void publishLater(null)} onClose={() => setPublishing(false)} />
      )}
      <Ask open={leaving} onOpenChange={setLeaving} title={live ? "Leave without updating?" : "Leave without saving?"} no="Stay" yes="Leave" onYes={() => { d.keepCopy(); navigate(home); }}
        text="Your changes are not on the site. A copy stays on this device and is offered when you open this page again." />
      <Ask open={takingOff} onOpenChange={setTakingOff} title="Take this course off the site?" no="Cancel" yes="Take off" onYes={() => void takeOff()}
        text="It becomes a draft and nobody new can join. Members who joined it keep it." />
      {crop && <ImageCropModal imageSrc={crop} onCropComplete={(f) => void storeCover(f)} onCancel={closeCrop} />}
    </main>
  );
}

function Notice({ text, alert, children }: { text: string; alert?: boolean; children: ReactNode }) {
  return (
    <div role={alert ? "alert" : undefined} className={cn("flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-sm", alert ? "bg-destructive/10" : "bg-primary/10")}>
      <span>{text}</span><span className="flex gap-2">{children}</span>
    </div>
  );
}

function Ask({ open, onOpenChange, title, text, no, yes, onYes }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; text: string; no: string; yes: string; onYes: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription>{text}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>{no}</AlertDialogCancel><AlertDialogAction onClick={onYes}>{yes}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
