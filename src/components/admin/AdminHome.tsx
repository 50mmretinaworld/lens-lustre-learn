/**
 * The admin front page (Owner 27 Dec 2026): what waits, late work first, one press to the page where it is done.
 * It asks one small question (admin_work_counts), so /admin stays as light as the empty page it replaces.
 */
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, panelCls } from "@/components/ui/page-kit";
import { cn } from "@/lib/utils";
import { useAdminWork } from "@/hooks/admin/useAdminWork";
import { ageText, isLate, itemLabel, realWork, workSummary, type WorkItem } from "@/lib/admin/workDesk";

const TAB_QUERY: Record<string, string> = { sellers: "?tab=sellers", shop_photos: "?tab=photos", copied_photos: "?tab=theft", held_messages: "?tab=words" };
const age = (i: WorkItem) => {
  if (i.key === "backup") return i.oldest ? `last one ${new Date(i.oldest).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : "never made";
  return i.oldest ? `oldest ${ageText(i.oldest)}` : "";
};

export function WorkTiles({ items, canOpen }: { items: WorkItem[]; canOpen: (tab: string) => boolean }) {
  const work = realWork(items).filter((i) => canOpen(i.tab)).sort((a, b) => Number(isLate(b)) - Number(isLate(a)));
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="work-tiles">
      {work.map((i) => {
        const late = isLate(i);
        return (
          <Link
            key={i.key}
            to={`/admin/${i.tab}${TAB_QUERY[i.key] ?? ""}`}
            data-testid={`work-${i.key}`}
            className={cn(panelCls, "block p-4 transition-colors hover:border-primary", late && "border-destructive")}
          >
            <span className={cn("block text-2xl font-semibold tabular-nums", late && "text-destructive")}>{i.n}</span>
            <span className="mt-1 block text-sm font-medium text-foreground">{itemLabel(i)}</span>
            <span className="block text-xs text-muted-foreground">{age(i)}</span>
          </Link>
        );
      })}
    </div>
  );
}

export default function AdminHome({ canOpen }: { canOpen: (tab: string) => boolean }) {
  const { items, loading, error, refetch } = useAdminWork();
  if (loading) {
    return (
      <div className="space-y-5 px-4 md:px-0" data-testid="admin-home" aria-busy="true">
        <PageHeader title="Admin" subtitle="Looking for work that waits…" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[0, 1, 2].map((k) => <div key={k} className={cn(panelCls, "h-28 animate-pulse")} />)}</div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-4 px-4 md:px-0" data-testid="admin-home">
        <PageHeader title="Admin" subtitle="Choose a section from the menu." />
        <div className={cn(panelCls, "p-4")} role="alert">
          <p className="text-sm">The numbers could not be loaded: {error.message}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>Try again</Button>
        </div>
      </div>
    );
  }
  const s = workSummary(items);
  return (
    <div className="space-y-5 px-4 md:px-0" data-testid="admin-home">
      <PageHeader title={s.title} subtitle={s.sub} />
      {s.total === 0
        ? <div className={cn(panelCls, "flex items-center gap-3 p-5 text-sm text-muted-foreground")}><CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />New work shows here by itself.</div>
        : <WorkTiles items={items} canOpen={canOpen} />}
    </div>
  );
}
