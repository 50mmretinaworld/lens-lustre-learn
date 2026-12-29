/**
 * THE receipt of one order: ONE place, used by Admin → Orders ("Receipt") and, later, by the buyer's My purchases.
 * Unit L (SQL 8330) improves this file; every caller only calls openReceipt(orderId).
 *
 * Today: a plain page that opens in a new tab, with a Print button (Print → "Save as PDF" makes the PDF). It shows only
 * what the order holds: no tax lines are made up. The GST Razorpay charged is inside its fee, which is our cost, not
 * the buyer's, so it is not on the buyer's receipt.
 */
import { saveBlob } from "@/lib/saveFile";
import { adminOrder, shortOrderNo, type AdminOrderRow } from "./adminMoney";
import { formatMinor } from "./money";

/** What a receipt shows. Admin rows have it all; a buyer's purchase can be turned into it too. */
export type ReceiptOrder = Pick<AdminOrderRow, "id" | "title" | "licence" | "licence_no" | "currency" | "shown_minor" | "paid_minor" | "discount_pct" | "coupon_code"
  | "paid_at" | "status" | "refunded_at" | "buyer_name" | "seller_name" | "gateway_payment_id">;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const when = (s: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export function receiptHtml(o: ReceiptOrder): string {
  const m = (x: number | null) => (x == null ? "" : formatMinor(x, o.currency));
  const rows: [string, string][] = [
    ["Order number", `${shortOrderNo(o.id)} (${o.id})`],
    ["Paid on", when(o.paid_at)],
    ["Photo", o.title],
    ["Licence", `${o.licence === "standard" ? "Standard" : "Extended"}${o.licence_no ? `, number ${o.licence_no}` : ""}`],
    ...(o.seller_name ? [["Photographer", o.seller_name] as [string, string]] : []),
    ...(o.buyer_name ? [["Bought by", o.buyer_name] as [string, string]] : []),
    ...(o.discount_pct > 0 ? [["Price", m(o.shown_minor)] as [string, string], ["Coupon", `${o.coupon_code ?? ""} ${o.discount_pct}% off`.trim()] as [string, string]] : []),
    ["Paid", m(o.paid_minor)],
    ...(o.gateway_payment_id ? [["Payment", `Razorpay ${o.gateway_payment_id}`] as [string, string]] : []),
    ...(o.status === "refunded" ? [["Money given back", when(o.refunded_at)] as [string, string]] : []),
  ];
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Receipt ${esc(shortOrderNo(o.id))}, 50mm Retina World</title>
<style>body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1c1c1f;background:#fff;margin:0}main{max-width:620px;margin:0 auto;padding:32px 20px}
h1{font-size:22px;margin:0}p{margin:4px 0 24px;color:#5f5f66}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 0;border-top:1px solid #e4e4e8;vertical-align:top}
th{width:38%;font-weight:500;color:#5f5f66}button{margin-top:24px;font:600 15px sans-serif;padding:10px 20px;border-radius:8px;border:1px solid #1c1c1f;background:#1c1c1f;color:#fff;cursor:pointer}
@media print{button{display:none}}</style></head><body><main><h1>50mm Retina World</h1><p>Receipt for a photo licence</p>
<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>
<button type="button" onclick="window.print()">Print or save as PDF</button></main></body></html>`;
}

/**
 * Opens the receipt of an order in a new tab. `known` = the order as the caller already has it (Admin → Orders);
 * without it the order is read (Admin only, for now).
 */
export async function openReceipt(orderId: string, known?: ReceiptOrder): Promise<void> {
  const tab = typeof window !== "undefined" ? window.open("", "_blank") : null;   // opened at once, so no pop-up blocker stops it
  try {
    const o = known ?? (await adminOrder(orderId));
    if (!o) throw new Error("This order was not found.");
    const blob = new Blob([receiptHtml(o)], { type: "text/html;charset=utf-8" });
    if (tab) tab.location.href = URL.createObjectURL(blob);
    else await saveBlob(blob, `receipt-${shortOrderNo(o.id)}.html`);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
