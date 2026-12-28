/**
 * Admin → Marketplace → Copies and reports (Photo Marketplace step 8, 20261224_8070; new look approved by the Owner, 28 Dec 2026).
 * The decision buttons sit in each row, with a note the database requires (3 letters at least) and a confirmation, as a
 * decision cannot be changed here afterwards.
 *
 * LOOK-ALIKES: the theft scan (preview job, once an hour) compares every member photo with the photos on sale.
 *   "It is a copy" / "Not a copy" = admin_mp_theft_decide(confirmed / dismissed, note): it records the decision and the
 *   note in the activity log and ends the payout hold an open match puts on that photo. It changes no post and no photo:
 *   the admin opens the post and removes it with the normal moderation tools.
 * REPORTS from /marketplace/report: admin_mp_report_decide(in_review / actioned / rejected, note) records the decision
 *   (the reporter sees it) and nothing else. So "Take off sale" also hides the photo first (admin_mp_photo_edit
 *   { hidden: true }, as Photos → Hide does; it can be put back there). "Keep on sale" closes it with no action.
 *   A report about use elsewhere, or with no photo, has "Action taken" / "Close, no action" instead: hiding is not the fix.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, ImageOff, Loader2, RefreshCw } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { editPhoto } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { previewUrl } from "@/lib/marketplace/photos";
import { photoShopPath } from "@/lib/marketplace/shop";
import {
  adminReports, adminTheftFlags, decideReport, decideTheft, FLAG_KIND_WORDS, foundPath, likeness, REPORT_STATUS_WORDS,
  type AdminReport, type FlagStatus, type ReportKind, type ReportStatus, type TheftFlag,
} from "@/lib/marketplace/theft";
import { Box, Btn, Hint, IconBtn, Tabs, Tag } from "./fields";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;
type Ask = ReturnType<typeof useConfirmAction>["confirm"];

const KIND: Record<ReportKind, string> = {
  stolen_elsewhere: "Used somewhere without a licence",
  not_the_owner: "Copyright: the seller is not the owner",
  licence_misuse: "A licence used beyond what it allows",
  other: "Something else",
};

/** Hides a photo on sale. A photo that is not on sale (removed, waiting or turned down) has nothing to hide. */
async function takeOffSale(photo: string): Promise<void> {
  try {
    await editPhoto(photo, { hidden: true });
  } catch (e) {
    if (!/MP-EDIT-00[36]/.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}

interface Choice { label: string; go?: boolean; danger?: boolean; ask?: string; done: string; run: (note: string) => Promise<void> }

/** The note and the decision buttons of one row. */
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

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  return <span className="cov">{src ? <OptimizedImage src={src} alt={alt} loading="lazy" /> : <ImageOff size={20} aria-hidden />}</span>;
}

/** One list with its filter and a refresh; `fetch` changes with the filter. */
function useList<T>(fetch: () => Promise<T[]>) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setRows(null); setError(null);
    try { setRows(await fetch()); } catch (e) { setError(marketErrorText(e)); setRows([]); }
  }, [fetch]);
  useEffect(() => { void load(); }, [load]);
  return { rows, error, load };
}

const FLAG_TABS = [["open", "To check"], ["confirmed", "Copies"], ["dismissed", "Not a copy"], ["all", "All"]] as const;
const REPORT_TABS = [["new", "New"], ["in_review", "Being looked at"], ["actioned", "Action taken"], ["rejected", "Closed"], ["all", "All"]] as const;
type FlagTab = (typeof FLAG_TABS)[number][0];
type ReportTab = (typeof REPORT_TABS)[number][0];

function Matches({ confirm }: { confirm: Ask }) {
  const [tab, setTab] = useState<FlagTab>("open");
  const fetch = useCallback(() => adminTheftFlags(tab === "all" ? null : (tab as FlagStatus)), [tab]);
  const { rows, error, load } = useList(fetch);
  return (
    <Box title="Pictures that look the same" action={<IconBtn label="Refresh the look-alikes" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>}>
      <Tabs<FlagTab> label="Look-alikes to show" value={tab} onPick={setTab} options={FLAG_TABS} />
      {error && <Bad>{error}</Bad>}
      {!rows && <Loader2 className="animate-spin" aria-label="Loading look-alikes" />}
      {rows?.length === 0 && <Hint>Nothing here.</Hint>}
      {rows && rows.length > 0 && (
        <ul className="rows">{rows.map((f) => {
          const where = foundPath(f);
          return (
            <li key={f.id} className="flex-wrap">
              <Thumb src={previewUrl(f.preview_key)} alt={`On sale: ${f.photo_title}`} />
              <Thumb src={f.found_url} alt="The picture found on 50mm Retina World" />
              <div className="gr">
                <b><Link to={photoShopPath(f.photo_id)} className="hover:underline">{f.photo_title}</Link></b>
                <small>
                  Found in {FLAG_KIND_WORDS[f.kind]} by{" "}
                  {f.uploader ? <MemberName userId={f.uploader} name={f.uploader_name ?? "a member"} /> : "a deleted account"}, {stamp(f.created_at)}
                </small>
                <small>{likeness(f.distance)} ({f.distance} of 64). On sale by <MemberName userId={f.seller_id} name={f.seller_name ?? "a photographer"} /></small>
                {f.licensed && <small>The uploader bought a licence for this photo.</small>}
                {f.note && <small>Note: {f.note}</small>}
              </div>
              {where && <Link to={where} className="b"><ExternalLink size={18} aria-hidden />Open</Link>}
              {f.status !== "open" && <Tag tone={f.status === "confirmed" ? "bad" : "ok"}>{f.status === "confirmed" ? "It is a copy" : "Not a copy"}</Tag>}
              {f.status === "open" && (
                <Decide name={f.photo_title} max={500} confirm={confirm} onDone={() => void load()} choices={[
                  { label: "It is a copy", go: true, danger: true, done: "Saved: it is a copy",
                    ask: "This records your decision and note in the activity log; it cannot be changed here afterwards. It removes nothing: remove the copy itself with the normal tools.",
                    run: (n) => decideTheft(f.id, "confirmed", n) },
                  { label: "Not a copy", done: "Saved: not a copy",
                    ask: "This records your decision and note in the activity log; it cannot be changed here afterwards.",
                    run: (n) => decideTheft(f.id, "dismissed", n) },
                ]} />
              )}
            </li>
          );
        })}</ul>
      )}
      <Hint>Once an hour the site compares member photos, new and old, with the photos on sale. The seller's own uploads are never listed. Open the post, remove it with the normal tools if it is a copy, then decide here.</Hint>
    </Box>
  );
}

function Reports({ confirm }: { confirm: Ask }) {
  const [tab, setTab] = useState<ReportTab>("new");
  const fetch = useCallback(() => adminReports(tab === "all" ? null : (tab as ReportStatus)), [tab]);
  const { rows, error, load } = useList(fetch);
  const choices = (r: AdminReport): Choice[] => {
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
  };
  return (
    <Box title="Reports from people" action={<IconBtn label="Refresh the reports" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>}>
      <Tabs<ReportTab> label="Reports to show" value={tab} onPick={setTab} options={REPORT_TABS} />
      {error && <Bad>{error}</Bad>}
      {!rows && <Loader2 className="animate-spin" aria-label="Loading reports" />}
      {rows?.length === 0 && <Hint>Nothing here.</Hint>}
      {rows && rows.length > 0 && (
        <ul className="rows">{rows.map((r) => {
          const name = r.photo_title ?? KIND[r.kind];
          return (
            <li key={r.id} className="flex-wrap">
              <div className="gr">
                <b>{r.photo_id ? <Link to={photoShopPath(r.photo_id)} className="hover:underline">{r.photo_title ?? "A removed photo"}</Link> : KIND[r.kind]}</b>
                <small className="whitespace-pre-line">“{r.details}”</small>
                <small>{stamp(r.created_at)}, {KIND[r.kind]}</small>
                <small>From <MemberName userId={r.reporter} name={r.reporter_name ?? "a member"} />{r.contact_email && <>, {r.contact_email}</>}</small>
                {r.licence_no && <small>Licence <span className="font-mono">{r.licence_no}</span></small>}
                {r.where_url && <small className="break-all">Seen at <a href={r.where_url} target="_blank" rel="noopener noreferrer nofollow" className="underline">{r.where_url}</a></small>}
                {r.admin_note && <small>Note: {r.admin_note}</small>}
              </div>
              {r.status !== "new" && <Tag tone={r.status === "actioned" ? "ok" : undefined}>{REPORT_STATUS_WORDS[r.status]}</Tag>}
              {(r.status === "new" || r.status === "in_review") && <Decide name={name} max={1000} confirm={confirm} onDone={() => void load()} choices={choices(r)} />}
            </li>
          );
        })}</ul>
      )}
      <Hint>From the report page. Mark each one “Looking at it” within 24 hours and decide within 15 days (IT Rules 2021).</Hint>
    </Box>
  );
}

export default function TheftTab() {
  const { confirm, dialogProps } = useConfirmAction();
  return (
    <>
      <Matches confirm={confirm} />
      <Reports confirm={confirm} />
      <ConfirmDialog {...dialogProps} />
    </>
  );
}
