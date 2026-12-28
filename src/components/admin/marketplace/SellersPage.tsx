/**
 * Admin → Marketplace → Photographers (design approved 28 Dec): one row per photographer. Applications → Approve
 * (needs "ID and bank checked") / Turn down (reason) / Suspend (reason) / Take back, and each approved photographer's
 * own terms: commission, photo limit, cover picture, first on the shop page.
 */
import { useCallback, useEffect, useState } from "react";
import { Image as ImageIcon, Loader2, RefreshCw, Star } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { toast } from "@/hooks/core/use-toast";
import { memberPath } from "@/lib/urlHelpers";
import { setSeller, type SellerTerms } from "@/lib/marketplace/adminPage";
import {
  adminDecide, adminListSellers, decisionsFor, getSettings, marketErrorText,
  type AdminSellerRow, type MarketSettings, type SellerDecision, type SellerStatus,
} from "@/lib/marketplace/api";
import { Box, Btn, Hint, IconBtn, Picture, Tabs, Tag } from "./fields";
import { PicturePicker } from "./PicturePicker";

const DECISION_WORD: Record<SellerDecision, string> = { approve: "Approve", reject: "Turn down", suspend: "Suspend", reinstate: "Take back" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/** The cover button of an approved photographer (as drawn), or the round face of anyone else. */
function Face({ row, onPick }: { row: AdminSellerRow; onPick: () => void }) {
  if (row.status === "approved") {
    return (
      <button type="button" className="cov" aria-label="Change the cover picture" onClick={onPick}>
        {row.cover ? <Picture value={row.cover} /> : <ImageIcon size={20} aria-hidden />}
      </button>
    );
  }
  const letter = (row.full_name ?? "?").trim().slice(0, 1);
  return (
    <i className="av overflow-hidden" aria-hidden>
      {row.avatar_url ? <OptimizedImage src={row.avatar_url} alt="" className="h-full w-full object-cover" /> : letter}
    </i>
  );
}

/** An approved photographer's own commission and photo limit (an empty box means the normal one), and the star. */
function Terms({ row, normal, onSave, busy }: { row: AdminSellerRow; normal: MarketSettings | null; onSave: (p: SellerTerms) => void; busy: boolean }) {
  const [own, setOwn] = useState(row.own_commission === null ? "" : String(row.own_commission));
  const [limit, setLimit] = useState(row.own_limit === null ? "" : String(row.own_limit));
  const [err, setErr] = useState<string | null>(null);
  const num = (t: string) => (t.trim() === "" ? null : Number(t));
  const changed = num(own) !== row.own_commission || num(limit) !== row.own_limit;
  const save = () => {
    const a = num(own), b = num(limit);
    if ([a, b].some((x) => x !== null && !Number.isFinite(x))) { setErr("Write a number, or leave it empty."); return; }
    setErr(null);
    onSave({ own_commission: a, own_limit: b });
  };
  return (
    <>
      <label className="mini">Commission<span><input inputMode="decimal" value={own} placeholder={normal ? String(normal.commission_pct) : ""} onChange={(e) => setOwn(e.target.value)} />%</span></label>
      <label className="mini">Photo limit<span><input inputMode="numeric" value={limit} placeholder={normal ? String(normal.max_photos_per_seller) : ""} onChange={(e) => setLimit(e.target.value)} /></span></label>
      {changed && <Btn tone="go" disabled={busy} onClick={save}>Save</Btn>}
      <IconBtn label={row.star ? "Not first any more" : "Show first on the shop page"} aria-pressed={row.star} disabled={busy} onClick={() => onSave({ star: !row.star })}><Star size={18} className="ic" aria-hidden /></IconBtn>
      {err && <small role="alert" className="basis-full !text-destructive">{err}</small>}
    </>
  );
}

function DecideDialog({ row, decision, onClose, onDone }: {
  row: AdminSellerRow; decision: SellerDecision; onClose: () => void; onDone: () => void;
}) {
  const [kyc, setKyc] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsKyc = decision === "approve" || decision === "reinstate";
  const needsNote = decision === "reject" || decision === "suspend";
  const go = async () => {
    setErr(null);
    if (needsKyc && !kyc) { setErr("Tick \"ID and bank checked\" first."); return; }
    if (needsNote && !note.trim()) { setErr("Write the reason. The member sees it."); return; }
    setBusy(true);
    try {
      await adminDecide(row.user_id, decision, kyc, note);
      toast({ title: `${DECISION_WORD[decision]}: done`, description: row.full_name ?? row.legal_name });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{DECISION_WORD[decision]} <MemberName userId={row.user_id} name={row.full_name ?? row.legal_name} />?</DialogTitle>
          <DialogDescription>
            Legal name {row.legal_name}, PAN ending {row.pan_last4}, applied {day(row.applied_at)}
          </DialogDescription>
        </DialogHeader>
        {needsKyc && (
          <div className="flex items-start gap-2">
            <Checkbox id="mp-kyc" checked={kyc} onCheckedChange={(v) => setKyc(v === true)} className="mt-0.5" />
            <Label htmlFor="mp-kyc" className="text-sm font-normal leading-snug">
              ID and bank checked: the PAN ending {row.pan_last4} belongs to {row.legal_name}, and their Wallet bank account is in the same name.
            </Label>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="mp-note">{needsNote ? "Reason (shown to them)" : "Note (optional, shown to them)"}</Label>
          <Textarea id="mp-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={needsNote ? "destructive" : "default"} onClick={() => void go()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {DECISION_WORD[decision]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const FILTERS = [["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Turned down"], ["suspended", "Suspended"], ["all", "All"]] as const;
type FilterKey = SellerStatus | "all";

function Row({ r, normal, onDecide, onChanged }: { r: AdminSellerRow; normal: MarketSettings | null; onDecide: (d: SellerDecision) => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false), [pick, setPick] = useState(false), [err, setErr] = useState<string | null>(null);
  const save = async (patch: SellerTerms) => {
    setBusy(true); setErr(null);
    try { await setSeller(r.user_id, patch); toast({ title: "Saved" }); onChanged(); } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  const link = memberPath(r.handle);
  return (
    <li>
      <Face row={r} onPick={() => setPick(true)} />
      <div className="gr">
        <b><MemberName userId={r.user_id} name={r.full_name ?? "Deleted account"} /></b>
        {link && <small><a href={link} target="_blank" rel="noreferrer" className="hover:underline">@{r.handle}</a></small>}
        {r.about_work && <small className="whitespace-pre-line">{r.about_work}</small>}
        <small>Legal name {r.legal_name}, PAN ending {r.pan_last4}</small>
        <small>
          Applied {day(r.applied_at)}, agreement {r.agreement_version}{r.kyc_checked ? ", ID and bank checked" : ""}
          {r.reviewed_at ? `, decided ${day(r.reviewed_at)}` : ""}
        </small>
        {r.status === "approved" && <small>{r.photos_live} on sale, {r.sold} sold</small>}
        {r.admin_note && <small>Note: {r.admin_note}</small>}
      </div>
      {r.status === "approved" && <Terms key={`${r.own_commission}/${r.own_limit}`} row={r} normal={normal} busy={busy} onSave={(p) => void save(p)} />}
      {(r.status === "rejected" || r.status === "suspended") && <Tag tone="bad">{r.status === "suspended" ? "Suspended" : "Turned down"}</Tag>}
      {decisionsFor(r.status).map((d) => (
        <Btn key={d} tone={d === "approve" && r.status === "pending" ? "go" : undefined} onClick={() => onDecide(d)}>
          {r.status === "rejected" && d === "approve" ? "Take back" : DECISION_WORD[d]}
        </Btn>
      ))}
      {err && <small role="alert" className="basis-full !text-destructive">{err}</small>}
      {pick && <PicturePicker value={r.cover ?? ""} onPick={(v) => void save({ cover: v })} onClose={() => setPick(false)} />}
    </li>
  );
}

export function SellersPage() {
  const [filter, setFilter] = useState<FilterKey>("pending");
  const [rows, setRows] = useState<AdminSellerRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [normal, setNormal] = useState<MarketSettings | null>(null);
  useEffect(() => { getSettings().then(setNormal, () => undefined); }, []);
  const [acting, setActing] = useState<{ row: AdminSellerRow; decision: SellerDecision } | null>(null);

  const load = useCallback(async () => {
    try { setRows(await adminListSellers(filter === "all" ? null : filter)); setErr(null); } catch (e) { setErr(marketErrorText(e)); setRows([]); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <Tabs<FilterKey> label="Photographer status" value={filter} onPick={(k) => { if (k !== filter) { setRows(null); setFilter(k); } }} options={FILTERS} />
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <Box title="Photographers" action={<IconBtn label="Refresh" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>}>
        {rows === null ? <Loader2 className="animate-spin" aria-label="Loading photographers" />
          : rows.length === 0 ? <Hint>No photographers here.</Hint>
          : <ul className="rows men">{rows.map((r) => <Row key={r.user_id} r={r} normal={normal} onDecide={(decision) => setActing({ row: r, decision })} onChanged={() => void load()} />)}</ul>}
      </Box>
      <Hint>Own commission: leave it empty for the normal one. A change applies to new sales only.</Hint>
      {acting && (
        <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />
      )}
    </>
  );
}
