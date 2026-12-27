/**
 * One report, opened: the photo or the words, who reported it and why, the member's past, and the decision.
 * Every decision needs a reason; the server makes the change, tells the members and keeps the history in one step,
 * so a "Done" message is only ever shown for something that really happened.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, Undo2 } from "lucide-react";
import AdminSidePanel from "@/components/admin/AdminSidePanel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Chip, panelCls } from "@/components/ui/page-kit";
import AutoBadge from "@/components/AutoBadge";
import OptimizedImage from "@/components/OptimizedImage";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { postPath } from "@/lib/posts/postPath";
import { ageText, caseDecisions, CASE_PAGE, caseTitle, decidedText, deskCall, reasonText, type Decision, type ReportCaseDetail } from "@/lib/admin/workDesk";

const NOUN: Record<string, string> = { post: "post", comment: "comment", member: "member" };
type Ask = { button: string; title: string; body: string; done: string; danger?: boolean };
function ask(d: Decision, c: ReportCaseDetail): Ask {
  const it = NOUN[c.kind] ?? "item";
  const name = c.member?.name ?? "this member";
  switch (d) {
    case "keep": return { button: c.kind === "member" ? "Nothing wrong" : `Keep the ${it}`, title: c.kind === "member" ? "Nothing wrong with this member?" : `Keep this ${it}?`, body: c.hidden ? "It becomes visible again. The report moves to Done." : "Nothing changes for the member. The report moves to Done.", done: c.kind === "member" ? "Report closed" : `The ${it} is kept` };
    case "hide": return { button: "Hide post", title: "Hide this post?", body: `Only ${name} can still see it. You can show it again from Done.`, done: "The post is hidden" };
    case "warn": return { button: "Warn member", title: `Warn ${name}?`, body: "The member reads your text in their notifications. Nothing is removed.", done: `${name} was warned` };
    case "remove": return { button: `Remove ${it}`, title: `Remove this ${it}?`, body: c.kind === "post" ? "The post is removed for everyone. The report and the photo stay in the history." : "The comment is removed for everyone. Its words stay in the history.", done: `The ${it} was removed`, danger: true };
    case "suspend": return { button: "Suspend member", title: `Suspend ${name}?`, body: "The member cannot use the account until the suspension ends.", done: `${name} is suspended`, danger: true };
  }
}
const REASON_LABEL: Partial<Record<Decision, string>> = { warn: "Text to the member (saved)", suspend: "Reason (saved, the member sees it)" };
const DAYS: { d: number | null; label: string }[] = [{ d: 7, label: "7 days" }, { d: 30, label: "30 days" }, { d: null, label: "Until I end it" }];

export default function CasePanel({ id, onClose, onDecided }: { id: string | null; onClose: () => void; onDecided: () => void }) {
  const q = useQuery({
    queryKey: ["admin-reports", "case", id],
    queryFn: () => deskCall<ReportCaseDetail>("admin_report_case", { _id: id }),
    enabled: !!id,
    retry: 1,
  });
  const c = q.data;
  const [pick, setPick] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState<number | null>(7);
  const [alsoRemove, setAlsoRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPick(null); setReason(""); setDays(7); setAlsoRemove(false); }, [id]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      toast({ title: "Done", description: await work() });
      onDecided();
      onClose();
    } catch (e) {
      toast({ title: "Not done", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
      void q.refetch();
    } finally { setBusy(false); }
  };
  const decide = () => {
    if (!c || !pick) return;
    void run(async () => {
      const r = await deskCall<{ already_gone: boolean }>("admin_report_decide", { _id: c.id, _decision: pick, _reason: reason.trim(), _days: pick === "suspend" ? days : null, _also_remove: pick === "suspend" && alsoRemove });
      return r.already_gone ? "It had been removed already. The report is closed." : ask(pick, c).done;
    });
  };
  const undo = () => { if (c) void run(async () => { await deskCall("admin_report_undo", { _id: c.id }); return c.decision === "hide" ? "The post is visible again" : "The suspension has ended"; }); };

  const page = c ? CASE_PAGE[c.kind] : undefined;
  const postId = c?.kind === "post" ? c.target_id : c?.snap.post_id;
  const a = c && pick ? ask(pick, c) : null;

  return (
    <AdminSidePanel open={!!id} onClose={() => { if (!busy) onClose(); }} wide testId="report-panel" title={c ? caseTitle(c) : "Report"} subtitle={c ? (c.status === "open" ? `Waiting ${ageText(c.first_at)}` : decidedText(c)) : "Loading…"}>
      {q.isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" /></div>}
      {q.error && <p className={cn(panelCls, "border-destructive p-4 text-sm")} role="alert">{(q.error as Error).message}</p>}
      {c && (
        <>
          {c.kind !== "comment" && c.kind !== "member" && (c.snap.large || c.snap.photo) && (
            <OptimizedImage src={(c.snap.large || c.snap.photo)!} alt="The reported photo" loading="eager" className="max-h-80 w-full rounded-xl bg-muted object-contain" />
          )}
          {c.snap.text && <blockquote className={cn(panelCls, "whitespace-pre-wrap break-words p-3 text-sm")}>{c.snap.text}</blockquote>}
          {!c.exists && c.kind !== "chat" && c.kind !== "shop" && <p className="text-sm text-muted-foreground">{c.kind === "member" ? "This account is gone." : `The ${NOUN[c.kind]} is no longer on the site. This is how it was reported.`}</p>}

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Reported by</dt>
            <dd>{c.people === 1 ? "1 person" : `${c.people} people`}, first one {ageText(c.first_at)}{c.first_at && ageText(c.first_at) !== "just now" ? " ago" : ""}</dd>
            <dt className="text-muted-foreground">Reasons</dt>
            <dd>{c.reasons.map((r) => `${reasonText(r.reason)} (${r.n})`).join(", ")}</dd>
            {c.member && (
              <>
                <dt className="text-muted-foreground">Before</dt>
                <dd>{c.past.warnings === 0 ? "No warnings" : c.past.warnings === 1 ? "1 warning" : `${c.past.warnings} warnings`}, {c.past.cases === 0 ? "no other reports" : c.past.cases === 1 ? "1 other report" : `${c.past.cases} other reports`}{c.past.removed > 0 ? `, ${c.past.removed} removed` : ""}{c.past.suspended ? ", suspended now" : ""}</dd>
              </>
            )}
          </dl>

          <ul className={cn(panelCls, "divide-y divide-border")} aria-label="Each report">
            {c.reports.map((r, i) => (
              <li key={i} className="px-3 py-2 text-sm">
                <div className="flex items-baseline justify-between gap-3"><span className="flex min-w-0 items-center gap-1 font-medium"><span className="truncate">{r.by ?? (r.by_id ? "A member" : "Automatic check")}</span>{r.by_id && <AutoBadge userId={r.by_id} only="verified" />}</span><span className="shrink-0 text-xs text-muted-foreground">{ageText(r.at)}</span></div>
                <p className="text-muted-foreground">{reasonText(r.reason)}{r.details ? `: ${r.details}` : ""}</p>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            {postId && c.exists && <Button asChild variant="outline" size="sm"><Link to={postPath(postId)} target="_blank"><ExternalLink />Open the post</Link></Button>}
            {c.member?.handle && <Button asChild variant="outline" size="sm"><Link to={`/${c.member.handle}`} target="_blank"><ExternalLink />Open the member</Link></Button>}
          </div>

          {c.status === "open" && page && <Button asChild><Link to={page.to}>{page.label}</Link></Button>}
          {c.status === "open" && !page && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Decision" data-testid="report-decisions">
              {caseDecisions(c).map((d) => {
                const x = ask(d, c);
                return <Button key={d} size="sm" variant={pick === d ? (x.danger ? "destructive" : "default") : "outline"} aria-pressed={pick === d} className={cn(x.danger && pick !== d && "border-destructive text-destructive hover:text-destructive")} onClick={() => setPick(d)} disabled={busy}>{x.button}</Button>;
              })}
            </div>
          )}
          {c.status === "open" && a && pick && (
            <section className={cn(panelCls, "space-y-3 p-4")} aria-label={a.title}>
              <div><p className="text-sm font-semibold">{a.title}</p><p className="text-sm text-muted-foreground">{a.body}</p></div>
              {pick === "suspend" && (
                <>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="How long">{DAYS.map((x) => <Chip key={x.label} className="min-h-9 px-3" on={days === x.d} onClick={() => setDays(x.d)}>{x.label}</Chip>)}</div>
                  {c.kind !== "member" && c.exists && <label className="flex items-center gap-2 text-sm"><Checkbox checked={alsoRemove} onCheckedChange={(v) => setAlsoRemove(v === true)} />Also remove the {NOUN[c.kind]}</label>}
                </>
              )}
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{REASON_LABEL[pick] ?? "Reason (saved)"}</span>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} data-testid="report-reason" />
              </label>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setPick(null)} disabled={busy}>Cancel</Button>
                <Button size="sm" variant={a.danger ? "destructive" : "default"} onClick={decide} disabled={busy || reason.trim().length < 3} data-testid="report-confirm">{busy && <Loader2 className="animate-spin" />}{a.button}</Button>
              </div>
            </section>
          )}
          {c.status === "done" && ((c.decision === "hide" && c.hidden) || (c.decision === "suspend" && c.past.suspended)) && (
            <Button variant="outline" size="sm" onClick={undo} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Undo2 />}{c.decision === "hide" ? "Show the post again" : "End the suspension"}</Button>
          )}
        </>
      )}
    </AdminSidePanel>
  );
}
