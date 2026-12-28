/**
 * Admin → Magazine (plan v3.3 §5). Admin only (adminRoleAccess: no sub-role lists "magazine").
 *
 * Its own main menu (Owner 28 Dec 2026): Issues, Trash and Who can see it (the switch card, drawn by AdminPanel).
 *
 *   Issues  table of every issue (cover, number, title, pages, status, size, last changed) + New issue + Export
 *   Trash   removed issues and replaced sets of pages, Restore / Delete forever
 *   Editor  one issue: details, cover, music, pages, page text, server check, Publish / Unpublish / Delete
 *
 * Nothing here lets visitors review, rate or comment: Rating and Readers are typed by Admin (Owner decision).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, Plus, RefreshCw } from "lucide-react";
import IssueEditor from "@/components/admin/magazine/IssueEditor";
import IssuesTable from "@/components/admin/magazine/IssuesTable";
import TrashTab from "@/components/admin/magazine/TrashTab";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader, StatTile } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { exportAll, listIssues, listPageBytes, listTrash } from "@/lib/magazine/api";
import { formatBytes, issueBytes, trashBytes } from "@/lib/magazine/sizes";
import type { MagazineIssue, MagazineTrashRow } from "@/lib/magazine/types";

type View = { kind: "list" } | { kind: "edit"; id: string | null };

function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function MagazineModule({ section }: { section: "issues" | "trash" }) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [issues, setIssues] = useState<MagazineIssue[]>([]);
  const [trash, setTrash] = useState<MagazineTrashRow[]>([]);
  const [sizes, setSizes] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [is, pages, tr] = await Promise.all([listIssues(), listPageBytes(), listTrash()]);
      const byIssue = new Map<string, typeof pages>();
      for (const p of pages) byIssue.set(p.issue_id, [...(byIssue.get(p.issue_id) ?? []), p]);
      setSizes(new Map(is.map((i) => [i.id, issueBytes(i, byIssue.get(i.id) ?? [])])));
      setIssues(is.filter((i) => i.status !== "trashed"));
      setTrash(tr);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (view.kind === "list") void load(); }, [view, load]);

  const totals = useMemo(() => {
    const live = issues.reduce((a, i) => a + (sizes.get(i.id) ?? 0), 0);
    const bin = trash.reduce((a, r) => a + trashBytes(r.kind, r.snapshot), 0);
    return { live, bin, all: live + bin };
  }, [issues, sizes, trash]);

  const doExport = async () => {
    setExporting(true);
    try {
      const data = await exportAll();
      downloadJson(`magazine-records-${data.exported_at.slice(0, 10)}.json`, data);
      toast({ title: "Export ready", description: `${data.issues.length} issues and ${data.pages.length} page records (no pictures).` });
    } catch (e) {
      toast({ title: "Export failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  if (view.kind === "edit") {
    return (
      <IssueEditor
        key={view.id ?? "new"}
        issueId={view.id}
        onBack={() => setView({ kind: "list" })}
        onCreated={(id) => setView({ kind: "edit", id })}
      />
    );
  }

  const refresh = (
    <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
      {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh
    </Button>
  );

  if (section === "trash") {
    return (
      <div className="space-y-5 px-4 md:px-0">
        <PageHeader title="Magazine trash" subtitle="Removed issues and replaced sets of pages. Kept 30 days, then deleted." aside={refresh} />
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <TrashTab rows={trash} onChanged={() => void load()} />
      </div>
    );
  }

  return (
    <div className="space-y-5 px-4 md:px-0">
      {/* the three actions sit under the title on phones and tablets, beside it from 1024 px */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <PageHeader
          className="min-w-0"
          title="Magazine issues"
          subtitle="Make and publish magazine issues. Visitors see an issue only after Publish, and only while Who can see it lets them in."
        />
        <div className="flex shrink-0 flex-wrap gap-2 lg:pt-1.5">
          {refresh}
          <Button variant="outline" size="sm" onClick={() => void doExport()} disabled={exporting}>
            {exporting ? <Loader2 className="animate-spin" /> : <Download />} Export
          </Button>
          <Button size="sm" onClick={() => setView({ kind: "edit", id: null })}><Plus /> New issue</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Issues" value={formatBytes(totals.live)} hint={issues.length === 1 ? "1 issue" : `${issues.length} issues`} />
        <StatTile label="Trash" value={formatBytes(totals.bin)} hint={`${trash.length} ${trash.length === 1 ? "item" : "items"}, kept 30 days`} />
        <StatTile label="Total file space" value={formatBytes(totals.all)} hint="Shared with the site's photos (10 GB free)" />
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      <IssuesTable issues={issues} sizes={sizes} onOpen={(id) => setView({ kind: "edit", id })} />
    </div>
  );
}
