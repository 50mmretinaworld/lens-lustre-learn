/**
 * Photo Marketplace — buying ON THE WEBSITE (step 4, SQL 20261224_8040):
 *   edge mp-checkout (the DATABASE reads the price) → Razorpay Checkout → edge mp-confirm (the SERVER reads the
 *   payment from Razorpay, records the Owner's split, issues the licence).
 *
 * Its own file on purpose: the iPhone app file must not contain this path at all (App Store 3.1.1 / 2.5.19), so
 * scripts/ios-no-payments.mjs replaces THIS whole file in the iPhone build. The apps buy through the store
 * (storeBuy.ts).
 */
import { openRazorpay } from "@/lib/payments/razorpayCheckout";
import type { Currency, Licence } from "./money";
import { invoke, type BuyResult } from "./orders";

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
