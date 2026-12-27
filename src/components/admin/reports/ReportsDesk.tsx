/**
 * Admin → Moderation → Reports: ONE desk for posts, comments, chat, shop and members (Owner 27 Dec 2026).
 * Reports about the same thing are one row. "Done" is the history: what was decided, by whom, when and why.
 * /admin/reports?case=<id> opens that report — the address used by the bell and by the phone alert.
 */
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, PageHeader, panelCls } from "@/components/ui/page-kit";
import { cn } from "@/lib/utils";
import { ADMIN_WORK_KEY } from "@/hooks/admin/useAdminWork";
import { ageText, caseReasons, caseTitle, decidedText, deskCall, KIND_LABEL, type CaseKind, type CaseList, type ReportCase } from "@/lib/admin/workDesk";
import CaseThumb from "./CaseThumb";
import CasePanel from "./CasePanel";
import AutoHideCard from "./AutoHideCard";

const KINDS: CaseKind[] = ["post", "comment", "chat", "shop", "member"];
const LATE_H = 24;
const PAGE = 30;

const doneWhen = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? `today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};

function CaseRow({ c, active, onOpen }: { c: ReportCase; active: boolean; onOpen: () => void }) {
  const late = c.status === "open" && Date.now() - new Date(c.first_at).getTime() > LATE_H * 3_600_000;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="report-row"
      className={cn(panelCls, "flex w-full items-center gap-3 p-3 text-left transition-colors hover:border-primary", active && "border-primary")}
    >
      <CaseThumb c={c} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-foreground">{caseTitle(c)}</span>
        <span className="line-clamp-2 text-xs text-muted-foreground">{c.status === "open" ? caseReasons(c) : decidedText(c)}</span>
        {c.status === "open" && c.hidden && <span className="block text-xs font-medium text-primary">{c.hidden === "auto" ? "Hidden by itself, waits for you" : "Hidden"}</span>}
      </span>
      <span className={cn("shrink-0 whitespace-nowrap text-xs tabular-nums", late ? "font-semibold text-destructive" : "text-muted-foreground")}>
        {c.status === "open" ? ageText(c.first_at) : doneWhen(c.decided_at)}
      </span>
    </button>
  );
}

export default function ReportsDesk() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = params.get("show") === "done" ? "done" : "open";
  const kindParam = params.get("kind") as CaseKind | null;
  const kind = kindParam && KINDS.includes(kindParam) ? kindParam : null;
  const caseId = params.get("case");
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { setLimit(PAGE); }, [status, kind]);

  const set = useCallback((next: Record<string, string | null>, replace = true) => {
    setParams((old) => {
      const p = new URLSearchParams(old);
      for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
      return p;
    }, { replace });
  }, [setParams]);

  const list = useQuery({
    queryKey: ["admin-reports", status, kind, limit],
    queryFn: () => deskCall<CaseList>("admin_report_cases_list", { _status: status, _kind: kind, _limit: limit, _offset: 0 }),
    placeholderData: keepPreviousData,
    // P10: 60 s, only while an admin has the desk open; a report that another admin decided leaves the list.
    refetchInterval: 60_000,
  });
  const afterDecision = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-reports"] });
    void qc.invalidateQueries({ queryKey: ADMIN_WORK_KEY });
    void qc.invalidateQueries({ queryKey: ["notifications"] });
  }, [qc]);

  const open = list.data?.open ?? {};
  const waiting = KINDS.reduce((s, k) => s + (open[k] ?? 0), 0);
  const rows = list.data?.rows ?? [];
  const oldest = status === "open" && !kind ? rows[0]?.first_at ?? null : null;

  return (
    <div className="space-y-4 px-4 md:px-0" data-testid="reports-desk">
      <PageHeader
        title="Reports"
        subtitle={list.isLoading ? "Loading…" : waiting === 0 ? "Nothing waits for you" : `${waiting} waiting${oldest ? `, oldest ${ageText(oldest)}` : ""}`}
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        <Chip className="min-h-9 px-3" on={status === "open"} onClick={() => set({ show: null })}>Waiting{waiting > 0 ? ` ${waiting}` : ""}</Chip>
        <Chip className="min-h-9 px-3" on={status === "done"} onClick={() => set({ show: "done" })}>Done</Chip>
        <span className="mx-1 w-px self-stretch bg-border" aria-hidden="true" />
        <Chip className="min-h-9 px-3" on={!kind} onClick={() => set({ kind: null })}>All kinds</Chip>
        {KINDS.map((k) => (
          <Chip key={k} className="min-h-9 px-3" on={kind === k} onClick={() => set({ kind: k })}>{KIND_LABEL[k]}{status === "open" && open[k] ? ` ${open[k]}` : ""}</Chip>
        ))}
      </div>

      {list.isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" /></div>}
      {list.error && (
        <div className={cn(panelCls, "border-destructive p-4")} role="alert">
          <p className="text-sm">The reports could not be loaded: {(list.error as Error).message}</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void list.refetch()}>Try again</Button>
        </div>
      )}
      {!list.isLoading && !list.error && rows.length === 0 && (
        <p className={cn(panelCls, "p-6 text-center text-sm text-muted-foreground")}>{status === "open" ? "No report waits here." : "No decision has been made here yet."}</p>
      )}
      <div className="space-y-2" aria-busy={list.isFetching}>
        {rows.map((c) => <CaseRow key={c.id} c={c} active={c.id === caseId} onOpen={() => set({ case: c.id }, false)} />)}
      </div>
      {list.data && list.data.total > rows.length && rows.length > 0 && (
        <Button variant="outline" size="sm" disabled={list.isFetching || limit >= 100} onClick={() => setLimit((n) => Math.min(100, n + PAGE))}>
          {limit >= 100 ? `Showing 100 of ${list.data.total}` : `Show more (${list.data.total - rows.length})`}
        </Button>
      )}

      <AutoHideCard />
      <CasePanel id={caseId} onClose={() => set({ case: null })} onDecided={afterDecision} />
    </div>
  );
}
