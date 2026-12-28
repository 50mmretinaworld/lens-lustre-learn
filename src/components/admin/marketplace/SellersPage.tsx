/**
 * Admin → Marketplace → Photographers: applications → Approve (needs "ID and bank checked") / Turn down (reason) / Suspend /
 * Reinstate, and each photographer's own terms: commission, photo limit, cover picture, first on the shop page.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Star } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { memberPath } from "@/lib/urlHelpers";
import { setSeller, type SellerTerms } from "@/lib/marketplace/adminPage";
import {
  adminDecide, adminListSellers, decisionsFor, getSettings, marketErrorText,
  type AdminSellerRow, type MarketSettings, type SellerDecision, type SellerStatus,
} from "@/lib/marketplace/api";
import { Btn, IconBtn, Labeled, Picture } from "./fields";
import { PicturePicker } from "./PicturePicker";

/** An approved photographer's own terms. An empty box means the normal one. */
function Terms({ row, normal, onDone }: { row: AdminSellerRow; normal: MarketSettings | null; onDone: () => void }) {
  const [own, setOwn] = useState(row.own_commission === null ? "" : String(row.own_commission));
  const [limit, setLimit] = useState(row.own_limit === null ? "" : String(row.own_limit));
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [pick, setPick] = useState(false);
  const save = async (patch: SellerTerms) => {
    setBusy(true); setErr(null);
    try { await setSeller(row.user_id, patch); toast({ title: "Saved" }); onDone(); } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  const num = (t: string) => (t.trim() === "" ? null : Number(t));
  const changed = num(own) !== row.own_commission || num(limit) !== row.own_limit;
  return (
    <div className="flex flex-wrap items-end gap-3 pt-2">
      <button type="button" className="cov" aria-label="Change the cover picture" onClick={() => setPick(true)}>{row.cover ? <Picture value={row.cover} /> : <span className="text-xs">Cover</span>}</button>
      <div className="w-32"><Labeled label="Commission %">{(id) => <input id={id} inputMode="decimal" value={own} placeholder={normal ? String(normal.commission_pct) : ""} onChange={(e) => setOwn(e.target.value)} />}</Labeled></div>
      <div className="w-32"><Labeled label="Photo limit">{(id) => <input id={id} inputMode="numeric" value={limit} placeholder={normal ? String(normal.max_photos_per_seller) : ""} onChange={(e) => setLimit(e.target.value)} />}</Labeled></div>
      {changed && <Btn tone="go" disabled={busy} onClick={() => { const a = num(own), b = num(limit); if ([a, b].some((x) => x !== null && !Number.isFinite(x))) setErr("Write a number, or leave it empty."); else void save({ own_commission: a, own_limit: b }); }}>Save</Btn>}
      <IconBtn label={row.star ? "Not first any more" : "Show first on the shop page"} aria-pressed={row.star} disabled={busy} onClick={() => void save({ star: !row.star })}><Star size={18} className="ic" aria-hidden /></IconBtn>
      {err && <p role="alert" className="basis-full text-sm text-destructive">{err}</p>}
      {pick && <PicturePicker value={row.cover ?? ""} onPick={(v) => void save({ cover: v })} onClose={() => setPick(false)} />}
    </div>
  );
}

const STATUS_WORD: Record<SellerStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Turned down", suspended: "Suspended" };
const DECISION_WORD: Record<SellerDecision, string> = { approve: "Approve", reject: "Turn down", suspend: "Suspend", reinstate: "Reinstate" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

// ── Sellers ────────────────────────────────────────────────────────────────────────────────────────────────────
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
            Legal name {row.legal_name} · PAN ending {row.pan_last4} · applied {day(row.applied_at)}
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

export function SellersPage() {
  const [filter, setFilter] = useState<SellerStatus | null>("pending");
  const [rows, setRows] = useState<AdminSellerRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [normal, setNormal] = useState<MarketSettings | null>(null);
  useEffect(() => { getSettings().then(setNormal, () => undefined); }, []);
  const [acting, setActing] = useState<{ row: AdminSellerRow; decision: SellerDecision } | null>(null);

  const load = useCallback(async () => {
    try { setRows(await adminListSellers(filter)); setErr(null); } catch (e) { setErr(marketErrorText(e)); setRows([]); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const filters: Array<[SellerStatus | null, string]> = [["pending", "Waiting"], ["approved", "Approved"], ["rejected", "Turned down"], ["suspended", "Suspended"], [null, "All"]];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {filters.map(([k, label]) => <Chip key={label} on={filter === k} onClick={() => { if (k !== filter) { setRows(null); setFilter(k); } }}>{label}</Chip>)}
        <Button variant="ghost" size="sm" onClick={() => void load()} className="ml-auto"><RefreshCw /> Refresh</Button>
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {rows === null ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <Panel className="p-6 text-center text-sm text-muted-foreground">No applications here.</Panel>
      ) : (
        <Panel divided>
          {rows.map((r) => (
            <div key={r.user_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <div className="flex min-w-0 flex-1 gap-3">
                <Avatar className="h-10 w-10 shrink-0">
                  {r.avatar_url && <AvatarImage src={r.avatar_url} alt="" />}
                  <AvatarFallback>{(r.full_name ?? r.legal_name).slice(0, 1).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <MemberName userId={r.user_id} name={r.full_name ?? "—"} className="font-medium" />
                    {memberPath(r.handle) && (
                      <a href={memberPath(r.handle) ?? undefined} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground hover:underline">@{r.handle}</a>
                    )}
                    <Badge variant={r.status === "approved" ? "default" : r.status === "pending" ? "secondary" : "destructive"}>{STATUS_WORD[r.status]}</Badge>
                  </div>
                  <p className="text-sm">Legal name: {r.legal_name} · PAN ending <span className="font-mono">{r.pan_last4}</span></p>
                  <p className="text-sm text-muted-foreground">
                    Applied {day(r.applied_at)} · agreement {r.agreement_version}{r.kyc_checked ? " · ID and bank checked" : ""}
                    {r.reviewed_at ? ` · decided ${day(r.reviewed_at)}` : ""}
                  </p>
                  {r.about_work && <p className="whitespace-pre-line text-sm">{r.about_work}</p>}
                  {r.status === "approved" && <p className="text-sm text-muted-foreground">{r.photos_live} on sale · {r.sold} sold</p>}
                  {r.status === "approved" && <Terms key={`${r.own_commission}/${r.own_limit}`} row={r} normal={normal} onDone={() => void load()} />}
                  {r.admin_note && <p className="text-sm text-muted-foreground">Note: {r.admin_note}</p>}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {decisionsFor(r.status).map((d) => (
                  <Button key={d} size="sm" variant={d === "reject" || d === "suspend" ? "outline" : "default"} onClick={() => setActing({ row: r, decision: d })}>
                    {DECISION_WORD[d]}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </Panel>
      )}
      <p className="hint">Own commission: leave it empty for the normal one. A change applies to new sales only.</p>
      {acting && (
        <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />
      )}
    </div>
  );
}
