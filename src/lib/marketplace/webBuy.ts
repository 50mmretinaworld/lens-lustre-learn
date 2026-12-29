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
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { BasketItem } from "./cart";
import type { Currency, Licence } from "./money";
import { invoke, type BuyResult } from "./orders";
import { noteSearchSale } from "./searchTrail";

/** Asks the server until it has read the captured payment from Razorpay (a few seconds at most). */
export async function confirmOrder(orderId: string, tries = 6): Promise<BuyResult> {
  for (let i = 0; i < tries; i++) {
    const r = await invoke<{ status: string; licence_no?: string | null }>("mp-confirm", { order_id: orderId });
    if (r.status === "paid" || r.status === "released" || r.status === "refunded") {
      noteSearchSale(orderId);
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

/** `back`: money of photos that went off sale while the buyer paid; it is sent back (smallest unit). */
export type ManyResult = { kind: "paid"; sold: number; back: number } | { kind: "waiting" } | { kind: "closed" };

async function confirmMany(checkoutId: string, tries = 6): Promise<ManyResult> {
  for (let i = 0; i < tries; i++) {
    const r = await invoke<{ status: string; sold?: number; back_minor?: number }>("mp-confirm", { checkout_id: checkoutId });
    if (r.status === "paid") { noteSearchSale(checkoutId); return { kind: "paid", sold: Number(r.sold ?? 0), back: Number(r.back_minor ?? 0) }; }
    if (i + 1 < tries) await new Promise((res) => setTimeout(res, 2000));
  }
  return { kind: "waiting" };
}

/** One payment for many photos (SQL 20261229_8240). `expect` is the sum the buyer saw: another sum is never charged. */
export async function buyMany(items: BasketItem[], currency: Currency, coupon: string | null, expect: number, buyer: { name?: string; email?: string },
                              onPaying?: () => void): Promise<ManyResult> {
  const c = await invoke<{ checkout_id: string; key_id: string; razorpay_order_id: string; amount: number; currency: string; photos: number; title: string }>(
    "mp-checkout", { items, currency, expect, ...(coupon ? { coupon } : {}) });
  const paid = await openRazorpay({
    key: c.key_id, amount: c.amount, currency: c.currency, order_id: c.razorpay_order_id, name: "50mm Retina World",
    description: (c.photos === 1 ? `Photo licence · ${c.title}` : `${c.photos} photo licences`).slice(0, 250),
    prefill: buyer,
  });
  if (!paid) return { kind: "closed" };
  onPaying?.();
  return confirmMany(c.checkout_id);
}

/**
 * The browser was closed, or the network went away, between paying and the answer: My purchases asks once more, so a payment
 * is never left without its licences. Answers how many payments are done now.
 */
export async function finishOpenPayments(): Promise<number> {
  const { data } = await (supabase as unknown as SupabaseClient).rpc("mp_my_unconfirmed");
  let done = 0;
  for (const u of (data ?? []) as { kind: "order" | "checkout"; id: string }[]) {
    try {
      const r = await invoke<{ status: string }>("mp-confirm", u.kind === "order" ? { order_id: u.id } : { checkout_id: u.id });
      if (r.status !== "waiting") done++;
    } catch { /* refused and given back, or not reachable now: the next visit asks again */ }
  }
  return done;
}
