/**
 * Admin → Marketplace → Orders (Photo Marketplace step 4, 20261224_8040).
 * Every order with its money snapshot (paid − fee − commission = photographer). Paid orders are never edited;
 * the only action is Refund, which admin_mp_order_refund checks again (admin role, paid/released only, reason)
 * and records in the marketplace activity log. The buyer's money itself is returned in the Razorpay dashboard.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { mailBuyer } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { adminOrders, adminRefund, ORDER_WORDS, type AdminOrder, type OrderStatus } from "@/lib/marketplace/orders";

const FILTERS: Array<{ key: OrderStatus | null; label: string }> = [
  { key: null, label: "All" },
  { key: "paid", label: "Held" },
  { key: "released", label: "In Wallet" },
  { key: "refunded", label: "Refunded" },
  { key: "created", label: "Not paid" },
];
const stamp = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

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
            Return the buyer's {formatMinor(row.paid_minor, row.currency)} in the Razorpay dashboard (payment {row.gateway_payment_id ?? "—"}).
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

/** `query` (small letters) looks in the licence number, the photo and both names. */
export default function OrdersTab({ query = "" }: { query?: string }) {
  const [filter, setFilter] = useState<OrderStatus | null>(null);
  const [rows, setRows] = useState<AdminOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<AdminOrder | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    setError(null);
    try { setRows(await adminOrders(filter)); } catch (e) { setError(marketErrorText(e)); }
  }, [filter]);

  useEffect(() => { void load(); }, [load]);
  const list = rows?.filter((o) => !query || [o.licence_no, o.id, o.title, o.buyer_name, o.seller_name].join(" ").toLowerCase().includes(query));
  const mail = async (o: AdminOrder) => {
    setError(null);
    try { toast({ title: (await mailBuyer(o.id)) ? "The buyer gets the link again by e-mail" : "This buyer has no e-mail address any more" }); } catch (e) { setError(marketErrorText(e)); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <Chip key={f.label} on={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</Chip>
        ))}
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh orders"><RefreshCw /></Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {list && list.length === 0 && <p className="text-sm text-muted-foreground">No orders.</p>}
      {list?.map((o) => (
        <Panel key={o.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium">{o.title} <span className="font-normal text-muted-foreground">· {o.licence === "standard" ? "Standard" : "Extended"} · {o.channel}</span></p>
            <p className="text-xs text-muted-foreground">
              {o.licence_no ?? "no licence yet"} · bought {stamp(o.paid_at ?? o.created_at)} · buyer {o.buyer_name ?? "deleted account"} · photographer {o.seller_name ?? "deleted account"}
            </p>
            {o.paid_at && (
              <p className="text-xs text-muted-foreground">
                Paid {formatMinor(o.paid_minor, o.currency)} − fee {formatMinor(o.fee_minor, o.currency)} − 50mm {o.commission_pct}% {formatMinor(o.commission_minor, o.currency)} = photographer {formatMinor(o.photographer_minor, o.currency)}
                {o.wallet_usd != null && ` · Wallet $${o.wallet_usd.toFixed(2)}${o.usd_rate ? ` at ₹${o.usd_rate}/$` : ""}`}
                {` · downloads ${o.downloads}/5`}
              </p>
            )}
            {o.refund_note && <p className="text-xs">Refund reason: {o.refund_note}</p>}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={o.status === "refunded" ? "destructive" : "secondary"}>{ORDER_WORDS[o.status]}</Badge>
            {(o.status === "paid" || o.status === "released") && (
              <>
                <Button size="sm" variant="outline" onClick={() => void mail(o)}>Send link again</Button>
                <Button size="sm" variant="outline" onClick={() => setRefunding(o)}>Refund</Button>
              </>
            )}
          </div>
        </Panel>
      ))}
      {refunding && <RefundDialog row={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); void load(); }} />}
    </div>
  );
}
