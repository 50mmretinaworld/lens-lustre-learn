/**
 * WRITE AN ARTICLE — /journal/new and /journal/edit/:id (admins and content editors).
 *
 * One full-screen page: the article in the middle, looking as it will be published; tags, gallery, Google and checks on
 * the right. The text itself is the shared rich editor (components/editor/RichEditor). Saving rules: useArticleDraft.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Check, Clock, CloudOff, ExternalLink, Eye, History, Link2, Loader2, Maximize2, Minimize2, Monitor, MoreVertical, PanelRight, PenLine, Smartphone, type LucideIcon } from "lucide-react";
import ImageCropModal from "@/components/admin/ImageCropModal";
import RichEditor, { type RichEditorHandle } from "@/components/editor/RichEditor";
import ArticlePreview from "@/components/journal/studio/ArticlePreview";
import CoverBox from "@/components/journal/studio/CoverBox";
import DetailsPanel from "@/components/journal/studio/DetailsPanel";
import PublishDialog from "@/components/journal/studio/PublishDialog";
import VersionList, { versionTime, type Version } from "@/components/journal/studio/VersionList";
import { articleChecks } from "@/components/journal/studio/checks";
import { useArticleDraft } from "@/components/journal/studio/useArticleDraft";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { toast } from "@/hooks/core/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { acceptPhoto, uploadArticlePhoto } from "@/lib/articlePhotos";
import { textStats } from "@/lib/articleHtml";
import { publicUrl } from "@/lib/publicUrl";
import { copyAddress } from "@/lib/share/shareActions";
import { cn } from "@/lib/utils";

type ViewMode = "write" | "computer" | "phone";

/** Admins and content editors may write. `may` is null while we do not know yet. */
function useMayWrite() {
  const { user, loading } = useAuth();
  const { isAdmin, loading: adminLoading } = useIsAdmin();
  const [editor, setEditor] = useState<boolean | null>(null);
  useEffect(() => {
    if (loading || adminLoading || !user || isAdmin) return;
    let live = true;
    void supabase.from("user_roles").select("role").eq("user_id", user.id).eq("role", "content_editor").maybeSingle()
      .then(({ data }) => { if (live) setEditor(!!data); });
    return () => { live = false; };
  }, [user, loading, isAdmin, adminLoading]);
  return { user, isAdmin, may: isAdmin ? true : loading || adminLoading ? null : user ? editor : false };
}

/** A field that is as tall as its text, on every browser. */
function GrowingText({ value, onChange, className, ...rest }: { value: string; onChange: (v: string) => void } & Omit<ComponentProps<"textarea">, "value" | "onChange">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(fit, [value, fit]);
  useEffect(() => { window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit); }, [fit]);
  return <textarea ref={ref} rows={1} value={value} onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} className={cn("block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground/60", className)} {...rest} />;
}

function ViewButton({ icon: Icon, label, on, onClick }: { icon: LucideIcon; label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} title={label} onClick={onClick}
      className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors", on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
      <Icon className="h-4 w-4" /> <span className="hidden xl:inline">{label}</span>
    </button>
  );
}

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const Centre = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-muted-foreground">{children}</main>
);

export default function JournalEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin, may } = useMayWrite();
  const d = useArticleDraft(id, user?.id, may === true);
  const { fields, change, edit, status, saveState, save } = d;
  const editor = useRef<RichEditorHandle>(null);
  const [view, setView] = useState<ViewMode>("write");
  const [panel, setPanel] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [takingOff, setTakingOff] = useState(false);
  const [calm, setCalm] = useState(false);
  const [history, setHistory] = useState(false);
  const [version, setVersion] = useState<Version | null>(null);
  const [crop, setCrop] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);

  const live = status === "published";
  const home = isAdmin ? "/admin/journal" : "/journal";
  const stats = useMemo(() => textStats(fields.body), [fields.body]);
  const checks = useMemo(() => articleChecks(fields), [fields]);
  const waiting = !live && d.publishAt !== null;
  const blocked = checks.some((c) => c.must && !c.ok);
  const saving = saveState === "saving";

  /** The editor reports text a moment late; take what is on screen before a save, a preview or leaving. */
  const flush = useCallback(() => {
    const html = editor.current?.takeEdit();
    if (html !== null && html !== undefined) change({ body: html });
  }, [change]);
  const saveNow = useCallback(async () => {
    flush();
    if (await save()) toast({ title: live ? "Article updated" : "Draft saved" });
  }, [flush, save, live]);

  useEffect(() => {
    if (may !== true) return;
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (key === "escape" && !e.defaultPrevented && !document.querySelector("[role=dialog], [role=menu], [role=search]")) setCalm(false);
      if (!(e.ctrlKey || e.metaKey)) return;
      if (key === "s") { e.preventDefault(); void saveNow(); }
      if (key === "f" && e.shiftKey) { e.preventDefault(); setCalm((v) => !v); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveNow, may]);

  const changeGallery = useCallback((next: (old: string[]) => string[]) => edit((f) => ({ ...f, gallery: next(f.gallery) })), [edit]);
  const uploadInline = useCallback((f: File) => uploadArticlePhoto(f, "inline"), []);
  const closeCrop = () => { if (crop) URL.revokeObjectURL(crop); setCrop(null); };
  const storeCover = async (f: File) => {
    closeCrop();
    setCoverBusy(true);
    const url = await uploadArticlePhoto(f, "cover");
    if (url) change({ coverUrl: url, coverFocus: "" });
    setCoverBusy(false);
  };

  const leave = async () => {
    flush();
    if (!d.isUnsaved()) return navigate(home);
    if (status === "draft" && fields.title.trim() && (await save())) return navigate(home);
    setLeaving(true);
  };
  const publish = async () => {
    flush();
    if (!(await save("published"))) { setPublishing(false); return; }
    setPublishing(false);
    toast({ title: "Article published" });
    navigate(`/journal/${d.address()}`);
  };
  const publishLater = async (at: Date | null) => {
    flush();
    const ok = await d.schedule(at);
    setPublishing(false);
    if (ok) toast(at ? { title: `Goes live ${versionTime(at.toISOString())}`, description: "You can keep writing until then." } : { title: "The timer is stopped", description: "The article stays a draft." });
  };
  const copyDraftLink = async () => {
    flush();
    const token = d.previewToken ?? (await d.shareDraft(true));
    if (!token) return;
    await copyAddress(publicUrl(`/journal/draft/${token}`));
    toast({ title: "Private link copied", description: "Anyone who has it can read this draft until you publish or close the link." });
  };
  const closeDraftLink = async () => { flush(); await d.shareDraft(false); toast({ title: "The private link no longer works" }); };
  const useVersion = () => {
    if (!version) return;
    change(version.fields);
    editor.current?.setHtml(version.fields.body);
    setVersion(null);
    setHistory(false);
    toast({ title: "The earlier version is back", description: live ? "Press Update to put it on the site." : undefined });
  };
  const takeTheirs = async () => {
    const f = await d.takeTheirs();
    if (f) editor.current?.setHtml(f.body);
  };
  const takeOff = async () => {
    flush();
    if (await save("draft")) toast({ title: "The article is a draft again", description: "Readers can no longer open it." });
  };
  const show = (v: ViewMode) => { flush(); setView(v); };
  const goToHeading = (n: number) => {
    setSheet(false);
    setView("write");
    window.setTimeout(() => editor.current?.goToHeading(n), 60);
  };

  if (may === null || (may && d.phase === "loading")) return <Centre><Loader2 className="h-6 w-6 animate-spin" aria-label="Loading" /></Centre>;
  if (!may) return <Centre><p>You don't have permission to edit articles.</p><Link to="/journal" className="text-sm text-primary underline">Back to Journal</Link></Centre>;
  if (d.phase === "missing") return <Centre><p>This article was not found.</p><Link to={home} className="text-sm text-primary underline">Back to articles</Link></Centre>;

  const saveText = saving ? "Saving"
    : saveState === "error" ? "Not saved"
    : saveState === "dirty" ? (live ? "Changes not live yet" : fields.title.trim() ? "Saving soon" : "Add a title to save")
    : waiting && d.publishAt ? `Goes live ${versionTime(d.publishAt)}`
    : d.savedAt ? `Saved ${clock(d.savedAt)}` : "Nothing saved yet";
  /** The phone header has room for two or three words. */
  const saveShort = saving ? "Saving"
    : saveState === "error" ? "Not saved"
    : saveState === "dirty" ? (live ? "Not live yet" : fields.title.trim() ? "Saving soon" : "Add a title")
    : waiting ? "Timer set" : d.savedAt ? "Saved" : "Empty";
  const details = <DetailsPanel fields={fields} address={d.address()} change={change} changeGallery={changeGallery} status={status} checks={checks} onHeading={goToHeading} />;

  return (
    <main className="flex h-[calc(100dvh-var(--banner-h,0px)-var(--safe-top))] flex-col overflow-hidden bg-background text-foreground" data-testid="article-studio">
      <header className={cn("flex h-14 shrink-0 items-center gap-2 border-b border-border px-2 sm:px-4", calm && "hidden")}>
        <Button type="button" variant="ghost" size="icon" onClick={() => void leave()} aria-label="Back to articles" title="Back to articles"><ArrowLeft /></Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{fields.title.trim() || "New article"}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
            <span className={cn("h-2 w-2 shrink-0 rounded-full", live ? "bg-green-600" : status === "archived" ? "bg-muted-foreground" : "bg-amber-500")} />
            <span className="hidden shrink-0 sm:inline">{live ? "Published" : status === "archived" ? "Archived" : "Draft"}</span>
            {saving ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> : saveState === "error" ? <CloudOff className="h-3 w-3 shrink-0 text-destructive" /> : saveState !== "dirty" && d.savedAt ? (waiting ? <Clock className="h-3 w-3 shrink-0" /> : <Check className="h-3 w-3 shrink-0" />) : null}
            <span className={cn("truncate", saveState === "error" && "text-destructive")}><span className="sm:hidden">{saveShort}</span><span className="hidden sm:inline">{saveText}</span></span>
            <span className="hidden shrink-0 pl-2 lg:inline">{stats.words.toLocaleString()} {stats.words === 1 ? "word" : "words"}, {stats.minutes} min read</span>
          </p>
        </div>
        <div className="hidden rounded-lg bg-muted p-1 md:flex" role="group" aria-label="View">
          <ViewButton icon={PenLine} label="Write" on={view === "write"} onClick={() => show("write")} />
          <ViewButton icon={Monitor} label="Computer" on={view === "computer"} onClick={() => show("computer")} />
          <ViewButton icon={Smartphone} label="Phone" on={view === "phone"} onClick={() => show("phone")} />
        </div>
        <Button type="button" variant="ghost" size="icon" className="md:hidden" onClick={() => show(view === "write" ? "phone" : "write")} aria-label={view === "write" ? "Preview" : "Back to writing"}>
          {view === "write" ? <Eye /> : <PenLine />}
        </Button>
        <Button type="button" variant="ghost" size="icon" className="hidden lg:inline-flex" onClick={() => setPanel((v) => !v)} aria-pressed={panel} aria-label={panel ? "Hide details" : "Show details"} title={panel ? "Hide details" : "Show details"}>
          <PanelRight className={cn(panel && "text-primary")} />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="lg:hidden" onClick={() => { flush(); setSheet(true); }} aria-label="Details"><PanelRight /></Button>
        {live ? (
          <Button type="button" size="sm" className="h-9" onClick={() => void saveNow()} disabled={saving || !d.unsaved || blocked}>{saving && <Loader2 className="animate-spin" />} Update</Button>
        ) : (
          <Button type="button" size="sm" className="h-9" onClick={() => { flush(); setPublishing(true); }}>{waiting ? "Timer" : "Publish"}</Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" aria-label="More"><MoreVertical /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {!live && <DropdownMenuItem onSelect={() => void saveNow()}><Check className="mr-2 h-4 w-4" /> Save now</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => { flush(); setView("write"); setCalm(true); }}><Maximize2 className="mr-2 h-4 w-4" /> Focus mode</DropdownMenuItem>
            <DropdownMenuItem disabled={!d.articleId()} onSelect={() => { flush(); setHistory(true); }}><History className="mr-2 h-4 w-4" /> Earlier versions</DropdownMenuItem>
            {!live && <DropdownMenuItem disabled={!fields.title.trim()} onSelect={() => void copyDraftLink()}><Link2 className="mr-2 h-4 w-4" /> Copy private link</DropdownMenuItem>}
            {!live && d.previewToken && <DropdownMenuItem onSelect={() => void closeDraftLink()}><span className="mr-2 w-4" /> Close private link</DropdownMenuItem>}
            {live && <DropdownMenuSeparator />}
            {live && <DropdownMenuItem onSelect={() => window.open(`/journal/${d.address()}`, "_blank", "noopener")}><ExternalLink className="mr-2 h-4 w-4" /> Open live article</DropdownMenuItem>}
            {live && <DropdownMenuItem className="text-destructive" onSelect={() => setTakingOff(true)}>Take off the site</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {d.error && <p role="alert" className="shrink-0 bg-destructive/10 px-4 py-2 text-center text-sm text-destructive">{d.error} Your text is kept on this device.</p>}
      {d.copy && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary/10 px-4 py-2 text-sm">
          <span>This device has text from {new Date(d.copy.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} that was not saved to the site.</span>
          <span className="flex gap-2">
            <Button type="button" size="sm" className="h-8" onClick={() => { const f = d.restoreCopy(); if (f) editor.current?.setHtml(f.body); }}>Bring it back</Button>
            <Button type="button" size="sm" variant="ghost" className="h-8" onClick={d.dropCopy}>Discard</Button>
          </span>
        </div>
      )}

      {d.clash && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-destructive/10 px-4 py-2 text-sm" data-testid="article-clash">
          <span>This article was changed somewhere else at {clock(new Date(d.clash))}. Nothing more is saved from here until you choose.</span>
          <span className="flex gap-2">
            <Button type="button" size="sm" className="h-8" onClick={() => void takeTheirs()}>Open the newer one</Button>
            <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => { flush(); void d.keepMine(); }}>Keep mine</Button>
          </span>
        </div>
      )}
      {version && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-primary/10 px-4 py-2 text-sm">
          <span>Version from {versionTime(version.at)}</span>
          <span className="flex gap-2">
            <Button type="button" size="sm" className="h-8" onClick={useVersion}>Bring it back</Button>
            <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setVersion(null)}>Back to today's text</Button>
          </span>
        </div>
      )}
      {calm && <Button type="button" variant="ghost" size="sm" onClick={() => setCalm(false)} className="fixed right-4 top-[calc(var(--banner-h,0px)+var(--safe-top)+12px)] z-30 h-9 text-muted-foreground"><Minimize2 /> Leave focus mode</Button>}

      <div className="relative flex min-h-0 flex-1">
        {version && <ArticlePreview fields={version.fields} device={view === "phone" ? "phone" : "computer"} />}
        {!version && view !== "write" && <ArticlePreview fields={fields} device={view} />}
        <div className={cn("flex min-w-0 flex-1 flex-col", (version || view !== "write") && "hidden")}>
          <RichEditor
            ref={editor} calm={calm} initialHtml={fields.body} onChange={(body) => change({ body })} uploadImage={uploadInline}
            ariaLabel="Article text" placeholder="Write the article. Type / to add a photo, heading, video or table."
            before={
              <>
                <CoverBox url={fields.coverUrl} focus={fields.coverFocus} onFocus={(coverFocus) => change({ coverFocus })} busy={coverBusy} onPick={(f) => { if (acceptPhoto(f)) setCrop(URL.createObjectURL(f)); }} onRemove={() => change({ coverUrl: "", coverFocus: "" })} />
                <GrowingText value={fields.title} onChange={(title) => change({ title })} maxLength={200} placeholder="Title" aria-label="Title" className="mb-4 text-3xl font-light leading-[1.1] tracking-tight md:text-5xl md:leading-[1.1]" />
                <GrowingText value={fields.excerpt} onChange={(excerpt) => change({ excerpt })} maxLength={500} placeholder="Summary in one or two sentences" aria-label="Summary" className="mb-8 border-b border-border pb-8 text-lg font-light italic leading-relaxed text-muted-foreground md:text-xl" />
              </>
            }
          />
        </div>
        {history ? (
          <aside aria-label="Earlier versions" className="absolute inset-y-0 right-0 z-30 flex w-full max-w-[340px] shrink-0 flex-col border-l border-border bg-card lg:static">
            <div className="flex h-[49px] shrink-0 items-center justify-between border-b border-border px-4"><h2 className="text-sm font-semibold">Earlier versions</h2><Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => { setHistory(false); setVersion(null); }}>Close</Button></div>
            <div className="min-h-0 flex-1 overflow-y-auto"><VersionList articleId={d.articleId()} openId={version?.id ?? null} onOpen={setVersion} /></div>
          </aside>
        ) : panel && !calm && view === "write" && <aside aria-label="Article details" className="hidden w-[340px] shrink-0 border-l border-border bg-card lg:block">{details}</aside>}
      </div>

      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent className="w-[min(380px,100vw)] p-0 pt-10"><SheetTitle className="sr-only">Article details</SheetTitle>{sheet && details}</SheetContent>
      </Sheet>

      {publishing && <PublishDialog checks={checks} saving={saving} publishAt={d.publishAt} onNow={() => void publish()} onLater={(at) => void publishLater(at)} onStop={() => void publishLater(null)} onClose={() => setPublishing(false)} />}

      <AlertDialog open={leaving} onOpenChange={setLeaving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{live ? "Leave without updating?" : "Leave without saving?"}</AlertDialogTitle>
            <AlertDialogDescription>Your changes are not on the site. A copy stays on this device and is offered when you open this page again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={() => { d.keepCopy(); navigate(home); }}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={takingOff} onOpenChange={setTakingOff}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take this article off the site?</AlertDialogTitle>
            <AlertDialogDescription>It becomes a draft. Shared links stop working until you publish it again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void takeOff()}>Take off</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {crop && <ImageCropModal imageSrc={crop} onCropComplete={(f) => void storeCover(f)} onCancel={closeCrop} />}
    </main>
  );
}
