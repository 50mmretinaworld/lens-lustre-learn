/**
 * Admin → Marketplace → Orders (Photo Marketplace step 4, 20261224_8040; design approved 28 Dec).
 * One table: every order with its money snapshot (paid − fee − commission = photographer), and the past sales made
 * outside the site. Paid orders are never edited; the actions are "Send link again" and Refund, which
 * admin_mp_order_refund checks again (admin role, paid/released only, reason) and records in the activity log. The
 * buyer's money itself is returned in the Razorpay dashboard. Below 600 px wide the table stacks (class "stack").
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { mailBuyer, type PastSale } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { adminOrders, adminRefund, type AdminOrder, type OrderStatus } from "@/lib/marketplace/orders";
import { adminPhotos } from "@/lib/marketplace/photos";
import { Btn, Hint, IconBtn, Picture, Tabs, Tag } from "./fields";

const FILTERS = [["all", "All"], ["paid", "Held"], ["released", "In Wallet"], ["refunded", "Refunded"], ["created", "Not paid"]] as const;
type FilterKey = OrderStatus | "all";
const STATE_WORD: Record<OrderStatus, string> = { created: "Not paid", expired: "Not paid, closed", paid: "Held", released: "In Wallet", refunded: "Refunded" };
const CHANNEL_WORD: Record<AdminOrder["channel"], string> = { web: "Website", android: "Android app", ios: "iPhone app" };
const stamp = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const dayWord = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function RefundDialog({ row, onClose, onDone }: { row: AdminOrder; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    if (!note.trim()) { setErr("Write the reason."); return; }
    setBusy(true);
    try {
      await adminRefund(row.id, note);
      toast({ title: "Order marked refunded" });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Refund {row.licence_no}</DialogTitle>
          <DialogDescription>
            The licence stops working and the photographer is not paid for it
            {row.status === "released" && row.wallet_usd != null ? ` ($${row.wallet_usd.toFixed(2)} is taken back from their Wallet)` : ""}.
            Return the buyer's {formatMinor(row.paid_minor, row.currency)} in the Razorpay dashboard{row.gateway_payment_id ? ` (payment ${row.gateway_payment_id})` : ""}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-refund-note">Reason (kept in the activity log)</Label>
          <Textarea id="mp-refund-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={() => void go()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Refund
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrderRow({ o, preview, onMail, onRefund }: { o: AdminOrder; preview: string | null | undefined; onMail: () => void; onRefund: () => void }) {
  const m = (minor: number) => formatMinor(minor, o.currency);
  const paid = o.paid_at != null;
  const live = o.status === "paid" || o.status === "released";
  return (
    <tr>
      <td className="im"><Picture value={preview} /></td>
      <td data-l="Order">
        <b>{o.licence_no ?? "No licence yet"}</b>
        <small>{stamp(o.paid_at ?? o.created_at)}, {o.licence === "standard" ? "Standard" : "Extended"}</small>
        <small>{o.title}, {CHANNEL_WORD[o.channel]}{paid ? `, downloads ${o.downloads} of 5` : ""}</small>
      </td>
      <td data-l="Buyer">{o.buyer_id ? <MemberName userId={o.buyer_id} name={o.buyer_name ?? "Deleted account"} /> : "Deleted account"}</td>
      <td data-l="Paid">{m(o.paid_minor)}{paid && <small>Fee {m(o.fee_minor)}</small>}</td>
      <td data-l="50mm">{paid && <>{m(o.commission_minor)}<small>{o.commission_pct}%</small></>}</td>
      <td data-l="Photographer">
        {paid && m(o.photographer_minor)}
        <small>{o.seller_id ? <MemberName userId={o.seller_id} name={o.seller_name ?? "Deleted account"} /> : "Deleted account"}</small>
        {o.wallet_usd != null && <small>Wallet ${o.wallet_usd.toFixed(2)}{o.usd_rate ? ` at ₹${o.usd_rate} for $1` : ""}</small>}
      </td>
      <td data-l="State">
        <Tag tone={o.status === "released" ? "ok" : o.status === "refunded" ? "bad" : undefined}>{STATE_WORD[o.status]}</Tag>
        {o.refund_note && <small>Reason: {o.refund_note}</small>}
      </td>
      <td className="act">{live && <><Btn onClick={onMail}>Send link again</Btn><Btn onClick={onRefund}>Refund</Btn></>}</td>
    </tr>
  );
}

function PastRow({ x, onRemove }: { x: PastSale; onRemove: () => void }) {
  return (
    <tr>
      <td className="im"><Picture value={x.preview_key} /></td>
      <td data-l="Order"><b>Bill {x.bill_no}</b><small>{dayWord(x.sold_on)}</small><small>{x.title}</small></td>
      <td data-l="Buyer">{x.buyer}</td>
      <td data-l="Paid">{formatMinor(Number(x.amount_minor), x.currency)}</td>
      <td data-l="50mm"></td>
      <td data-l="Photographer">Outside the site</td>
      <td data-l="State">{x.removed ? <Tag tone="bad">Removed</Tag> : <Tag>Past sale</Tag>}</td>
      <td className="act">{!x.removed && <Btn onClick={onRemove}>Remove</Btn>}</td>
    </tr>
  );
}

/**
 * `query` (small letters) looks in the licence number, the photo and both names. `past` are the past sales already
 * found by the same words; they show under "All" only (they have no order state).
 */
export default function OrdersTab({ query = "", past = [], onRemovePast }: { query?: string; past?: PastSale[]; onRemovePast?: (x: PastSale) => void }) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const [rows, setRows] = useState<AdminOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<AdminOrder | null>(null);
  const [previews, setPreviews] = useState<Map<string, string | null>>(new Map());

  const load = useCallback(async () => {
    setRows(null);
    setError(null);
    try { setRows(await adminOrders(filter === "all" ? null : filter)); } catch (e) { setError(marketErrorText(e)); }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);
  // The small picture of each photo. Without it the row still works.
  useEffect(() => {
    if (!rows) return;
    adminPhotos({ ids: [...new Set(rows.flatMap((o) => (o.photo_id ? [o.photo_id] : [])))] }).then((l) => setPreviews(new Map(l.map((p) => [p.id, p.preview_key]))), () => undefined);
  }, [rows]);

  const list = rows?.filter((o) => !query || [o.licence_no, o.id, o.title, o.buyer_name, o.seller_name].join(" ").toLowerCase().includes(query));
  const pastShown = filter === "all" ? past : [];
  const mail = async (o: AdminOrder) => {
    setError(null);
    try { toast({ title: (await mailBuyer(o.id)) ? "The buyer gets the link again by e-mail" : "This buyer has no e-mail address any more" }); } catch (e) { setError(marketErrorText(e)); }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs<FilterKey> label="Order state" value={filter} onPick={setFilter} options={FILTERS} />
        <IconBtn label="Refresh orders" onClick={() => void load()}><RefreshCw size={18} aria-hidden /></IconBtn>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="p">
        {!rows && !error ? <Loader2 className="animate-spin" aria-label="Loading orders" />
          : !list?.length && !pastShown.length ? <Hint>No orders.</Hint>
          : (
            <div className="overflow-x-auto">
              <table className="stack">
                <thead><tr><th>Photo</th><th>Order</th><th>Buyer</th><th>Paid</th><th>50mm</th><th>Photographer</th><th>State</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {list?.map((o) => <OrderRow key={o.id} o={o} preview={o.photo_id ? previews.get(o.photo_id) : null} onMail={() => void mail(o)} onRefund={() => setRefunding(o)} />)}
                  {pastShown.map((x) => <PastRow key={x.id} x={x} onRemove={() => onRemovePast?.(x)} />)}
                </tbody>
              </table>
            </div>
          )}
      </div>
      {refunding && <RefundDialog row={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); void load(); }} />}
    </>
  );
}
