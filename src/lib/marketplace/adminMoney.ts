/**
 * Admin → Marketplace: Orders, money back, the Sales box, money by month, earlier settings and what coupons gave away
 * (SQL 20261229_8270, Edge Function mp-refund). The database checks the admin role in every call; nothing here decides
 * an amount: the screens show what the database answers.
 *
 * Several orders may share one Razorpay payment (the cart): every order still has its own amount, and money is given
 * back order by order (mp-refund refunds only that order's part of the payment).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { csvMoney, toCsv } from "./csv";
import type { Currency } from "./money";
import { invoke, type AdminOrder, type AskKind } from "./orders";

const db = supabase as unknown as SupabaseClient;
async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const n = (v: unknown) => (v == null ? 0 : Number(v));

// ── Orders ──
export type OrdersTab = "all" | "paid" | "created" | "expired" | "refunded";
export interface RefundAsk { status: "asked" | "sent" | "failed"; asked_at: string; done_at: string | null; error: string | null; amount_minor: number; refund_id: string | null }
export interface AdminOrderRow extends AdminOrder {
  preview_key: string | null;
  gateway: "razorpay" | "google_play" | "app_store";
  due_minor: number;
  discount_pct: number;
  coupon_code: string | null;
  voided: boolean;
  /** 5, and what the team gave on top (SQL 20261229_8330). */
  download_limit?: number;
  mailed_at: string | null;
  refund: RefundAsk | null;
}
export interface OrderSums { currency: Currency; n: number; paid: number; fee: number; commission: number; photographer: number }
export interface OrdersPage { total: number; counts: Record<OrdersTab, number>; sums: OrderSums[]; rows: AdminOrderRow[] }
export interface OrdersAsk { /** one photographer; held = only what is not in the Wallet yet */ seller?: string | null; held?: boolean; q?: string; from?: string | null; to?: string | null; tab?: OrdersTab; limit?: number; offset?: number; order?: string }

const MONEY_KEYS = ["shown_minor", "due_minor", "paid_minor", "fee_minor", "tax_minor", "commission_minor", "photographer_minor", "commission_pct", "wallet_usd", "usd_rate", "downloads", "discount_pct"] as const;
function row(r: Record<string, unknown>): AdminOrderRow {
  const o: Record<string, unknown> = { ...r };
  for (const k of MONEY_KEYS) if (o[k] != null) o[k] = Number(o[k]);
  if (o.refund && typeof o.refund === "object") o.refund = { ...(o.refund as object), amount_minor: n((o.refund as { amount_minor?: unknown }).amount_minor) };
  return o as unknown as AdminOrderRow;
}

export const ORDERS_PAGE = 50;

export async function adminOrdersList(a: OrdersAsk = {}): Promise<OrdersPage> {
  const r = await call<{ total: unknown; counts: Record<string, unknown>; sums: Record<string, unknown>[]; rows: Record<string, unknown>[] }>("admin_mp_orders_list", {
    _q: a.q?.trim() || null, _from: a.from || null, _to: a.to || null, _tab: a.tab ?? "all", _limit: a.limit ?? ORDERS_PAGE, _offset: a.offset ?? 0, _order: a.order ?? null,
    ...(a.seller ? { _seller: a.seller } : {}), ...(a.held ? { _held: true } : {}),          // SQL 20261229_8330
  });
  const c = r?.counts ?? {};
  return {
    total: n(r?.total),
    counts: { all: n(c.all), paid: n(c.paid), created: n(c.created), expired: n(c.expired), refunded: n(c.refunded) },
    sums: (r?.sums ?? []).map((s) => ({ currency: s.currency as Currency, n: n(s.n), paid: n(s.paid), fee: n(s.fee), commission: n(s.commission), photographer: n(s.photographer) })),
    rows: (r?.rows ?? []).map(row),
  };
}

/** One order (the receipt, a link from elsewhere). */
export async function adminOrder(id: string): Promise<AdminOrderRow | null> {
  return (await adminOrdersList({ order: id, limit: 1 })).rows[0] ?? null;
}

/** Every order with money in a date range (paid, in Wallet, given back), for the accountant. Read 500 at a time. */
export async function ordersWithMoney(from: string | null, to: string | null): Promise<AdminOrderRow[]> {
  const out: AdminOrderRow[] = [];
  for (const tab of ["paid", "refunded"] as const) {
    for (let off = 0; off < 100_000; off += 500) {
      const p = await adminOrdersList({ from, to, tab, limit: 500, offset: off });
      out.push(...p.rows);
      if (p.rows.length < 500) break;
    }
  }
  return out.sort((x, y) => (x.paid_at ?? x.created_at).localeCompare(y.paid_at ?? y.created_at));
}

/** "8c1f27aa-…" → "8c1f-27aa": what the Orders page shows and finds. */
export const shortOrderNo = (id: string) => `${id.slice(0, 4)}-${id.slice(4, 8)}`;
/** "pay_Q27hd8xYz…" → "pay_Q27hd8". The copy button copies all of it. */
export const shortPayId = (id: string) => (id.length > 10 ? id.slice(0, 10) : id);

const STATE_CSV: Record<string, string> = { paid: "Paid, share held", released: "Paid, in Wallet", refunded: "Money given back", created: "Not paid", expired: "Abandoned" };
const day = (s: string | null) => (s ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(s)) : "");

export function ordersCsv(rows: AdminOrderRow[]): string {
  return toCsv(
    ["Order number", "Order id", "Paid on", "Photo", "Licence", "Licence number", "Buyer", "Photographer", "Currency", "Shown price", "Coupon", "Paid",
      "Payment fee", "GST in the fee", "Our commission", "Photographer part", "State", "Given back on", "Razorpay payment id", "Razorpay order id"],
    rows.map((o) => [shortOrderNo(o.id), o.id, day(o.paid_at), o.title, o.licence === "standard" ? "Standard" : "Extended", o.licence_no, o.buyer_name, o.seller_name,
      o.currency.toUpperCase(), csvMoney(o.shown_minor), o.coupon_code ? `${o.coupon_code} (${o.discount_pct}%)` : "", csvMoney(o.paid_minor), csvMoney(o.fee_minor),
      csvMoney(o.tax_minor), csvMoney(o.commission_minor), csvMoney(o.photographer_minor), STATE_CSV[o.status] ?? o.status, day(o.refunded_at), o.gateway_payment_id, o.gateway_order_id]),
  );
}

/* ── what buyers ask about a purchase (SQL 20261229_8330) ── */

export interface OrderAsk {
  id: string; order_id: string; kind: AskKind; words: string | null; created_at: string; done_at: string | null; answer: string | null; gave: number | null;
  title: string; licence: "standard" | "extended"; licence_no: string | null; currency: Currency; paid_minor: number; order_status: string; preview_key: string | null;
  buyer_id: string | null; buyer_name: string | null; downloads: number; download_limit: number;
}
export async function orderAsks(done = false): Promise<OrderAsk[]> {
  const { data, error } = await db.rpc("admin_mp_order_asks", { _done: done });
  if (error) throw new Error(error.message);
  return ((data ?? []) as OrderAsk[]).map((a) => ({ ...a, paid_minor: Number(a.paid_minor) }));
}
/** The answer goes to the buyer by e-mail; `more` gives that many downloads. true = the e-mail went out. */
export async function answerAsk(id: string, answer: string, more = 0): Promise<boolean> {
  const { data, error } = await db.rpc("admin_mp_order_ask_answer", { _id: id, _answer: answer.trim() || null, _more: more });
  if (error) throw new Error(error.message);
  return data === true;
}

export interface MoneyBack { status: "refunded" | "already_refunded"; refund_id?: string; amount_minor?: number; currency?: Currency }
/** Gives this order's money back through Razorpay (Edge Function mp-refund, the server's own keys). */
export const giveMoneyBack = (orderId: string, reason: string) => invoke<MoneyBack>("mp-refund", { order_id: orderId, reason: reason.trim() });

// ── Sales box ──
export type SalesPeriod = "7" | "30" | "90" | "month";
export interface SalesDay { day: string; n: number; inr: number; usd: number }
export interface SalesTotal { n: number; inr: number; usd: number }
export interface Sales { days: SalesDay[]; now: SalesTotal; before: SalesTotal }

/** Today in India as YYYY-MM-DD. */
export const indiaToday = (at = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(at);
export function addDays(d: string, k: number): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + k);
  return t.toISOString().slice(0, 10);
}
/** The days of a period, ending today (This month: from the 1st). */
export function periodDays(p: SalesPeriod, today = indiaToday()): { from: string; to: string } {
  if (p === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: addDays(today, -(Number(p) - 1)), to: today };
}
const total = (t: Record<string, unknown> | undefined): SalesTotal => ({ n: n(t?.n), inr: n(t?.inr), usd: n(t?.usd) });
export async function sales(from: string, to: string): Promise<Sales> {
  const r = await call<{ days: Record<string, unknown>[] | null; now: Record<string, unknown>; before: Record<string, unknown> }>("admin_mp_sales", { _from: from, _to: to });
  return { days: (r?.days ?? []).map((d) => ({ day: String(d.day).slice(0, 10), n: n(d.n), inr: n(d.inr), usd: n(d.usd) })), now: total(r?.now), before: total(r?.before) };
}
/** "18% more than before" / "12% less than before" / "Same as before"; null when there was nothing before. Counts licences. */
export function compareWords(now: number, before: number): { text: string; tone: "ok" | "bad" | undefined } | null {
  if (before <= 0) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: "Same as before", tone: undefined };
  return pct > 0 ? { text: `${pct}% more than before`, tone: "ok" } : { text: `${-pct}% less than before`, tone: "bad" };
}

// ── money by month ──
export interface MoneyMonth { month: string; currency: Currency; n: number; paid: number; fee: number; commission: number; photographer: number; refunded: number; held: number; to_wallets: number; wallet_usd: number }
export async function moneyMonths(months = 24): Promise<MoneyMonth[]> {
  const r = await call<Record<string, unknown>[] | null>("admin_mp_money_months", { _months: months });
  return (r ?? []).map((m) => ({
    month: String(m.month).slice(0, 7), currency: m.currency as Currency, n: n(m.n), paid: n(m.paid), fee: n(m.fee), commission: n(m.commission),
    photographer: n(m.photographer), refunded: n(m.refunded), held: n(m.held), to_wallets: n(m.to_wallets), wallet_usd: n(m.wallet_usd),
  }));
}
export function monthsCsv(rows: MoneyMonth[]): string {
  return toCsv(["Month", "Currency", "Sales", "Paid", "Payment fee", "Ours", "Photographers", "Money given back", "Held", "Sent to Wallets", "Sent to Wallets in $"],
    rows.map((m) => [m.month, m.currency.toUpperCase(), m.n, csvMoney(m.paid), csvMoney(m.fee), csvMoney(m.commission), csvMoney(m.photographer), csvMoney(m.refunded),
      csvMoney(m.held), csvMoney(m.to_wallets), m.wallet_usd]));
}

// ── earlier settings ──
export interface SavedSettings { saved_at: string; saved_by: string | null; saved_by_name: string | null; settings: Record<string, unknown> }
export const settingsHistory = async (limit = 30) => (await call<SavedSettings[] | null>("admin_mp_settings_history", { _limit: limit })) ?? [];

// ── coupons ──
export interface CouponMoney { coupon_id: string; uses: number; off_inr: number; off_usd: number }
export async function couponTotals(): Promise<Map<string, CouponMoney>> {
  const r = (await call<Record<string, unknown>[] | null>("admin_mp_coupon_totals")) ?? [];
  return new Map(r.map((x) => [String(x.coupon_id), { coupon_id: String(x.coupon_id), uses: n(x.uses), off_inr: n(x.off_inr), off_usd: n(x.off_usd) }]));
}
export interface CouponOrder { id: string; paid_at: string; title: string; photo_id: string | null; preview_key: string | null; currency: Currency; shown_minor: number; paid_minor: number; off_minor: number; buyer_id: string | null; buyer_name: string | null }
export async function couponOrders(coupon: string): Promise<CouponOrder[]> {
  const r = (await call<Record<string, unknown>[] | null>("admin_mp_coupon_orders", { _coupon: coupon })) ?? [];
  return r.map((x) => ({ ...(x as unknown as CouponOrder), shown_minor: n(x.shown_minor), paid_minor: n(x.paid_minor), off_minor: n(x.off_minor) }));
}
