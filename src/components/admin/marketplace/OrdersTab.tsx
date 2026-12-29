/**
 * Admin → Marketplace → Orders (drawing "Admin: Orders", approved by the Owner 29 Dec 2026; SQL 20261229_8270).
 *
 * The database finds and pages the orders (admin_mp_orders_list): order number, Razorpay payment and order id, licence
 * number, buyer e-mail, names, photo title and number; a range of days; All / Paid / Not paid / Abandoned / Refunded;
 * the four totals of the range. A row opens with a click: its time line, "Send the link again" (the mail queue,
 * admin_mp_order_mail), "Receipt" (lib/marketplace/receipt) and "Give the money back", which returns THIS order's
 * money through Razorpay on the server (Edge Function mp-refund) after a box that shows the amount and the buyer.
 * "Buyers ask for help" (AsksBox, SQL 20261229_8330) stands above the list while somebody waits for an answer.
 * "Download for the accountant" saves the orders with money of the range as a CSV.
 */
import "@/styles/mp-F.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, Loader2, X } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { toast } from "@/hooks/core/use-toast";
import {
  adminOrdersList, giveMoneyBack, indiaToday, ORDERS_PAGE, ordersCsv, ordersWithMoney, periodDays, shortOrderNo, shortPayId,
  type AdminOrderRow, type OrderSums, type OrdersPage as Page, type OrdersTab,
} from "@/lib/marketplace/adminMoney";
import { mailBuyer, pastSales, removePastSale, type PastSale } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { downloadCsv } from "@/lib/marketplace/csv";
import { formatMinor, type Currency } from "@/lib/marketplace/money";
import { openReceipt } from "@/lib/marketplace/receipt";
import { AsksBox } from "./AsksBox";
import { Box, Btn, Hint, IconBtn, Picture, Tabs, Tag } from "./fields";
import { RangeBox, type Days } from "./RangeBox";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dm = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const hm = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();
const dayWord = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

/** ₹ first, $ beside it when there are any. */
function bothSums(sums: OrderSums[], k: "paid" | "fee" | "commission" | "photographer"): string {
  const of = (c: Currency) => sums.find((s) => s.currency === c);
  const inr = of("inr"), usd = of("usd");
  const words = [formatMinor(inr?.[k] ?? 0, "inr")];
  if (usd) words.push(formatMinor(usd[k], "usd"));
  return words.join(" · ");
}

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).then(() => toast({ title: `${what} copied` }), () => undefined);
}
function CopyBtn({ text, what }: { text: string; what: string }) {
  return <IconBtn label={`Copy ${what.toLowerCase()}`} className="ib mpf-cp" onClick={(e) => { e.stopPropagation(); copy(text, what); }}><Copy size={15} aria-hidden /></IconBtn>;
}

const TAG: Record<AdminOrderRow["status"], [string, "ok" | "bad" | "wn" | undefined]> = {
  paid: ["Paid", "ok"], released: ["Paid", "ok"], created: ["Not paid", "wn"], expired: ["Abandoned", undefined], refunded: ["Refunded", "bad"],
};

/** The time line of one order, as drawn: made, paid, licence sent, downloads, the photographer's money. */
export function orderSteps(o: AdminOrderRow): [string, boolean][] {
  const s: [string, boolean][] = [[`Order made ${dm(o.created_at)}, ${hm(o.created_at)}`, true]];
  if (o.paid_at) s.push([`Paid ${sameDay(o.paid_at, o.created_at) ? hm(o.paid_at) : `${dm(o.paid_at)}, ${hm(o.paid_at)}`}`, true]);
  else s.push([o.status === "expired" ? (o.voided ? "The payment was refused, closed" : "Left before paying") : "Not paid yet", o.status === "expired"]);
  if (o.licence_no) s.push([`Licence ${o.licence_no} sent`, true]);
  if (o.paid_at) s.push([`Downloaded ${o.downloads} of ${o.download_limit ?? 5}`, o.downloads > 0]);
  if (o.status === "refunded") s.push([`Money given back${o.refunded_at ? ` ${dm(o.refunded_at)}` : ""}`, true]);
  else if (o.status === "released" && o.released_at) s.push([`Photographer paid on ${dm(o.released_at)}`, true]);
  else if (o.status === "paid" && o.hold_until) s.push([`Photographer paid on ${dm(o.hold_until)}`, false]);
  return s;
}

function OneOrder({ o, onMail, onRefund }: { o: AdminOrderRow; onMail: () => void; onRefund: () => void }) {
  const m = (x: number | null) => formatMinor(x ?? 0, o.currency);
  const live = o.status === "paid" || o.status === "released";
  const [busy, setBusy] = useState(false);
  const receipt = async () => { setBusy(true); try { await openReceipt(o.id); } catch (e) { toast({ title: marketErrorText(e), variant: "destructive" }); } finally { setBusy(false); } };
  return (
    <div className="mpf-one" onClick={(e) => e.stopPropagation()}>
      <ol className="mpf-st">{orderSteps(o).map(([t, on]) => <li key={t} className={on ? "on" : undefined}>{t}</li>)}</ol>
      <div className="mpf-dl">
        <small>Order <span className="mpf-id">{o.id}</span> <CopyBtn text={o.id} what="Order id" /></small>
        <small>Bought by {o.buyer_id ? <MemberName userId={o.buyer_id} name={o.buyer_name ?? "Deleted account"} /> : "Deleted account"}</small>
        <small>Photographer {o.seller_id ? <MemberName userId={o.seller_id} name={o.seller_name ?? "Deleted account"} /> : "Deleted account"}</small>
        {o.paid_at ? (
          <small>Paid {m(o.paid_minor)}, payment fee {m(o.fee_minor)}, ours {m(o.commission_minor)} ({o.commission_pct}%), photographer {m(o.photographer_minor)}
            {o.wallet_usd != null ? `, Wallet $${o.wallet_usd.toFixed(2)}` : ""}{o.coupon_code ? `. Coupon ${o.coupon_code}, ${o.discount_pct}% off` : ""}</small>
        ) : <small>Asked {m(o.due_minor)}{o.coupon_code ? `, with coupon ${o.coupon_code}` : ""}</small>}
        {o.gateway_order_id && <small>Razorpay order {o.gateway_order_id}</small>}
        {o.refund_note && <small>Reason: {o.refund_note}</small>}
        {o.refund?.status === "failed" && o.status !== "refunded" && <small className="er">Razorpay did not give the money back: {o.refund.error}. You can try again.</small>}
        {o.refund?.status === "asked" && o.status !== "refunded" && <small>The money is being given back now.</small>}
      </div>
      {(live || o.status === "refunded") && (
        <div className="wr">
          {live && <Btn onClick={onMail}>Send the link again</Btn>}
          <Btn onClick={() => void receipt()} disabled={busy}>Receipt</Btn>
          {live && o.gateway === "razorpay" && <Btn tone="bad" onClick={onRefund}>Give the money back</Btn>}
        </div>
      )}
    </div>
  );
}

function OrderRow({ o, open, onToggle, children }: { o: AdminOrderRow; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const [word, tone] = TAG[o.status];
  const who = o.buyer_id ? <MemberName userId={o.buyer_id} name={o.buyer_name ?? "Deleted account"} /> : <>Deleted account</>;
  const when = dm(o.paid_at ?? o.created_at);
  const paid = o.paid_at != null;
  return (
    <li className={open ? "wrap mpf-row" : "mpf-row"} onClick={onToggle}>
      <span className="mpf-pic"><Picture value={o.preview_key} /></span>
      <div className="gr">
        <button type="button" className="mpf-ti" aria-expanded={open} onClick={(e) => { e.stopPropagation(); onToggle(); }}><b>{o.title}, {o.licence === "standard" ? "Standard" : "Extended"}</b></button>
        <small>{o.status === "expired" ? <>{who} left before paying, {when}</> : <>{who}, {when}</>}</small>
        <small className="mpf-ids">
          <span>Order {shortOrderNo(o.id)}<CopyBtn text={shortOrderNo(o.id)} what="Order number" /></span>
          {paid && o.gateway_payment_id && <span>Paid with {shortPayId(o.gateway_payment_id)}<CopyBtn text={o.gateway_payment_id} what="Payment id" /></span>}
        </small>
      </div>
      <span className="mpf-amt"><b>{paid ? formatMinor(o.paid_minor, o.currency) : `${formatMinor(o.due_minor, o.currency)} asked`}</b><span className={tone ? `tag ${tone}` : "tag"}>{word}</span></span>
      {open && children}
    </li>
  );
}

function MoneyBackDialog({ o, onClose, onDone }: { o: AdminOrderRow; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amount = formatMinor(o.paid_minor, o.currency);
  const buyer = o.buyer_name ?? "The buyer";
  const go = async () => {
    if (!note.trim()) { setErr("Write the reason."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await giveMoneyBack(o.id, note);
      toast({ title: r.status === "already_refunded" ? "This money was given back already" : `${amount} is on its way back to ${buyer}`, description: r.status === "refunded" ? "Razorpay returns it in 5 to 7 working days." : undefined });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(v) => { if (!v && !busy) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Give {amount} back to {o.buyer_id ? <MemberName userId={o.buyer_id} name={buyer} /> : buyer}?</DialogTitle>
          <DialogDescription>
            {o.title}, order {shortOrderNo(o.id)}. Razorpay returns {amount} to the card or account it was paid with. The licence stops working and
            {" "}{o.seller_id ? <MemberName userId={o.seller_id} name={o.seller_name ?? "Deleted account"} /> : "the photographer"} is not paid for it{o.status === "released" && o.wallet_usd ? ` ($${o.wallet_usd.toFixed(2)} is taken back from their Wallet)` : ""}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="mp-refund-note">Reason (kept in the activity log)</Label>
          <Textarea id="mp-refund-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Bad>{err}</Bad>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={() => void go()} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Give {amount} back</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function rangeFrom(p: URLSearchParams): Days | null {
  const f = p.get("from"), t = p.get("to");
  if (f && DAY.test(f)) return { from: f, to: t && DAY.test(t) && t >= f ? t : f };
  return p.get("dates") === "all" ? null : periodDays("month");
}

/** ?seller=…&who=name(&held=1): the orders of one photographer (the counts on Admin → Photographers); ?held=1 alone: all held money (Dashboard). */
interface Of { id: string | null; name: string | null; held: boolean }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function ofFrom(p: URLSearchParams): Of | null {
  const id = p.get("seller") ?? "", held = p.get("held") === "1";
  return UUID.test(id) ? { id, name: p.get("who"), held } : held ? { id: null, name: null, held } : null;
}
const TABS: OrdersTab[] = ["all", "paid", "created", "expired", "refunded"];
const tabFrom = (p: URLSearchParams): OrdersTab => TABS.find((t) => t === p.get("tab")) ?? "all";

export function OrdersPage() {
  const [params] = useSearchParams();
  const [of, setOf] = useState<Of | null>(() => ofFrom(params));
  const [range, setRange] = useState<Days | null>(() => rangeFrom(params));
  const [typed, setTyped] = useState(() => params.get("q") ?? "");       // ?q=… from the search box of the Dashboard
  const [q, setQ] = useState(typed);
  const [tab, setTab] = useState<OrdersTab>(() => tabFrom(params));
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Page | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<AdminOrderRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [past, setPast] = useState<PastSale[]>([]);
  const { confirm, dialogProps } = useConfirmAction();
  const asked = useRef(0);

  // a link from the Sales box (?from=…&to=…) chooses its days
  const key = params.toString();
  useEffect(() => { const p = new URLSearchParams(key); setRange(rangeFrom(p)); setOf(ofFrom(p)); setTab(tabFrom(p)); setTyped(p.get("q") ?? ""); setPage(0); }, [key]);
  useEffect(() => { const t = setTimeout(() => { setQ(typed.trim()); setPage(0); }, 350); return () => clearTimeout(t); }, [typed]);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setErr(null);
    try {
      const d = await adminOrdersList({ q, from: range?.from, to: range?.to, tab, offset: page * ORDERS_PAGE, seller: of?.id, held: of?.held });
      if (mine === asked.current) setData(d);
    } catch (e) { if (mine === asked.current) { setErr(marketErrorText(e)); setData((x) => x ?? { total: 0, counts: { all: 0, paid: 0, created: 0, expired: 0, refunded: 0 }, sums: [], rows: [] }); } }
  }, [q, range, tab, page, of]);
  useEffect(() => { void load(); }, [load]);
  const loadPast = useCallback(() => pastSales().then(setPast, () => undefined), []);
  useEffect(() => { void loadPast(); }, [loadPast]);

  const mail = async (o: AdminOrderRow) => {
    try { toast({ title: (await mailBuyer(o.id)) ? "The buyer gets the link again by e-mail" : "This buyer has no e-mail address any more" }); void load(); } catch (e) { toast({ title: marketErrorText(e), variant: "destructive" }); }
  };
  const download = async () => {
    setSaving(true);
    try {
      const rows = await ordersWithMoney(range?.from ?? null, range?.to ?? null);
      await downloadCsv(`50mm-orders-${range ? `${range.from}-to-${range.to}` : "all-dates"}.csv`, ordersCsv(rows));
    } catch (e) { setErr(marketErrorText(e)); } finally { setSaving(false); }
  };
  const removePast = async (x: PastSale) => { try { await removePastSale(x.id); toast({ title: "Past sale removed" }); await loadPast(); } catch (e) { setErr(marketErrorText(e)); } };

  const today = indiaToday();
  const c = data?.counts;
  const tabs: [OrdersTab, string][] = [["all", "All"], ["paid", "Paid"], ["created", "Not paid"], ["expired", `Abandoned${c ? ` ${c.expired}` : ""}`], ["refunded", "Refunded"]];
  const sums = data?.sums ?? [];
  const w = q.toLowerCase();
  const pastShown = tab === "all" && !of ? past.filter((x) => (!w || [x.title, x.buyer, x.bill_no].join(" ").toLowerCase().includes(w))
    && (!range || (x.sold_on.slice(0, 10) >= range.from && x.sold_on.slice(0, 10) <= range.to))) : [];
  const first = page * ORDERS_PAGE;

  return (
    <div className="mpf">
      <div className="wr mpf-tools">
        <input type="search" className="mpf-q" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Order, payment id, buyer or photo" aria-label="Find an order" />
        <RangeBox label="Days" value={range} onChange={(r) => { setRange(r); setPage(0); }}
          quick={[["This month", periodDays("month", today)], ["Last 30 days", periodDays("30", today)], ["All dates", null]]} />
        <Btn onClick={() => void download()} disabled={saving}>{saving && <Loader2 className="animate-spin" size={18} aria-hidden />}Download for the accountant</Btn>
      </div>
      {of && <div className="wr"><Btn onClick={() => { setOf(null); setPage(0); }} aria-label="Show the orders of all photographers">{of.id ? `${of.name ? `Photos of ${of.name}` : "One photographer"}${of.held ? ", held money only" : ""}` : "Held money only"}<X size={16} aria-hidden /></Btn></div>}
      <div className="mpf-tl" aria-live="polite">
        {([["paid", "paid"], ["fee", "payment fee"], ["commission", "our commission"], ["photographer", "to photographers"]] as const).map(([k, t]) => (
          <div key={k}><strong>{bothSums(sums, k)}</strong>{t}</div>
        ))}
      </div>
      <Tabs<OrdersTab> label="Order state" value={tab} onPick={(t) => { setTab(t); setPage(0); setOpen(null); }} options={tabs} />
      {err && <Bad>{err}</Bad>}
      <AsksBox onOpen={(id) => { setTyped(id); setOf(null); setRange(null); setTab("all"); setPage(0); setOpen(id); }} />
      <Box title="Orders, newest first">
        {!data ? <Loader2 className="animate-spin" aria-label="Loading orders" />
          : !data.rows.length ? <Hint>No orders.</Hint>
          : (
            <ul className="rows">
              {data.rows.map((o) => (
                <OrderRow key={o.id} o={o} open={open === o.id} onToggle={() => setOpen(open === o.id ? null : o.id)}>
                  <OneOrder o={o} onMail={() => void mail(o)} onRefund={() => setRefunding(o)} />
                </OrderRow>
              ))}
            </ul>
          )}
        {data && data.total > ORDERS_PAGE && (
          <div className="mpf-pg">
            <Btn disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Btn>
            <span>{first + 1} to {Math.min(first + ORDERS_PAGE, data.total)} of {data.total}</span>
            <Btn disabled={first + ORDERS_PAGE >= data.total} onClick={() => setPage(page + 1)}>Older</Btn>
          </div>
        )}
      </Box>
      {pastShown.length > 0 && (
        <Box title="Sales made outside the site">
          <ul className="rows">{pastShown.map((x) => (
            <li key={x.id} className="mpf-row">
              <span className="mpf-pic"><Picture value={x.preview_key} /></span>
              <div className="gr"><b>Bill {x.bill_no}</b><small>{x.title}, {x.buyer}, {dayWord(x.sold_on)}</small></div>
              <span className="mpf-amt"><b>{formatMinor(Number(x.amount_minor), x.currency)}</b>{x.removed ? <Tag tone="bad">Removed</Tag> : <Tag>Past sale</Tag>}</span>
              {!x.removed && <Btn onClick={() => confirm({ title: "Remove this past sale?", description: `${x.title}, bill ${x.bill_no}. It stays in the list as removed.`, confirmLabel: "Remove", onConfirm: () => removePast(x) })}>Remove</Btn>}
            </li>
          ))}</ul>
          <Hint>Past sales made outside the site are added in Photos, Edit, “Add a past sale”.</Hint>
        </Box>
      )}
      {refunding && <MoneyBackDialog o={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); void load(); }} />}
      <ConfirmDialog {...dialogProps} />
    </div>
  );
}

export default OrdersPage;
