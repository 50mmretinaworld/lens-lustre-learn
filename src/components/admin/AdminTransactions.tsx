import { useState, useEffect, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { cachedFetchProfilesByIds } from "@/lib/profileBatch";
import { toast } from "@/hooks/core/use-toast";
import { Download, Search, FileText, Table2, Globe, Loader2, ArrowDownLeft, ArrowUpRight, Filter, CheckCircle, XCircle } from "lucide-react";
import jsPDF from "jspdf";
import { formatUSDFixed } from "@/lib/currencyFormat";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import type { User } from "@supabase/supabase-js";
import type { Json } from "@/integrations/supabase/types";
import { useT } from "@/i18n/I18nContext";
import { saveBlob } from "@/lib/saveFile";
import { Button } from "@/components/ui/button";
import { chipCls } from "@/components/ui/page-kit";
import { ordersWithMoney, type AdminOrderRow } from "@/lib/marketplace/adminMoney";
import { toCsv, downloadCsv } from "@/lib/marketplace/csv";
import { formatMinor } from "@/lib/marketplace/money";
import { paymentSums, saleState, saleWords } from "@/lib/marketplace/ledger";
import { moneyText } from "@/lib/marketplace/sellPage";
import { DateBox, dayText, textDay } from "@/components/ui/date-box";

interface Transaction {
  id: string;
  user_id: string;
  type: string;
  amount: number;
  balance_after: number;
  description: string | null;
  status: string;
  created_at: string;
  metadata: Json | null;
  reference_id: string | null;
  reference_type: string | null;
  user_name: string | null;
  user_email: string | null;
  order_no: string | null;
  /** a photo bought in the Marketplace: paid by card or UPI, so it is no wallet line and stays out of the wallet totals */
  order?: AdminOrderRow;
}

const PAYMENT = "marketplace_payment";
const PAYMENT_TAG = { held: "border-yellow-500/40 text-yellow-600 bg-yellow-500/5", sent: "border-primary/40 text-primary bg-primary/5", back: "border-destructive/40 text-destructive bg-destructive/5" };
const partsOf = (o: AdminOrderRow) => `Fee ${formatMinor(o.fee_minor, o.currency)}, our commission ${formatMinor(o.commission_minor, o.currency)}, photographer ${formatMinor(o.photographer_minor, o.currency)}`;
const asLine = (o: AdminOrderRow): Transaction => ({
  id: o.id, user_id: o.buyer_id ?? "", type: PAYMENT, amount: o.paid_minor / 100, balance_after: 0, status: saleState(o).words, created_at: o.paid_at ?? o.created_at,
  description: `${saleWords(o)}, by ${o.seller_name ?? "a deleted account"}. ${partsOf(o)}`, metadata: null, reference_id: o.photo_id, reference_type: "mp_order",
  user_name: o.buyer_name ?? (o.buyer_id ? null : "Deleted account"), user_email: null, order_no: o.licence_no, order: o,
});
const amountOf = (t: Transaction) => (t.order ? formatMinor(t.order.paid_minor, t.order.currency) : formatUSDFixed(Number(t.amount)));
const balanceOf = (t: Transaction) => (t.order ? "—" : formatUSDFixed(Number(t.balance_after)));
const plain = (s: string) => s.split("₹").join("Rs ").split("−").join("-");   // the PDF font has no rupee sign
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);   // names and photo titles are written by members

const txnTypeLabel: Record<string, string> = {
  deposit: "Deposit",
  competition_fee: "Competition Fee",
  course_purchase: "Course Purchase",
  prize_winning: "Prize Winnings",
  refund: "Refund",
  withdrawal: "Withdrawal",
  referral_earning: "Referral Reward",
  referral_bonus: "Referral Welcome Bonus",
  honorarium: "Judging Honorarium",
  gift: "Gift from Admin",
  gift_expiry: "Gift Expired",
  vote_reward: "Vote Reward",
  promo_credit: "Promo Credit",
  platform_revenue: "Platform Revenue",
  course_revenue: "Course Revenue",
  marketplace_payment: "Marketplace Payment",
  marketplace_sale: "Marketplace Sale",
  marketplace_refund: "Marketplace Refund",
};

const creditTypes = ["deposit", "prize_winning", "refund", "referral_earning", "referral_bonus", "honorarium", "gift", "promo_credit", "vote_reward", "marketplace_sale", PAYMENT];

const PRESETS = [
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last 1 year", days: 365 },
  { label: "Last 3 years", days: 365 * 3 },
  { label: "Last 5 years", days: 365 * 5 },
];

const TXN_PAGE_SIZE = 100;

const AdminTransactions = ({ user }: { user: User | null }) => {
  const t = useT();
  const [walletRows, setTransactions] = useState<Transaction[]>([]);
  const [payments, setPayments] = useState<Transaction[]>([]);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState<Date | undefined>(undefined);
  const [dateTo, setDateTo] = useState<Date | undefined>(undefined);
  const [showHtml, setShowHtml] = useState(false);
  const [txnPage, setTxnPage] = useState(0);
  const [txnHasMore, setTxnHasMore] = useState(true);

  const fetchPayments = useCallback(() => {
    setPaymentsError(null);
    ordersWithMoney(null, null).then((rows) => setPayments(rows.map(asLine)), (e: unknown) => setPaymentsError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    fetchTransactions(0);
    fetchPayments();
  }, [fetchPayments]);

  const fetchTransactions = async (pageNum = 0) => {
    setLoading(true);
    const from = pageNum * TXN_PAGE_SIZE;
    const to = from + TXN_PAGE_SIZE - 1;

    const { data, error } = await supabase
      .from("wallet_transactions")
      .select("id, user_id, type, amount, balance_after, description, status, created_at, metadata, reference_id, reference_type")
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) {
      toast({ title: t("at.loadTxnsFailed"), description: error.message, variant: "destructive" });
      setLoading(false);
      return;
    }

    if (data && data.length > 0) {
      const userIds = [...new Set(data.map(t => t.user_id))];
      const txnIds = data.map(t => t.id);

      const [profileMap, ordersRes] = await Promise.all([
        cachedFetchProfilesByIds(userIds),
        supabase
          .from("competition_orders")
          .select("order_no, wallet_txn_id")
          .in("wallet_txn_id", txnIds),
      ]);

      const orderMap = new Map<string, string>();
      (ordersRes.data || []).forEach((o: any) => {
        if (o.wallet_txn_id) orderMap.set(o.wallet_txn_id, o.order_no);
      });

      const mapped = data.map(t => ({
        ...t,
        user_name: profileMap.get(t.user_id) || null,
        user_email: null,
        order_no: orderMap.get(t.id) || null,
      }));
      setTransactions(prev => pageNum === 0 ? mapped : [...prev, ...mapped]);
      setTxnHasMore(data.length === TXN_PAGE_SIZE);
    } else {
      if (pageNum === 0) setTransactions([]);
      setTxnHasMore(false);
    }
    setTxnPage(pageNum);
    setLoading(false);
  };

  // Wallet lines come 100 at a time: a payment older than the last one read waits for "Load more", so the order stays true.
  const transactions = useMemo(() => {
    const last = txnHasMore && typeFilter !== PAYMENT && walletRows.length ? Date.parse(walletRows[walletRows.length - 1].created_at) : -Infinity;
    return [...walletRows, ...payments.filter((p) => Date.parse(p.created_at) >= last)].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at));
  }, [walletRows, payments, txnHasMore, typeFilter]);

  const filtered = useMemo(() => {
    return transactions.filter(t => {
      if (typeFilter !== "all" && t.type !== typeFilter) return false;
      if (dateFrom && new Date(t.created_at) < dateFrom) return false;
      if (dateTo) {
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        if (new Date(t.created_at) > end) return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const name = (t.user_name || "").toLowerCase();
        const desc = (t.description || "").toLowerCase();
        const type = (txnTypeLabel[t.type] || t.type).toLowerCase();
        const numbers = [t.order_no, t.order?.gateway_payment_id, t.order?.gateway_order_id, t.order?.id].join(" ").toLowerCase();
        if (!numbers.includes(q) && !name.includes(q) && !desc.includes(q) && !type.includes(q) && !t.user_id.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, typeFilter, dateFrom, dateTo]);

  const totals = useMemo(() => {
    const credits = filtered.filter(t => !t.order && Number(t.amount) > 0).reduce((s, t) => s + Number(t.amount), 0);
    const debits = filtered.filter(t => Number(t.amount) < 0).reduce((s, t) => s + Math.abs(Number(t.amount)), 0);
    return { credits, debits, net: credits - debits };
  }, [filtered]);

  const sums = useMemo(() => paymentSums(filtered.flatMap((t) => (t.order ? [t.order] : []))), [filtered]);

  const applyPreset = (days: number) => {
    const from = new Date();
    from.setDate(from.getDate() - days);
    setDateFrom(from);
    setDateTo(new Date());
  };

  const allTypes = useMemo(() => {
    const types = new Set([...walletRows, ...payments].map(t => t.type));
    return Array.from(types).sort();
  }, [walletRows, payments]);

  const generateCSV = async () => {
    const headers = ["Date", "Order No", "User", "Type", "Currency", "Amount", "Balance After (USD)", "Description", "Status"];
    const rows = filtered.map(t => [
      new Date(t.created_at).toLocaleString(),
      t.order_no || "",
      t.user_name || t.user_id,
      txnTypeLabel[t.type] || t.type,
      t.order?.currency.toUpperCase() ?? "USD",
      Math.round(Number(t.amount) * 100) / 100,
      t.order ? null : Math.round(Number(t.balance_after) * 100) / 100,
      t.description,
      t.status,
    ]);
    await downloadCsv(`transactions-${format(new Date(), "yyyy-MM-dd")}.csv`, toCsv(headers, rows));
    toast({ title: t("at.csvDownloaded") });
  };

  const generatePDF = async () => {
    const doc = new jsPDF({ orientation: "landscape" });
    doc.setFontSize(16);
    doc.text("All User Transactions — Admin Ledger", 14, 18);
    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 25);
    doc.text(`Period: ${dateFrom ? format(dateFrom, "PP") : "All"} to ${dateTo ? format(dateTo, "PP") : "Now"} | ${filtered.length} transactions`, 14, 31);
    doc.text(`Credits: ${formatUSDFixed(totals.credits)} | Debits: ${formatUSDFixed(totals.debits)} | Net: ${formatUSDFixed(totals.net)}`, 14, 37);
    doc.text(plain(`Marketplace payments: ${moneyText(sums.paid)} | Fee: ${moneyText(sums.fee)} | Our commission: ${moneyText(sums.commission)} | Photographers: ${moneyText(sums.photographer)}`), 14, 43);

    let y = 53;
    doc.setFontSize(7);
    doc.text("Date", 14, y);
    doc.text("User", 55, y);
    doc.text("Type", 110, y);
    doc.text("Amount", 155, y);
    doc.text("Balance", 180, y);
    doc.text("Description", 205, y);
    y += 2;
    doc.line(14, y, 282, y);
    y += 5;

    for (const t of filtered) {
      if (y > 195) { doc.addPage(); y = 20; }
      doc.text(new Date(t.created_at).toLocaleDateString(), 14, y);
      doc.text((t.user_name || t.user_id.slice(0, 8)).slice(0, 30), 55, y);
      doc.text((txnTypeLabel[t.type] || t.type).slice(0, 25), 110, y);
      doc.text(plain(amountOf(t)), 155, y);
      doc.text(t.order ? "-" : balanceOf(t), 180, y);
      doc.text(plain(t.order ? `${t.order_no}, ${t.order.title}` : t.description || "—").slice(0, 52), 205, y);
      y += 5;
    }

    // NOT doc.save() — see saveFile.ts.
    if (await saveBlob(doc.output("blob"), `transactions-${format(new Date(), "yyyy-MM-dd")}.pdf`)) toast({ title: t("at.pdfDownloaded") });
  };

  const htmlContent = useMemo(() => {
    if (!showHtml) return "";
    return `
<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Transaction Ledger</title>
<style>
body{font-family:system-ui;padding:20px;font-size:12px}
table{width:100%;border-collapse:collapse;margin-top:16px}
th,td{border:1px solid #ddd;padding:6px 8px;text-align:left}
th{background:#f5f5f5;font-weight:600}
.credit{color:green}.debit{color:red}
h1{font-size:18px;margin-bottom:4px}
.meta{color:#666;margin-bottom:12px}
</style></head><body>
<h1>All User Transactions — Admin Ledger</h1>
<p class="meta">Generated: ${new Date().toLocaleString()} | ${filtered.length} transactions<br/>
Credits: ${formatUSDFixed(totals.credits)} | Debits: ${formatUSDFixed(totals.debits)} | Net: ${formatUSDFixed(totals.net)}<br/>
Marketplace payments: ${moneyText(sums.paid)} | Fee: ${moneyText(sums.fee)} | Our commission: ${moneyText(sums.commission)} | Photographers: ${moneyText(sums.photographer)}</p>
<table>
<thead><tr><th>Date</th><th>Order No</th><th>User</th><th>Type</th><th>Amount</th><th>Balance</th><th>Description</th><th>Status</th></tr></thead>
<tbody>
${filtered.map(t => `<tr>
<td>${new Date(t.created_at).toLocaleString()}</td>
<td>${esc(t.order_no || "—")}</td>
<td>${esc(t.user_name || t.user_id.slice(0, 8))}</td>
<td>${esc(txnTypeLabel[t.type] || t.type)}</td>
<td class="${Number(t.amount) >= 0 ? "credit" : "debit"}">${amountOf(t)}</td>
<td>${balanceOf(t)}</td>
<td>${esc(t.description || "—")}</td>
<td>${esc(t.status)}</td>
</tr>`).join("")}
</tbody></table></body></html>`;
  }, [showHtml, filtered, totals, sums, dateFrom, dateTo]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-4 mb-2">
        <div className="w-12 h-px bg-primary" />
        <span className="text-[10px] text-primary">
          {t("at.allTransactions")}
        </span>
      </div>
      <h2 className="text-2xl font-light tracking-tight mb-6">
        {t("at.ledgerHeading")} <em className="italic text-primary">{t("at.ledgerWord")}</em>
      </h2>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="border border-border p-4">
          <span className="text-[11px] text-muted-foreground block mb-1">{t("at.totalTxns")}</span>
          <span className="text-2xl font-light">{filtered.length}</span>
        </div>
        <div className="border border-border p-4">
          <span className="text-[11px] text-muted-foreground block mb-1">{t("at.credits")}</span>
          <span className="text-2xl font-light text-primary">{formatUSDFixed(totals.credits)}</span>
        </div>
        <div className="border border-border p-4">
          <span className="text-[11px] text-muted-foreground block mb-1">{t("at.debits")}</span>
          <span className="text-2xl font-light text-destructive">{formatUSDFixed(totals.debits)}</span>
        </div>
        <div className="border border-border p-4">
          <span className="text-[11px] text-muted-foreground block mb-1">Net</span>
          <span className="text-2xl font-light">{formatUSDFixed(totals.net)}</span>
        </div>
      </div>

      {/* Photos bought in the Marketplace: paid by card or UPI, so never part of the wallet totals above */}
      <div className="border border-border p-4 mb-6">
        <span className="text-[13px] font-semibold block mb-3">Marketplace payments</span>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {([["paid", "paid by buyers"], ["fee", "payment fee"], ["commission", "our commission"], ["photographer", "for photographers"]] as const).map(([k, words]) => (
            <div key={k} className="min-w-0"><span className="text-2xl font-light block break-words">{moneyText(sums[k])}</span><span className="text-[11px] text-muted-foreground">{words}</span></div>
          ))}
        </div>
        {paymentsError && (
          <p className="mt-3 text-xs text-destructive">The Marketplace payments did not load: {paymentsError} <Button variant="outline" size="sm" className="ml-2 h-8 text-xs" onClick={fetchPayments}>Try again</Button></p>
        )}
      </div>

      {/* Filters */}
      <div className="border border-border p-4 mb-6 space-y-4">
        <div className="flex items-center gap-2 mb-2">
          <Filter className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-[11px] text-muted-foreground">{t("at.filters")}</span>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Name, photo or licence number"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-transparent border-b border-border focus:border-primary outline-none py-2.5 pl-9 pr-3 text-sm transition-colors duration-300"
          />
        </div>

        <div className="flex flex-wrap gap-3 items-end">
          {/* Type filter */}
          <div>
            <span className="text-[10px] text-muted-foreground block mb-1">{t("aw.type")}</span>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="bg-transparent border border-border px-3 py-2 text-xs outline-none focus:border-primary transition-colors"
            >
              <option value="all">{t("at.allTypes")}</option>
              {allTypes.map(t => (
                <option key={t} value={t}>{txnTypeLabel[t] || t}</option>
              ))}
            </select>
          </div>

          {/* Date From */}
          <div>
            <span className="text-[10px] text-muted-foreground block mb-1">{t("at.from")}</span>
            <DateBox type="date" aria-label={t("at.from")} placeholder="Start date" value={dayText(dateFrom)} onChange={(e) => setDateFrom(textDay(e.target.value))} className="h-9 rounded-md border border-input px-3 text-xs" />
          </div>

          {/* Date To */}
          <div>
            <span className="text-[10px] text-muted-foreground block mb-1">{t("at.to")}</span>
            <DateBox type="date" aria-label={t("at.to")} placeholder="End date" value={dayText(dateTo)} onChange={(e) => setDateTo(textDay(e.target.value))} className="h-9 rounded-md border border-input px-3 text-xs" />
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map(p => (
              <Button variant="outline" size="sm" key={p.days} onClick={() => applyPreset(p.days)}
                className="h-8 text-muted-foreground hover:border-primary/50 text-xs"
              >
                {p.label}
              </Button>
            ))}
            <Button variant="outline" size="sm" onClick={() => { setDateFrom(undefined); setDateTo(undefined); setSearch(""); setTypeFilter("all"); }}
              className="h-8 text-destructive/70 hover:border-destructive/50 text-xs hover:text-destructive/70"
            >
              {t("ast.clear")}
            </Button>
          </div>
        </div>
      </div>

      {/* Export buttons */}
      <div className="flex flex-wrap gap-3 mb-6">
        <button onClick={generatePDF}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground text-[10px] hover:opacity-90 transition-opacity"
        >
          <Download className="h-3 w-3" /> PDF
        </button>
        <Button variant="outline" onClick={generateCSV}
          className="gap-2 hover:border-primary/50 text-sm"
        >
          <Table2 className="h-3 w-3" /> CSV
        </Button>
        <button onClick={() => setShowHtml(!showHtml)}
          className={cn(chipCls(showHtml), "gap-2")}
        >
          <Globe className="h-3 w-3" /> {showHtml ? t("at.hideHtml") : t("at.viewHtml")}
        </button>
      </div>

      {/* HTML Preview */}
      {showHtml && (
        <div className="border border-border mb-6">
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/30">
            <span className="text-[11px] text-muted-foreground">{t("at.htmlPreview")}</span>
            <button onClick={() => {
              const blob = new Blob([htmlContent], { type: "text/html" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `transactions-${format(new Date(), "yyyy-MM-dd")}.html`;
              a.click();
              URL.revokeObjectURL(url);
              toast({ title: t("at.htmlDownloaded") });
            }}
              className="text-[11px] text-primary hover:opacity-70 transition-opacity"
            >
              {t("at.downloadHtml")}
            </button>
          </div>
          <iframe srcDoc={htmlContent} className="w-full h-96 bg-background" title="Transaction Ledger HTML" />
        </div>
      )}

      {/* Transaction Table */}
      <div className="border border-border divide-y divide-border">
        <div className="hidden md:grid grid-cols-[1fr_0.9fr_1.1fr_0.9fr_0.7fr_0.7fr_1.1fr_0.7fr] gap-2 px-4 py-2.5 bg-muted/30">
          {[t("at.thDate"), t("at.thOrderNo"), t("at.thUser"), t("aw.type"), t("at.thAmount"), t("at.thBalance"), t("cm.description"), t("ref.status")].map(h => (
            <span key={h} className="text-[10px] text-muted-foreground">{h}</span>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <FileText className="h-8 w-8 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">{t("at.noTxns")}</p>
          </div>
        ) : (
          filtered.slice(0, 500).map(txn => (
            <div key={txn.id} className="grid grid-cols-1 md:grid-cols-[1fr_0.9fr_1.1fr_0.9fr_0.7fr_0.7fr_1.1fr_0.7fr] gap-1 md:gap-2 md:items-start px-4 py-3 hover:bg-muted/20 transition-colors duration-200">
              <span className="text-[11px] text-muted-foreground">
                {new Date(txn.created_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
                <span className="block text-[11px] opacity-60">{new Date(txn.created_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</span>
              </span>
              <span className="text-[11px] font-bold break-words min-w-0" title={txn.order_no || ""}>
                {txn.order_no || <span className="opacity-40">—</span>}
              </span>
              <span className="text-[11px] truncate">
                {txn.user_name || <span className="text-muted-foreground">{txn.user_id.slice(0, 12)}…</span>}
              </span>
              <span className="text-[11px] flex items-center gap-1.5">
                {creditTypes.includes(txn.type)
                  ? <ArrowDownLeft className="h-3 w-3 text-primary shrink-0" />
                  : <ArrowUpRight className="h-3 w-3 text-destructive shrink-0" />}
                {txnTypeLabel[txn.type] || txn.type}
              </span>
              <span className={cn("text-[11px] font-medium", Number(txn.amount) >= 0 ? "text-primary" : "text-destructive")}>
                {Number(txn.amount) >= 0 ? "+" : ""}{amountOf(txn)}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {balanceOf(txn)}
              </span>
              <span className={cn("text-muted-foreground min-w-0", txn.order ? "text-[11px] break-words" : "text-[10px] truncate")}>
                {txn.description || "—"}
              </span>
              <span className="text-[10px] flex items-center gap-1">
                {txn.order ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className={cn("px-1.5 py-0.5 border rounded-md text-[11px]", PAYMENT_TAG[saleState(txn.order).kind])}>{txn.status}</span>
                    <Link to={`/admin/mp_orders?q=${txn.order.id}&dates=all`} className="text-[11px] underline underline-offset-2">Open the order</Link>
                  </span>
                ) : txn.status === "pending" ? (
                  <span className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 border border-yellow-500/40 text-yellow-600 bg-yellow-500/5 rounded-md text-[11px]">{t("fr.pending")}</span>
                    <button
                      onClick={async () => {
                        try {
                          const { data: result, error: rpcErr } = await supabase.rpc("approve_deposit" as any, {
                            _admin_id: user?.id,
                            _txn_id: txn.id,
                          });
                          if (rpcErr) throw rpcErr;
                          // Notify user via Edge Function
                          await supabase.functions.invoke("manage-notifications", {
                            body: {
                              action: "insert_user_notification",
                              targetUserId: txn.user_id,
                              type: "deposit_approved",
                              title: "Deposit Approved",
                              message: `Your deposit of ${formatUSDFixed(Number(txn.amount))} has been approved and credited to your wallet.`,
                            },
                          });
                          toast({ title: t("at.depositApproved") });
                          fetchTransactions();
                        } catch (err: any) {
                          toast({ title: t("at.approveFailed"), description: err.message, variant: "destructive" });
                        }
                      }}
                      className="p-1 hover:text-primary transition-colors" title="Approve & credit wallet"
                    >
                      <CheckCircle className="h-3.5 w-3.5 text-primary" />
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          const { error: rejectError } = await supabase.rpc("admin_reject_wallet_transaction", {
                            _admin_id: user?.id,
                            _txn_id: txn.id,
                            _reason: null,
                          });
                          if (rejectError) throw rejectError;
                          // Notify user via Edge Function
                          await supabase.functions.invoke("manage-notifications", {
                            body: {
                              action: "insert_user_notification",
                              targetUserId: txn.user_id,
                              type: "deposit_rejected",
                              title: "Deposit Rejected",
                              message: `Your deposit request of ${formatUSDFixed(Number(txn.amount))} was rejected. Please contact support for details.`,
                            },
                          });
                          toast({ title: t("at.depositRejected") });
                          fetchTransactions(0);
                        } catch (err: any) {
                          toast({ title: t("at.rejectFailed"), description: err.message, variant: "destructive" });
                        }
                      }}
                      className="p-1 hover:text-destructive transition-colors" title="Reject"
                    >
                      <XCircle className="h-3.5 w-3.5 text-destructive" />
                    </button>
                  </span>
                ) : txn.status === "rejected" ? (
                  <span className="px-1.5 py-0.5 border border-destructive/40 text-destructive bg-destructive/5 rounded-md text-[11px]">{t("dash.status.rejected")}</span>
                ) : txn.status === "approved" ? (
                  <span className="px-1.5 py-0.5 border border-primary/40 text-primary bg-primary/5 rounded-md text-[11px]">{t("dash.status.approved")}</span>
                ) : (
                  <span className="text-muted-foreground text-[11px]">{txn.status}</span>
                )}
              </span>
            </div>
          ))
        )}

        {txnHasMore && (
          <div className="px-4 py-3 text-center">
            <Button variant="outline" size="sm"
              onClick={() => fetchTransactions(txnPage + 1)}
              className="h-8 text-muted-foreground hover:text-primary hover:border-primary text-xs"
            >
              {t("at.loadMoreTxns")}
            </Button>
          </div>
        )}

        {filtered.length > 500 && (
          <div className="px-4 py-3 text-center">
            <span className="text-[10px] text-muted-foreground">
              {t("at.showing500")} {filtered.length} {t("at.downloadFull")}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminTransactions;
