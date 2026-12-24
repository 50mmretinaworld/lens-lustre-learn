/**
 * Photo Marketplace step 4 — buying, purchases, sales and the admin order list, in ONE place (SQL 20261224_8040).
 *
 *   buy        edge mp-checkout (the DATABASE reads the price) → Razorpay Checkout → edge mp-confirm (the SERVER
 *              reads the payment from Razorpay, records the Owner's split, issues the licence)
 *   buyer      mp_my_purchases · /api/market/download (the original file; at most 5 downloads, each logged)
 *   seller     mp_my_sales (held / in Wallet / refunded)
 *   admin      admin_mp_orders · admin_mp_order_refund
 * Nothing here decides a price or an amount — the screens only show what the database answers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { SITE_API, siteFetch } from "@/lib/net/siteApi";
import { openRazorpay } from "@/lib/payments/razorpayCheckout";
import { saveBlob } from "@/lib/saveFile";
import type { Currency, Licence } from "./money";

const db = supabase as unknown as SupabaseClient;

/** The buyer's page: every licence they bought, with downloads. */
export const PURCHASES_PATH = "/marketplace/purchases";

export type OrderStatus ="created" | "expired" | "paid" | "released" | "refunded";

export const ORDER_WORDS: Record<OrderStatus, string> = {
  created: "Not paid",
  expired: "Not paid (closed)",
  paid: "Paid · share held",
  released: "Paid · in Wallet",
  refunded: "Refunded",
};

export interface Purchase {
  id: string;
  photo_id: string | null;
  title: string;
  licence: Licence;
  currency: Currency;
  paid_minor: number;
  status: OrderStatus;
  licence_no: string;
  downloads: number;
  download_limit: number;
  paid_at: string;
  preview_key: string | null;
  seller_id: string | null;
  seller_name: string | null;
  seller_handle: string | null;
  can_download: boolean;
}

export interface Sale {
  id: string;
  photo_id: string | null;
  title: string;
  licence: Licence;
  currency: Currency;
  channel: "web" | "android" | "ios";
  shown_minor: number;
  paid_minor: number;
  fee_minor: number;
  commission_pct: number;
  commission_minor: number;
  photographer_minor: number;
  status: OrderStatus;
  licence_no: string;
  paid_at: string;
  hold_until: string;
  released_at: string | null;
  wallet_usd: number | null;
  usd_rate: number | null;
}

export interface AdminOrder extends Omit<Sale, "status" | "paid_at" | "licence_no" | "hold_until"> {
  paid_at: string | null;
  licence_no: string | null;
  hold_until: string | null;
  status: OrderStatus;
  created_at: string;
  tax_minor: number | null;
  downloads: number;
  refunded_at: string | null;
  refund_note: string | null;
  gateway_order_id: string | null;
  gateway_payment_id: string | null;
  buyer_id: string | null;
  buyer_name: string | null;
  seller_id: string | null;
  seller_name: string | null;
}

const NUM_KEYS = ["paid_minor", "shown_minor", "fee_minor", "tax_minor", "commission_pct", "commission_minor",
  "photographer_minor", "downloads", "download_limit", "wallet_usd", "usd_rate"] as const;

function numbers<T>(r: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...r };
  for (const k of NUM_KEYS) if (k in out && out[k] != null) out[k] = Number(out[k]);
  return out as T;
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

/** The edge functions answer { error: "MP-…: words" } with a non-2xx status; supabase-js hides the body. */
export async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    let msg = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try { const b = (await ctx.json()) as { error?: string }; if (b?.error) msg = b.error; } catch { /* keep */ }
    }
    throw new Error(msg);
  }
  if (data && typeof data === "object" && "error" in data && (data as { error?: string }).error) {
    throw new Error((data as { error: string }).error);
  }
  return data as T;
}

export type BuyResult =
  | { kind: "paid"; orderId: string; licenceNo: string | null }
  | { kind: "waiting"; orderId: string }
  | { kind: "closed" };

/** Asks the server until it has read the captured payment from Razorpay (a few seconds at most). */
export async function confirmOrder(orderId: string, tries = 6): Promise<BuyResult> {
  for (let i = 0; i < tries; i++) {
    const r = await invoke<{ status: string; licence_no?: string | null }>("mp-confirm", { order_id: orderId });
    if (r.status === "paid" || r.status === "released" || r.status === "refunded") {
      return { kind: "paid", orderId, licenceNo: r.licence_no ?? null };
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  return { kind: "waiting", orderId };
}

/** The whole purchase. `onPaying` fires once Razorpay says the buyer paid (the server is then checking it). */
export async function buyLicence(photoId: string, licence: Licence, currency: Currency, buyer: { name?: string; email?: string },
                                 onPaying?: () => void, coupon?: string | null): Promise<BuyResult> {
  const c = await invoke<{ order_id: string; key_id: string; razorpay_order_id: string; amount: number; currency: string; title: string }>(
    "mp-checkout", { photo_id: photoId, licence, currency, ...(coupon ? { coupon } : {}) });
  const paid = await openRazorpay({
    key: c.key_id,
    amount: c.amount,
    currency: c.currency,
    order_id: c.razorpay_order_id,
    name: "50mm Retina World",
    description: `${licence === "standard" ? "Standard" : "Extended"} licence · ${c.title}`.slice(0, 250),
    prefill: buyer,
  });
  if (!paid) return { kind: "closed" };
  onPaying?.();
  return confirmOrder(c.order_id);
}

export async function myPurchases(): Promise<Purchase[]> {
  const { data, error } = await db.rpc("mp_my_purchases");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => numbers<Purchase>(r));
}

export async function mySales(): Promise<Sale[]> {
  const { data, error } = await db.rpc("mp_my_sales");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => numbers<Sale>(r));
}

export async function adminOrders(status: OrderStatus | null): Promise<AdminOrder[]> {
  const { data, error } = await db.rpc("admin_mp_orders", { _status: status });
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => numbers<AdminOrder>(r));
}

export async function adminRefund(orderId: string, note: string): Promise<void> {
  const { error } = await db.rpc("admin_mp_order_refund", { _order: orderId, _note: note.trim() });
  fail(error);
}

/** Downloads the ORIGINAL file of a licence (one of 5). Saves it with the licence number in its name. */
export async function downloadLicence(orderId: string): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const jwt = data.session?.access_token;
  if (!jwt) throw new Error("Please sign in again.");
  const res = await siteFetch(SITE_API.marketDownload, {
    method: "POST",
    headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
    body: JSON.stringify({ order_id: orderId }),
  });
  if (!res.ok) {
    let msg = `The download did not start (${res.status}).`;
    try { const b = (await res.json()) as { message?: string }; if (b?.message) msg = b.message; } catch { /* keep */ }
    throw new Error(msg);
  }
  const cd = res.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? "photo.jpg";
  await saveBlob(await res.blob(), name);
}

export interface StoreProduct { product_id: string; currency: Currency; price_minor: number; price_text: string }

/** Admin: every in-app product id the stores must have (one per price step, SQL 8060). */
export async function adminStoreProducts(): Promise<StoreProduct[]> {
  const { data, error } = await db.rpc("admin_mp_store_products");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...(r as unknown as StoreProduct), price_minor: Number(r.price_minor) }));
}

/** Sum of shares by currency for a set of sales (smallest unit). */
export function totalsByCurrency(sales: Sale[], status: OrderStatus): Partial<Record<Currency, number>> {
  const t: Partial<Record<Currency, number>> = {};
  for (const s of sales) if (s.status === status) t[s.currency] = (t[s.currency] ?? 0) + s.photographer_minor;
  return t;
}
