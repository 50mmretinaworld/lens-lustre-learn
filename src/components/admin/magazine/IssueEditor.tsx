/**
 * One issue (plan v3.3 §5.1, §5.2, §5.3): details → Save (Draft, invisible to visitors), then cover, music,
 * pages, page text, server check and Publish. A new issue first needs a Save (its files live in its own folder).
 *
 * Two Admins: before Save the issue is read again; if someone else saved it since it was opened, this Save is
 * refused with "changed — reload" so nobody overwrites another's work without seeing it.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { getIssue, saveIssue } from "@/lib/magazine/api";
import { emptyForm, fieldsFromForm, formFromIssue, formProblems, type IssueForm } from "@/lib/magazine/form";
import type { MagazineIssue } from "@/lib/magazine/types";
import CoverMusicPanel from "./CoverMusicPanel";
import IssueDetailsForm from "./IssueDetailsForm";
import { StatusBadge } from "./IssuesTable";
import PageTextEditor from "./PageTextEditor";
import PagesPanel from "./PagesPanel";
import PublishPanel from "./PublishPanel";

export default function IssueEditor({ issueId, onBack, onCreated }: { issueId: string | null; onBack: () => void; onCreated: (id: string) => void }) {
  const [issue, setIssue] = useState<MagazineIssue | null>(null);
  const [form, setForm] = useState<IssueForm>(emptyForm);
  const [dirty, setDirty] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [loading, setLoading] = useState(!!issueId);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [stale, setStale] = useState(false);

  /** Read the issue again; the boxes are refilled only when nothing is being edited (or `reset`). */
  const reload = useCallback(async (reset = false) => {
    if (!issueId) return;
    try {
      const i = await getIssue(issueId);
      if (!i) { setLoadError("This issue no longer exists."); return; }
      setIssue(i);
      setLoadError(null);
      setStale(false);
      if (reset) { setForm(formFromIssue(i)); setDirty(false); setSlugTouched(true); }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [issueId]);

  useEffect(() => { void reload(true); }, [reload]);

  const change = (f: IssueForm) => { setForm(f); setDirty(true); setProblems([]); };

  const slugLocked = !!issue?.first_published_at;
  const pageCount = issue ? (issue.draft_expected_pages ?? issue.page_count) : null;

  const save = async () => {
    const p = formProblems(form, pageCount, slugLocked);
    setProblems(p);
    if (p.length) return;
    setSaving(true);
    try {
      if (issue) {
        const now = await getIssue(issue.id);
        if (now && now.updated_at !== issue.updated_at) {
          setStale(true);
          return;
        }
      }
      const id = await saveIssue(issue?.id ?? null, fieldsFromForm(form, slugLocked));
      toast({ title: "Saved", description: issue ? undefined : "Draft created. Now add the cover, music and pages." });
      setDirty(false);
      if (!issue) onCreated(id);
      else await reload(false);
    } catch (e) {
      setProblems([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading the issue…</div>;
  }
  if (loadError) {
    return (
      <div className="space-y-4 px-4 md:px-0">
        <PageHeader back={{ label: "All issues", onClick: onBack }} title="Magazine issue" />
        <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>
      </div>
    );
  }

  const textVersion = issue?.draft_version ?? issue?.live_version ?? null;

  return (
    <div className="space-y-5 px-4 md:px-0">
      <PageHeader
        back={{ label: "All issues", onClick: onBack }}
        title={issue ? issue.title : "New issue"}
        subtitle={issue ? `Last changed ${new Date(issue.updated_at).toLocaleString()}` : "Fill in the details and Save. The issue stays a Draft, invisible to visitors, until you Publish."}
        aside={issue ? <StatusBadge issue={issue} /> : undefined}
      />

      <IssueDetailsForm
        form={form}
        onChange={change}
        slugLocked={slugLocked}
        slugTouched={slugTouched}
        onSlugTouched={() => setSlugTouched(true)}
        pageCount={pageCount}
      />

      {stale && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            This issue was changed by someone else (or in another tab) since you opened it. Reload to see the changes; your unsaved edits will be lost.
            <Button size="sm" variant="outline" onClick={() => void reload(true)}>Reload</Button>
          </AlertDescription>
        </Alert>
      )}
      {problems.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            <ul className="list-disc space-y-0.5 pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}
      <div className="sticky bottom-0 z-10 flex items-center gap-3 border-t border-border bg-background/95 py-3">
        <Button onClick={() => void save()} disabled={saving || (!!issue && !dirty)}>
          {saving ? <Loader2 className="animate-spin" /> : <Save />} {issue ? "Save" : "Save draft"}
        </Button>
        {dirty && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
      </div>

      {issue && (
        <>
          <CoverMusicPanel
            issue={issue}
            musicTitle={form.musicTitle}
            musicVolume={form.musicVolume}
            onMusicTitle={(t) => { setForm((f) => ({ ...f, musicTitle: t })); setDirty(true); }}
            onMusicVolume={(v) => { setForm((f) => ({ ...f, musicVolume: v })); setDirty(true); }}
            onSaved={() => void reload(false)}
          />
          <PagesPanel issue={issue} contents={form.contents} onChanged={() => void reload(false)} />
          {textVersion && (
            <PageTextEditor
              key={textVersion}
              issueId={issue.id}
              versionId={textVersion}
              label={issue.draft_version ? "the pages being uploaded (not live yet)" : "the live pages"}
              onChanged={() => void reload(false)}
            />
          )}
          <PublishPanel issue={issue} onChanged={() => void reload(false)} onDeleted={onBack} />
        </>
      )}
    </div>
  );
}
