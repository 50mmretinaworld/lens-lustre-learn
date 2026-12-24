/**
 * Google Play purchase → verdict, for the Photo Marketplace (step 6, SQL 20261224_8060).
 * No imports on purpose: the app's tests check this rule directly (src/lib/marketplace/__tests__).
 *
 * Google's answer (purchases.products.get) is trusted only when ALL of these hold:
 *   purchaseState 0 (purchased; 2 = pending → wait, 1 = cancelled → refuse)
 *   obfuscatedExternalAccountId = OUR order id (the app passes it when it starts the purchase), so a purchase made
 *   for one order can never pay for another one.
 */
export interface PlayPurchase {
  purchaseState?: number;
  consumptionState?: number;
  acknowledgementState?: number;
  orderId?: string;
  obfuscatedExternalAccountId?: string;
  purchaseType?: number;          // 0 = test (licence tester), 1 = promo, 2 = rewarded; absent = real
  regionCode?: string;
}

export type PlayVerdict =
  | { ok: true; storeOrderId: string | null; detail: Record<string, unknown> }
  | { ok: false; wait: true }
  | { ok: false; wait: false; code: string; message: string };

export function playVerdict(p: PlayPurchase | null, orderId: string): PlayVerdict {
  if (!p) return { ok: false, wait: false, code: "MP-PAY-032", message: "Google Play does not know this purchase" };
  if (p.purchaseState === 2) return { ok: false, wait: true };
  if (p.purchaseState !== 0) return { ok: false, wait: false, code: "MP-PAY-033", message: "this purchase was cancelled" };
  if (p.obfuscatedExternalAccountId !== orderId) {
    return { ok: false, wait: false, code: "MP-PAY-031", message: "this purchase belongs to another order" };
  }
  const gpa = typeof p.orderId === "string" && /^GPA\.[0-9-]{10,60}(\.\.[0-9]{1,5})?$/.test(p.orderId) ? p.orderId : null;
  return {
    ok: true,
    storeOrderId: gpa,
    detail: { purchase_type: p.purchaseType ?? null, region: p.regionCode ?? null, test: p.purchaseType === 0 },
  };
}
