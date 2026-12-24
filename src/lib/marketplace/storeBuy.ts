/**
 * Photo Marketplace — buying INSIDE the apps (SQL 20261224_8060):
 *   Android (step 6) Google Play Billing · iPhone (step 7) Apple In-App Purchase.
 *
 * Store rules: inside a store app, digital goods are paid ONLY through the store — so in the apps the Razorpay path
 * is never offered (the iPhone app file does not even contain it: scripts/ios-no-payments.mjs). The plugin is
 * @capgo/native-purchases (registered as "NativePurchases").
 *
 * IMPORTANT: this file must NOT import any @capacitor/* or @capgo/* package — those are installed only in the app
 * CI builds; the native bridge is reached through `window.Capacitor` (same rule as lib/native/appReview.ts).
 * An app built before the plugin was added has no Plugins.NativePurchases → inAppReady() is false and the page
 * asks the member to update the app.
 *
 * Path: mp_order_place(channel android | ios) — the DATABASE sets the price and names the store product (price step)
 *   → the store's own sheet (the order id rides along: Google's obfuscated account id, Apple's appAccountToken)
 *   → edge mp-store-verify asks the STORE whether it is real and for THIS order, and records it
 *   → Google: the server consumes it · Apple: the app finishes the transaction after the server's answer.
 * A purchase the app could not hand over (closed, crashed, offline) stays unfinished in the store; recoverInApp()
 * hands it over the next time My purchases opens.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency, Licence } from "./money";
import { invoke, type BuyResult } from "./orders";

const db = supabase as unknown as SupabaseClient;

type Product = { identifier: string; priceString?: string };
type Transaction = {
  transactionId?: string; purchaseToken?: string; productIdentifier?: string; appAccountToken?: string | null;
};
type NativePurchasesPlugin = {
  getProducts: (o: { productIdentifiers: string[]; productType?: string }) => Promise<{ products: Product[] }>;
  purchaseProduct: (o: {
    productIdentifier: string; productType?: string; appAccountToken?: string; isConsumable?: boolean; autoAcknowledgePurchases?: boolean;
  }) => Promise<Transaction>;
  finishTransaction: (o: { transactionId: string }) => Promise<void>;
  getUnfinishedTransactions: () => Promise<{ transactions: Transaction[] }>;
};
type CapGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: Record<string, unknown> };

const cap = (): CapGlobal | undefined => (window as unknown as { Capacitor?: CapGlobal }).Capacitor;
const plugin = (): NativePurchasesPlugin | undefined => cap()?.Plugins?.NativePurchases as NativePurchasesPlugin | undefined;

/** "android" / "ios" inside an installed app, null on the website. */
export function appStore(): "android" | "ios" | null {
  try {
    if (!cap()?.isNativePlatform?.()) return null;
    const p = cap()?.getPlatform?.();
    return p === "android" || p === "ios" ? p : null;
  } catch {
    return null;
  }
}

/** The app has its store's payment (an older app build does not). */
export const inAppReady = (): boolean => appStore() !== null && !!plugin();

/** The store product of a price — the same naming as SQL mp_store_product (₹ whole rupees, $ cents). Display only:
 *  the DATABASE names the product of every order (and refuses an amount that is not an Admin price step). */
export function storeProductId(currency: Currency, minor: number): string | null {
  if (!Number.isInteger(minor) || minor <= 0) return null;
  if (currency === "inr") return minor % 100 === 0 ? `mp_inr_${minor / 100}` : null;
  return `mp_usd_${minor}`;
}

/** The store's own price text for a product (the member's local currency), or null. */
export async function storePrice(productId: string): Promise<string | null> {
  try {
    const r = await plugin()?.getProducts({ productIdentifiers: [productId], productType: "inapp" });
    return r?.products?.find((x) => x.identifier === productId)?.priceString ?? null;
  } catch {
    return null;
  }
}

const cancelled = (e: unknown) => /cancel/i.test(e instanceof Error ? e.message : String(e));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OURS = /^mp_(inr|usd)_[0-9]{1,7}$/;

/** What proves the purchase to the server: Google's purchase token, Apple's transaction id. */
function proof(t: Transaction): Record<string, string> | null {
  if (appStore() === "android") return t.purchaseToken ? { purchase_token: t.purchaseToken } : null;
  return t.transactionId ? { transaction_id: t.transactionId } : null;
}

async function verify(orderId: string, productId: string, t: Transaction, tries = 6): Promise<BuyResult> {
  const pr = proof(t);
  if (!pr) return { kind: "waiting", orderId };
  for (let i = 0; i < tries; i++) {
    const r = await invoke<{ status: string; licence_no?: string | null }>("mp-store-verify",
      { order_id: orderId, product_id: productId, ...pr });
    if (r.status === "paid" || r.status === "released" || r.status === "refunded") {
      // iPhone: the transaction is finished only now that the server has recorded it
      if (appStore() === "ios" && t.transactionId) await plugin()?.finishTransaction({ transactionId: t.transactionId }).catch(() => {});
      return { kind: "paid", orderId, licenceNo: r.licence_no ?? null };
    }
    if (i < tries - 1) await new Promise((res) => setTimeout(res, 2000));
  }
  return { kind: "waiting", orderId };
}

/** The whole in-app purchase. `onPaying` fires once the store says the member paid (the server is then checking it). */
export async function buyInApp(photoId: string, licence: Licence, currency: Currency, coupon: string | null,
                               onPaying?: () => void): Promise<BuyResult> {
  const p = plugin();
  const channel = appStore();
  if (!channel || !p) throw new Error("MP-APP-010: update the app to buy photos");
  const { data, error } = await db.rpc("mp_order_place",
    { _photo: photoId, _licence: licence, _currency: currency, _coupon: coupon, _channel: channel });
  if (error) throw new Error(error.message);
  const o = (data as Array<{ order_id: string; product_id: string | null }> | null)?.[0];
  if (!o?.order_id || !o.product_id) throw new Error("MP-ORDER-009: the order was not made");
  let t: Transaction;
  try {
    t = await p.purchaseProduct({
      productIdentifier: o.product_id, productType: "inapp", appAccountToken: o.order_id,
      // the SERVER checks with the store first; Google: the server consumes it · Apple: finished after that answer
      isConsumable: false, autoAcknowledgePurchases: false,
    });
  } catch (e) {
    if (cancelled(e)) return { kind: "closed" };
    throw e;
  }
  onPaying?.();
  return verify(o.order_id, o.product_id, t);
}

/**
 * Hands over every shop purchase the store still holds unfinished (the app closed before the server answered).
 * Returns how many were recorded now. Never throws: My purchases must open either way.
 */
export async function recoverInApp(): Promise<number> {
  const p = plugin();
  if (!appStore() || !p) return 0;
  let n = 0;
  try {
    const { transactions } = await p.getUnfinishedTransactions();
    for (const t of transactions ?? []) {
      const order = (t.appAccountToken ?? "").toLowerCase();
      const product = t.productIdentifier ?? "";
      if (!UUID.test(order) || !OURS.test(product)) continue;
      try {
        if ((await verify(order, product, t, 1)).kind === "paid") n++;
      } catch {
        /* the next visit tries again */
      }
    }
  } catch {
    /* no store answer: nothing to hand over now */
  }
  return n;
}
