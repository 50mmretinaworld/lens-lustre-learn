/**
 * Check files on server · Publish · Unpublish · Delete (plan v3.3 §5.1, §5.4, §10.2, §10.4, §10.7).
 *
 * "Check files on server" asks the file service to open every real file (3 per page, cover, music) on the file
 * store. Publish then runs every database check; any problem comes back as a list, shown exactly as returned,
 * and nothing goes live until the list is empty. After a passing check the cover, first, middle and last page
 * are shown as a final look with human eyes.
 */
import { useState } from "react";
import { EyeOff, Loader2, Rocket, SearchCheck, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { deleteIssue, listPages, publishIssue, unpublishIssue, verifyFiles } from "@/lib/magazine/api";
import { problemLines } from "@/lib/magazine/problems";
import type { MagazineIssue, MagazinePage } from "@/lib/magazine/types";
import ProblemList, { type CheckResult } from "./ProblemList";

type Busy = "check" | "publish" | "unpublish" | "delete" | null;

/** A move answer that did not fully finish, in plain words (the files part of unpublish / delete). */
function filesNote(files: unknown): string | null {
  const f = (files ?? {}) as { error?: unknown; cdn?: { purged?: boolean; reason?: string } };
  if (typeof f.error === "string") return `Hidden at once, but moving the files did not finish (${f.error}). The cleanup run will finish it.`;
  if (f.cdn && f.cdn.purged === false && f.cdn.reason) return `Hidden at once. Old picture links: ${f.cdn.reason}.`;
  return null;
}

export default function PublishPanel({ issue, onChanged, onDeleted }: { issue: MagazineIssue; onChanged: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState<Busy>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [sample, setSample] = useState<MagazinePage[]>([]);
  const [ask, setAsk] = useState<"unpublish" | "delete" | null>(null);

  const version = issue.draft_version ?? issue.live_version;

  const show = (title: string, ok: boolean, lines: string[]) => setResult({ title, ok, lines, at: new Date().toISOString() });
  const failed = (title: string, e: unknown) => show(title, false, [e instanceof Error ? e.message : String(e)]);

  const loadSample = async () => {
    if (!version) return;
    try {
      const pages = await listPages(issue.id, version);
      const n = pages.length;
      const pick = [...new Set([1, Math.ceil(n / 2), n])];
      setSample(pages.filter((p) => pick.includes(p.page_no)));
    } catch {
      setSample([]);
    }
  };

  const check = async () => {
    setBusy("check");
    setSample([]);
    try {
      const ans = await verifyFiles(issue.id);
      const lines = problemLines(ans);
      show(ans.ok ? `Every file is on the server and correct (${ans.checked_files ?? 0} page files checked, plus cover${issue.music_key ? " and music" : ""}).` : "The server file check found problems", ans.ok, ans.ok ? [] : lines);
      if (ans.ok) await loadSample();
    } catch (e) {
      failed("The server file check could not run", e);
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const publish = async () => {
    setBusy("publish");
    try {
      const ans = await publishIssue(issue.id);
      if (ans.ok) {
        show("Published. The issue is live for everyone the Magazine switch lets in.", true, []);
        toast({ title: "Published" });
      } else {
        show("Not published — fix these first", false, problemLines(ans));
      }
    } catch (e) {
      failed("Publish could not run", e);
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const unpublish = async () => {
    setAsk(null);
    setBusy("unpublish");
    try {
      const ans = await unpublishIssue(issue.id);
      const note = filesNote(ans.files);
      show("Unpublished. Visitors cannot open it any more; the files were moved to a new hidden folder.", true, note ? [note] : []);
    } catch (e) {
      failed("Unpublish did not work", e);
    } finally {
      setBusy(null);
      onChanged();
    }
  };

  const remove = async () => {
    setAsk(null);
    setBusy("delete");
    try {
      const ans = await deleteIssue(issue.id);
      const note = filesNote(ans.files);
      toast({ title: "Moved to Trash", description: note ?? "It can be restored from the Trash tab for 30 days." });
      onDeleted();
    } catch (e) {
      failed("Delete did not work", e);
      setBusy(null);
    }
  };

  const cover = mediaUrlFor(issue.cover_key);

  return (
    <Panel className="space-y-4 p-4">
      <h3 className="text-sm font-medium">Check and publish</h3>
      <p className="text-sm text-muted-foreground">
        {issue.verified_at && issue.verified_rev === issue.files_rev && issue.verified_version === version
          ? `Server file check passed ${new Date(issue.verified_at).toLocaleString()} and nothing changed since.`
          : "Run the server file check after the last change, then Publish."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy !== null} onClick={() => void check()}>
          {busy === "check" ? <Loader2 className="animate-spin" /> : <SearchCheck />} Check files on server
        </Button>
        <Button disabled={busy !== null} onClick={() => void publish()}>
          {busy === "publish" ? <Loader2 className="animate-spin" /> : <Rocket />} {issue.status === "published" && issue.draft_version ? "Publish the new pages" : "Publish"}
        </Button>
        {issue.status === "published" && (
          <Button variant="outline" disabled={busy !== null} onClick={() => setAsk("unpublish")}>
            {busy === "unpublish" ? <Loader2 className="animate-spin" /> : <EyeOff />} Unpublish
          </Button>
        )}
        <Button variant="destructive" disabled={busy !== null} onClick={() => setAsk("delete")}>
          {busy === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete
        </Button>
      </div>

      <ProblemList result={result} />

      {sample.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Final look: the cover, first, middle and last page, as visitors will get them.</p>
          <div className="flex flex-wrap gap-3">
            {cover && <figure className="space-y-1"><OptimizedImage src={cover} alt="Cover" className="h-48 rounded-md border border-border" /><figcaption className="text-xs text-muted-foreground">Cover</figcaption></figure>}
            {sample.map((p) => (
              <figure key={p.page_no} className="space-y-1">
                <OptimizedImage src={mediaUrlFor(p.key_m) ?? ""} alt={`Page ${p.page_no}`} className="h-48 rounded-md border border-border" />
                <figcaption className="text-xs text-muted-foreground">Page {p.page_no}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}

      <AlertDialog open={ask !== null} onOpenChange={(o) => { if (!o) setAsk(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask === "delete" ? "Move this issue to Trash?" : "Unpublish this issue?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {ask === "delete"
                ? "It is hidden at once and its files move to Trash. You can restore it from the Trash tab for 30 days; after that it is deleted for good."
                : "Visitors cannot open it any more, at once. The files are kept (moved to a new hidden folder), so you can Publish again without uploading."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={ask === "delete" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : undefined}
              onClick={() => void (ask === "delete" ? remove() : unpublish())}
            >
              {ask === "delete" ? "Move to Trash" : "Unpublish"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}
