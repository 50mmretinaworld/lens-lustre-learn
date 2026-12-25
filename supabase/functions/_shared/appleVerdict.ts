/**
 * Apple In-App Purchase → verdict, for the Photo Marketplace (step 7, SQL 20261224_8060).
 * No imports on purpose: the app's tests check this rule directly (src/lib/marketplace/__tests__).
 *
 * The transaction is the one APPLE's App Store Server API returned to our server (signed-in with our own key, over
 * TLS) — never what the app sent. It is trusted only when ALL of these hold:
 *   it is for THIS app (bundle id) and THIS store product (the order's price step)
 *   appAccountToken = OUR order id (the app passes it when it starts the purchase), so a purchase made for one
 *   order can never pay for another one
 *   it was not refunded or revoked, and it is ONE item
 */
export interface AppleTransaction {
  transactionId?: string;
  originalTransactionId?: string;
  bundleId?: string;
  productId?: string;
  appAccountToken?: string;
  type?: string;
  quantity?: number;
  revocationDate?: number;
  environment?: string;        // "Production" | "Sandbox" (TestFlight, App Review, sandbox testers)
  storefront?: string;
  price?: number;
  currency?: string;
}

export type AppleVerdict =
  | { ok: true; storeOrderId: string; detail: Record<string, unknown> }
  | { ok: false; code: string; message: string };

const NUMERIC = /^[0-9]{6,40}$/;

export function appleVerdict(t: AppleTransaction | null, orderId: string, productId: string, bundleId: string): AppleVerdict {
  if (!t || typeof t.transactionId !== "string" || !NUMERIC.test(t.transactionId)) {
    return { ok: false, code: "MP-PAY-032", message: "the App Store does not know this purchase" };
  }
  if (t.bundleId !== bundleId) return { ok: false, code: "MP-PAY-034", message: "this purchase belongs to another app" };
  if (t.productId !== productId) return { ok: false, code: "MP-PAY-022", message: "the store product does not match this order" };
  if ((t.appAccountToken ?? "").toLowerCase() !== orderId) {
    return { ok: false, code: "MP-PAY-031", message: "this purchase belongs to another order" };
  }
  if (t.revocationDate != null) return { ok: false, code: "MP-PAY-033", message: "this purchase was refunded or cancelled" };
  if (t.quantity != null && t.quantity !== 1) return { ok: false, code: "MP-PAY-035", message: "one licence is one item" };
  return {
    ok: true,
    storeOrderId: t.transactionId,
    detail: {
      environment: t.environment ?? null, storefront: t.storefront ?? null, test: t.environment !== "Production",
      original_transaction_id: t.originalTransactionId ?? null,
    },
  };
}
