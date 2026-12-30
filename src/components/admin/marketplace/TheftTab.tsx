/**
 * Admin → Marketplace → Copies and reports (drawing "Admin: Copies and reports", approved by the Owner 29 Dec 2026; SQL
 * 20261224_8070 and 20261229_8310).
 *
 * LOOK-ALIKES (CopiesBox): the theft scan (preview job, once an hour) compares every member photo with the photos on sale.
 * REPORTS from /marketplace/report: oldest first, with the time that is left (24 hours to look, 15 days to decide; IT
 *   Rules 2021). admin_mp_report_decide(in_review / actioned / rejected, note) records the decision (the reporter sees
 *   it) and nothing else. So "Take off sale" also hides the photo first (admin_mp_photo_edit { state: "hidden", reason }, as
 *   Photos → Hide does; it can be put back there). "Keep on sale" closes it with no action. A report about use
 *   elsewhere, or with no photo, has "Action taken" / "Close, no action" instead: hiding is not the fix.
 */
import "@/styles/mp-J.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Loader2, RefreshCw } from "lucide-react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { editPhoto } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { photoShopPath } from "@/lib/marketplace/shop";
import {
  adminReportsList, arrivedWords, decideReport, REPORT_STATUS_WORDS, REPORTS_PAGE, timeLeft,
  type AdminReport, type ReportKind, type ReportSort, type ReportsPage, type ReportStatus,
} from "@/lib/marketplace/theft";
import { CopiesBox, Person } from "./CopiesBox";
import { Box, Btn, Hint, IconBtn, Picture, Tabs, Tag } from "./fields";

type Ask = ReturnType<typeof useConfirmAction>["confirm"];

const KIND: Record<ReportKind, string> = {
  stolen_elsewhere: "Used somewhere without a licence",
  not_the_owner: "Copyright: the seller is not the owner",
  licence_misuse: "A licence used beyond what it allows",
  other: "Something else",
};

/** What the photographer reads. With a reason the money of its sales waits until our team decides (SQL 20261230_8380). */
const REPORTED = "Somebody reported this photo. Our team is looking at it.";
/** Hides a photo on sale. A photo that is not on sale (removed, waiting or turned down) has nothing to hide. */
async function takeOffSale(photo: string): Promise<void> {
  try {
    await editPhoto(photo, { state: "hidden", reason: REPORTED });
  } catch (e) {
    if (!/MP-EDIT-0(0[36]|10)/.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}

interface Choice { label: string; go?: boolean; danger?: boolean; ask?: string; done: string; run: (note: string) => Promise<void> }

/** The note and the decision buttons of one report. */
function Decide({ name, max, choices, confirm, onDone }: { name: string; max: number; choices: Choice[]; confirm: Ask; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = (c: Choice) => {
    const n = note.trim();
    if (n.length < 3) { setErr("Write a short note first: what you saw and did."); return; }
    const act = async () => {
      setBusy(true); setErr(null);
      try { await c.run(n); toast({ title: c.done }); onDone(); } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
    };
    if (c.ask) confirm({ title: `${c.label}: ${name}?`, description: c.ask, confirmLabel: c.label, variant: c.danger ? "destructive" : "default", onConfirm: act });
    else void act();
  };
  return (
    <div className="flex basis-full flex-wrap items-center gap-2">
      <input className="min-w-0 flex-1 basis-56" value={note} maxLength={max} placeholder="Note: what you saw and did" aria-label={`Note about ${name}`}
        onChange={(e) => { setNote(e.target.value); setErr(null); }} />
      {choices.map((c) => <Btn key={c.label} tone={c.go ? "go" : undefined} disabled={busy} onClick={() => pick(c)}>{c.label}</Btn>)}
      {busy && <Loader2 className="animate-spin" aria-label="Saving" />}
      {err && <small role="alert" className="basis-full !text-destructive">{err}</small>}
    </div>
  );
}

const REPORT_TABS = [["new", "New"], ["in_review", "Being looked at"], ["actioned", "Action taken"], ["rejected", "Closed"], ["all", "All"]] as const;
type ReportTab = (typeof REPORT_TABS)[number][0];

function choicesFor(r: AdminReport): Choice[] {
  const save = (s: "in_review" | "actioned" | "rejected") => (n: string) => decideReport(r.id, s, n);
  const look: Choice[] = r.status === "new" ? [{ label: "Looking at it", done: "Marked as being looked at", run: save("in_review") }] : [];
  const photo = r.photo_id;
  if (photo && (r.kind === "not_the_owner" || r.kind === "other")) {
    return [
      { label: "Take off sale", go: true, danger: true, done: "Taken off sale",
        ask: "The photo is hidden from the shop at once and the report is closed as action taken, with your note. The person who reported sees it. You can put the photo back in Photos, Hidden.",
        run: async (n) => { await takeOffSale(photo); await decideReport(r.id, "actioned", n); } },
      { label: "Keep on sale", done: "Kept on sale",
        ask: "The report is closed with no action and your note. The photo stays on sale. The person who reported sees it. This cannot be changed here afterwards.",
        run: save("rejected") },
      ...look,
    ];
  }
  return [
    { label: "Action taken", go: true, done: "Saved: action taken",
      ask: "The report is closed as action taken, with your note. Nothing on the site changes by itself. The person who reported sees it. This cannot be changed here afterwards.",
      run: save("actioned") },
    { label: "Close, no action", done: "Closed, no action",
      ask: "The report is closed with no action and your note. The person who reported sees it. This cannot be changed here afterwards.",
      run: save("rejected") },
    ...look,
  ];
}

function Reports({ confirm }: { confirm: Ask }) {
  const [tab, setTab] = useState<ReportTab>("new");
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [sort, setSort] = useState<ReportSort>("old");
  const [page, setPage] = useState<ReportsPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const turn = useRef(0);
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  useVisibilityInterval(() => setNow(Date.now()), 60_000, { runOnVisible: true });
  const load = useCallback(async (limit = REPORTS_PAGE) => {
    const mine = ++turn.current;
    setError(null);
    try {
      const p = await adminReportsList(tab === "all" ? null : (tab as ReportStatus), asked, sort, limit);
      if (mine === turn.current) { setPage(p); setNow(Date.now()); }
    } catch (e) { if (mine === turn.current) { setError(marketErrorText(e)); setPage({ total: 0, counts: {}, rows: [] }); } }
  }, [tab, asked, sort]);
  useEffect(() => { void load(); }, [load]);
  const rows = page?.rows;
  return (
    <Box title="Reports from people" action={<IconBtn label="Refresh the reports" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>}>
      <div className="mpj-find">
        <input type="search" className="mpj-q" value={q} maxLength={120} placeholder="Photo, licence number or e-mail" aria-label="Search the reports" onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Order of the reports" value={sort} onChange={(e) => setSort(e.target.value as ReportSort)}><option value="old">Oldest first</option><option value="new">Newest first</option></select>
      </div>
      <Tabs<ReportTab> label="Reports to show" value={tab} onPick={setTab} options={REPORT_TABS.map(([k, t]) => [k, page?.counts[k] ? `${t} ${page.counts[k]}` : t] as const)} />
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && <Loader2 className="animate-spin" aria-label="Loading reports" />}
      {rows?.length === 0 && !error && <Hint>{asked ? "Nothing found." : "Nothing here."}</Hint>}
      {rows && rows.length > 0 && (
        <ul className="rows">{rows.map((r) => {
          const left = timeLeft(r, now);
          return (
            <li key={r.id} className="flex-wrap">
              <span className="cov">{r.preview_key ? <Picture value={r.preview_key} /> : <ImageOff size={20} aria-hidden />}</span>
              <div className="gr">
                <b>{r.photo_id ? <Link to={photoShopPath(r.photo_id)} className="hover:underline">{r.photo_title ?? "A removed photo"}</Link> : KIND[r.kind]}</b>
                <small className="whitespace-pre-line">{`"${r.details}" ${arrivedWords(r.created_at, now)}`}</small>
                <small>{KIND[r.kind]}{r.seller_id && <>. On sale by <Person id={r.seller_id} name={r.seller_name} handle={r.seller_handle} /></>}</small>
                <small>From <Person id={r.reporter} name={r.reporter_name} handle={r.reporter_handle} />{r.contact_email && <>, {r.contact_email}</>}</small>
                {r.licence_no && <small>Licence <b>{r.licence_no}</b></small>}
                {r.where_url && <small className="break-all">Seen at <a href={r.where_url} target="_blank" rel="noopener noreferrer nofollow" className="underline">{r.where_url}</a></small>}
                {r.admin_note && <small>Note: {r.admin_note}</small>}
              </div>
              {r.status !== "new" && <Tag tone={r.status === "actioned" ? "ok" : undefined}>{REPORT_STATUS_WORDS[r.status]}</Tag>}
              {left && <Tag tone={left.late ? "bad" : "ok"}>{left.words}</Tag>}
              {(r.status === "new" || r.status === "in_review") && <Decide name={r.photo_title ?? KIND[r.kind]} max={1000} confirm={confirm} onDone={() => void load()} choices={choicesFor(r)} />}
            </li>
          );
        })}</ul>
      )}
      {page && rows && page.total > rows.length && <div className="mpj-row"><Btn onClick={() => void load(rows.length + REPORTS_PAGE)}>Show more</Btn></div>}
      <Hint>From the report page. Mark each one "Looking at it" within 24 hours and decide within 15 days (IT Rules 2021).</Hint>
    </Box>
  );
}

export default function TheftTab() {
  const { confirm, dialogProps } = useConfirmAction();
  return (
    <>
      <CopiesBox />
      <Reports confirm={confirm} />
      <ConfirmDialog {...dialogProps} />
    </>
  );
}
