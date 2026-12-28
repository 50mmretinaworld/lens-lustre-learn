/**
 * Pages — PDF or page pictures (plan v3.3 §5.1 step 2, §5.2, §10.2, §10.5, §10.6, §10.8). Desktop browser only.
 *
 * The PDF never leaves the computer: pages are drawn here, made into 3 WebP sizes, uploaded, recorded and
 * checked on the server every few pages. Pause stops after the current step. When an upload is unfinished,
 * choosing the same PDF / pictures again re-checks the confirmed pages on the server and finishes only the
 * missing or unconfirmed ones ("checked", "redone", "new").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Images, Loader2, Pause, Play, Upload } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { listPages, startVersion } from "@/lib/magazine/api";
import type { ContentsRow } from "@/lib/magazine/describe";
import {
  checkPages, finishOcr, isPause, openSource, runPages, type PageReader, type PageStatus, type Source,
} from "@/lib/magazine/pipeline";
import { pageRanges } from "@/lib/magazine/problems";
import { formatBytes, softWarnings } from "@/lib/magazine/sizes";
import { planWork, sortByName } from "@/lib/magazine/work";
import type { MagazineIssue } from "@/lib/magazine/types";

const STATUS_LOOK: Record<PageStatus, string> = {
  waiting: "border-border text-muted-foreground",
  working: "border-foreground text-foreground",
  sent: "border-muted-foreground bg-muted text-foreground",
  confirmed: "border-primary bg-primary/10 text-primary",
  checked: "border-primary bg-primary/10 text-primary",
  failed: "border-destructive bg-destructive/10 text-destructive",
};
const STATUS_WORD: Record<PageStatus, string> = {
  waiting: "waiting", working: "working", sent: "uploaded, waiting for the server check",
  confirmed: "confirmed on the server", checked: "already confirmed (re-checked)", failed: "failed",
};

function useDesktop(): boolean {
  const read = () =>
    typeof window !== "undefined" && window.innerWidth >= 1024 && !window.matchMedia?.("(pointer: coarse)").matches;
  const [ok, setOk] = useState(read);
  useEffect(() => {
    const on = () => setOk(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return ok;
}

interface Counts { checked: number; redone: number; fresh: number }

export default function PagesPanel({
  issue,
  contents,
  onChanged,
}: {
  issue: MagazineIssue;
  contents: ContentsRow[];
  onChanged: () => void;
}) {
  const desktop = useDesktop();
  const [route, setRoute] = useState<"pdf" | "images">("pdf");
  const [source, setSource] = useState<Source | null>(null);
  const [sourceLabel, setSourceLabel] = useState("");
  const [sourceBytes, setSourceBytes] = useState(0);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<Map<number, { s: PageStatus; note?: string }>>(new Map());
  const [step, setStep] = useState("");
  const [wait, setWait] = useState<number | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [draftConfirmed, setDraftConfirmed] = useState<number | null>(null);
  const reader = useRef<PageReader | null>(null);
  const abort = useRef<AbortController | null>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const imgInput = useRef<HTMLInputElement>(null);

  const draft = issue.draft_version;
  const expected = issue.draft_expected_pages;

  // How far the unfinished upload got (pages the server confirmed).
  const loadDraft = useCallback(async () => {
    if (!draft) { setDraftConfirmed(null); return; }
    try {
      const rows = await listPages(issue.id, draft);
      setDraftConfirmed(rows.filter((r) => r.verified_at).length);
    } catch {
      setDraftConfirmed(null);
    }
  }, [issue.id, draft]);
  useEffect(() => { void loadDraft(); }, [loadDraft]);

  // Never leave the page by accident while pages are being made.
  useEffect(() => {
    if (!running) return;
    const stop = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [running]);

  // Close the PDF when leaving the issue.
  useEffect(() => () => { abort.current?.abort(); void reader.current?.close(); }, []);

  const pick = async (src: Source, name: string, bytes: number) => {
    setError(null);
    setMessage(null);
    setOpening(true);
    try {
      await reader.current?.close();
      reader.current = null;
      const r = await openSource(src);
      if (r.pageCount < 1) throw new Error("No pages found.");
      if (r.pageCount > 1000) throw new Error(`This has ${r.pageCount} pages; an issue can have at most 1000.`);
      reader.current = r;
      setSource(src);
      setSourceLabel(name);
      setSourceBytes(bytes);
      setPageCount(r.pageCount);
      setStatus(new Map(Array.from({ length: r.pageCount }, (_, i) => [i + 1, { s: "waiting" as PageStatus }])));
      setCounts(null);
    } catch (e) {
      setSource(null);
      setPageCount(null);
      setError(e instanceof Error ? `This file could not be opened: ${e.message}` : "This file could not be opened.");
    } finally {
      setOpening(false);
    }
  };

  const onPdf = (f: File | undefined) => {
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") { setError("Choose a PDF file."); return; }
    void pick({ kind: "pdf", file: f }, f.name, f.size);
  };
  const onImages = (list: FileList | null) => {
    const files = sortByName(Array.from(list ?? []).filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type)));
    if (!files.length) { setError("Choose JPG, PNG or WebP pictures."); return; }
    void pick({ kind: "images", files }, `${files.length} pictures (${files[0].name} … ${files[files.length - 1].name})`, files.reduce((a, f) => a + f.size, 0));
  };

  const setPage = useCallback((n: number, s: PageStatus, note?: string) => {
    setStatus((m) => new Map(m).set(n, { s, note }));
  }, []);

  const run = async (versionId: string, todo: number[]) => {
    const r = reader.current;
    if (!r) return;
    const ctl = new AbortController();
    abort.current = ctl;
    setRunning(true);
    setMessage(null);
    setError(null);
    try {
      const res = await runPages(r, { issueId: issue.id, versionId, issueTitle: issue.title, contents, source: source! }, todo, {
        signal: ctl.signal,
        onPage: setPage,
        onStep: (t) => { setStep(t); setWait(null); },
        onWait: (s) => setWait(s),
      });
      setMessage(res.failed.length
        ? `Finished with problems: pages ${pageRanges(res.failed)} failed. Press Resume to try them again.`
        : "All pages are uploaded and confirmed on the server. Next: check the page text below, then “Check files on server” and Publish.");
      await finishOcr();
    } catch (e) {
      if (isPause(e)) setMessage("Paused. Press Resume to continue from where it stopped.");
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      setStep("");
      setWait(null);
      abort.current = null;
      onChanged();
      void loadDraft();
    }
  };

  const startNew = async () => {
    setConfirmNew(false);
    if (!pageCount) return;
    try {
      const v = await startVersion(issue.id, pageCount);
      setCounts({ checked: 0, redone: 0, fresh: pageCount });
      onChanged();
      await run(v, Array.from({ length: pageCount }, (_, i) => i + 1));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const resume = async () => {
    if (!draft || !expected || !pageCount) return;
    if (pageCount !== expected) {
      setError(`This has ${pageCount} pages, but the unfinished upload expects ${expected}. Choose the same PDF or pictures, or start a new upload.`);
      return;
    }
    setRunning(true);
    setError(null);
    try {
      setStep("Reading which pages are already done");
      const rows = await listPages(issue.id, draft);
      const done = rows.filter((p) => p.verified_at).map((p) => p.page_no);
      setStep(`Re-checking ${done.length} confirmed pages on the server`);
      const { broken } = done.length ? await checkPages(issue.id, done) : { broken: [] as number[] };
      const plan = planWork(expected, rows, broken);
      setCounts({ checked: plan.checked.length, redone: plan.redo.length, fresh: plan.newPages.length });
      for (const n of plan.checked) setPage(n, "checked");
      setRunning(false);
      if (plan.todo.length === 0) {
        setMessage("Every page is already confirmed on the server. Nothing to redo.");
        onChanged();
        return;
      }
      await run(draft, plan.todo);
    } catch (e) {
      setRunning(false);
      setStep("");
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const all = useMemo(() => [...status.entries()].sort((a, b) => a[0] - b[0]), [status]);
  const doneCount = all.filter(([, v]) => v.s === "confirmed" || v.s === "checked").length;
  const failedCount = all.filter(([, v]) => v.s === "failed").length;
  const warnings = pageCount ? softWarnings(pageCount, sourceBytes) : [];
  const canResume = !!draft && !!expected && pageCount === expected;

  if (!desktop) {
    return (
      <Panel className="p-4 text-sm text-muted-foreground">
        Pages are made on a computer: open Admin → Magazine in Chrome, Edge or Firefox on a desktop or laptop
        (a wide window, mouse or trackpad). Everything else on this screen works here.
      </Panel>
    );
  }

  return (
    <Panel className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Pages</h3>
        <span className="text-sm text-muted-foreground">
          {issue.page_count ? `Live: ${issue.page_count} pages` : "No live pages yet"}
          {draft && expected ? ` · Upload in progress: ${draftConfirmed ?? "…"} of ${expected} pages confirmed` : ""}
        </span>
      </div>

      {draft && expected && !running && (
        <Alert>
          <AlertDescription>
            An upload is unfinished ({draftConfirmed ?? "…"} of {expected} pages confirmed on the server). Choose the same
            PDF or pictures, then press Resume: confirmed pages are checked again and only missing or broken pages are made.
          </AlertDescription>
        </Alert>
      )}

      <Tabs value={route} onValueChange={(v) => setRoute(v as "pdf" | "images")}>
        <TabsList>
          <TabsTrigger value="pdf" disabled={running}><FileText className="mr-1.5 h-4 w-4" /> PDF</TabsTrigger>
          <TabsTrigger value="images" disabled={running}><Images className="mr-1.5 h-4 w-4" /> Page pictures</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-wrap items-center gap-2">
        <input ref={pdfInput} type="file" accept="application/pdf,.pdf" className="hidden"
          onChange={(e) => { onPdf(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={imgInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden"
          onChange={(e) => { onImages(e.target.files); e.target.value = ""; }} />
        <Button variant="outline" disabled={running || opening}
          onClick={() => (route === "pdf" ? pdfInput.current?.click() : imgInput.current?.click())}>
          {opening ? <Loader2 className="animate-spin" /> : <Upload />}
          {route === "pdf" ? "Choose PDF" : "Choose page pictures"}
        </Button>
        {sourceLabel && <span className="text-sm text-muted-foreground">{sourceLabel} · {formatBytes(sourceBytes)} · {pageCount} pages</span>}
      </div>
      <p className="text-xs text-muted-foreground">
        {route === "pdf"
          ? "The PDF stays on this computer; only the page pictures are uploaded."
          : "Pictures are used in name order (page2 comes before page10). Name them in reading order."}
        {" "}An odd number of pages is fine.
      </p>

      {warnings.map((w) => <Alert key={w}><AlertDescription>{w}</AlertDescription></Alert>)}

      <div className="flex flex-wrap gap-2">
        {pageCount && !running && (
          <Button onClick={() => (draft ? setConfirmNew(true) : void startNew())}>
            <Play /> {draft ? "Start a new upload" : "Start upload"}
          </Button>
        )}
        {canResume && !running && <Button variant="secondary" onClick={() => void resume()}><Play /> Resume</Button>}
        {running && <Button variant="outline" onClick={() => abort.current?.abort()}><Pause /> Pause</Button>}
      </div>

      {(running || counts || all.length > 0) && pageCount && (
        <div className="space-y-2">
          <Progress value={(doneCount / pageCount) * 100} aria-label="Pages confirmed" />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span>{doneCount} of {pageCount} confirmed</span>
            {counts && <span className="text-muted-foreground">checked {counts.checked} · redone {counts.redone} · new {counts.fresh}</span>}
            {failedCount > 0 && <span className="text-destructive">{failedCount} failed</span>}
          </div>
          {running && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" />
              {wait ? `The upload service asks to slow down — continuing in ${wait} s.` : step}
            </p>
          )}
          <div className="flex flex-wrap gap-1" aria-label="Page status">
            {all.map(([n, v]) => (
              <span key={n} title={`Page ${n}: ${STATUS_WORD[v.s]}${v.note ? ` — ${v.note}` : ""}`}
                className={`inline-flex h-7 min-w-9 items-center justify-center rounded-md border px-1 text-xs tabular-nums ${STATUS_LOOK[v.s]}`}>
                {n}
              </span>
            ))}
          </div>
        </div>
      )}

      {message && <Alert><AlertDescription>{message}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      <AlertDialog open={confirmNew} onOpenChange={setConfirmNew}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start a new upload?</AlertDialogTitle>
            <AlertDialogDescription>
              The unfinished upload goes to Trash (it can be restored for 30 days). The live pages, if any, stay live until you Publish the new ones.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void startNew()}>Start new upload</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}
