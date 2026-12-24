/**
 * Photo Marketplace step 6 — buying INSIDE the Android app with Google Play Billing (SQL 20261224_8060).
 * (The iPhone app gets Apple In-App Purchase in step 7; until then the shop is not in the iPhone app at all.)
 *
 * Store rules: inside a store app, digital goods are paid ONLY through the store — so in the Android app the
 * Razorpay path is never offered. The plugin is @capgo/native-purchases (registered as "NativePurchases").
 *
 * IMPORTANT: this file must NOT import any @capacitor/* or @capgo/* package — those are installed only in the app
 * CI builds; the native bridge is reached through `window.Capacitor` (same rule as lib/native/appReview.ts).
 * An app built before the plugin was added has no Plugins.NativePurchases → inAppReady() is false and the page
 * asks the member to update the app.
 *
 * Path: mp_order_place(channel android) — the DATABASE sets the price and names the store product (price step)
 *   → Google Play's own sheet (the order id rides along as the obfuscated account id)
 *   → edge mp-store-verify asks GOOGLE whether it is real and for THIS order, records it, consumes it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency, Licence } from "./money";
import { invoke, type BuyResult } from "./orders";

const db = supabase as unknown as SupabaseClient;

type Product = { identifier: string; priceString?: string };
type Transaction = { purchaseToken?: string; orderId?: string; transactionId?: string };
type NativePurchasesPlugin = {
  getProducts: (o: { productIdentifiers: string[]; productType?: string }) => Promise<{ products: Product[] }>;
  purchaseProduct: (o: {
    productIdentifier: string; productType?: string; appAccountToken?: string; isConsumable?: boolean; autoAcknowledgePurchases?: boolean;
  }) => Promise<Transaction>;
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

/** The Android app has Google Play Billing (an older app build does not). */
export const inAppReady = (): boolean => appStore() === "android" && !!plugin();

/** Google's own price text for a product (the member's local currency), or null. */
export async function storePrice(productId: string): Promise<string | null> {
  try {
    const r = await plugin()?.getProducts({ productIdentifiers: [productId], productType: "inapp" });
    return r?.products?.find((x) => x.identifier === productId)?.priceString ?? null;
  } catch {
    return null;
  }
}

const cancelled = (e: unknown) => /cancel/i.test(e instanceof Error ? e.message : String(e));

async function verify(orderId: string, productId: string, token: string, tries = 6): Promise<BuyResult> {
  for (let i = 0; i < tries; i++) {
    const r = await invoke<{ status: string; licence_no?: string | null }>("mp-store-verify",
      { order_id: orderId, product_id: productId, purchase_token: token });
    if (r.status === "paid" || r.status === "released" || r.status === "refunded") {
      return { kind: "paid", orderId, licenceNo: r.licence_no ?? null };
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  return { kind: "waiting", orderId };
}

/** The whole in-app purchase. `onPaying` fires once Google says the member paid (the server is then checking it). */
export async function buyInApp(photoId: string, licence: Licence, currency: Currency, coupon: string | null,
                               onPaying?: () => void): Promise<BuyResult> {
  const p = plugin();
  if (appStore() !== "android" || !p) throw new Error("MP-APP-010: update the app to buy photos");
  const { data, error } = await db.rpc("mp_order_place",
    { _photo: photoId, _licence: licence, _currency: currency, _coupon: coupon, _channel: "android" });
  if (error) throw new Error(error.message);
  const o = (data as Array<{ order_id: string; product_id: string | null }> | null)?.[0];
  if (!o?.order_id || !o.product_id) throw new Error("MP-ORDER-009: the order was not made");
  let t: Transaction;
  try {
    t = await p.purchaseProduct({
      productIdentifier: o.product_id, productType: "inapp", appAccountToken: o.order_id,
      isConsumable: false, autoAcknowledgePurchases: false,   // the SERVER consumes it after checking with Google
    });
  } catch (e) {
    if (cancelled(e)) return { kind: "closed" };
    throw e;
  }
  if (!t?.purchaseToken) return { kind: "waiting", orderId: o.order_id };
  onPaying?.();
  return verify(o.order_id, o.product_id, t.purchaseToken);
}
