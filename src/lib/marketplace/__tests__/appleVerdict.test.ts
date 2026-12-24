import { describe, expect, it } from "vitest";
import { appleVerdict, type AppleTransaction } from "../../../../supabase/functions/_shared/appleVerdict";
import { storeProductId } from "../storeBuy";

const ORDER = "0b9a3c1e-5d2f-4a6b-9c8d-7e6f5a4b3c2d";
const BUNDLE = "com.fiftymmretina.app";
const good: AppleTransaction = {
  transactionId: "2000000812345678", originalTransactionId: "2000000812345678", bundleId: BUNDLE,
  productId: "mp_inr_199", appAccountToken: ORDER.toUpperCase(), type: "Consumable", quantity: 1,
  environment: "Production", storefront: "IND",
};

describe("Apple In-App Purchase verdict (step 7)", () => {
  it("accepts Apple's own record of this order's product, in this app", () => {
    const v = appleVerdict(good, ORDER, "mp_inr_199", BUNDLE);
    expect(v).toEqual({ ok: true, storeOrderId: "2000000812345678",
      detail: { environment: "Production", storefront: "IND", test: false, original_transaction_id: "2000000812345678" } });
  });

  it("marks sandbox purchases (TestFlight, App Review) as test", () => {
    const v = appleVerdict({ ...good, environment: "Sandbox" }, ORDER, "mp_inr_199", BUNDLE);
    expect(v.ok && v.detail.test).toBe(true);
  });

  it.each([
    ["unknown to Apple", null, "MP-PAY-032"],
    ["not a numeric transaction id", { ...good, transactionId: "abc" }, "MP-PAY-032"],
    ["another app", { ...good, bundleId: "com.other.app" }, "MP-PAY-034"],
    ["another product", { ...good, productId: "mp_inr_99" }, "MP-PAY-022"],
    ["another order", { ...good, appAccountToken: "11111111-2222-4333-8444-555555555555" }, "MP-PAY-031"],
    ["no order at all", { ...good, appAccountToken: undefined }, "MP-PAY-031"],
    ["refunded", { ...good, revocationDate: 1766500000000 }, "MP-PAY-033"],
    ["more than one item", { ...good, quantity: 2 }, "MP-PAY-035"],
  ] as const)("refuses a purchase: %s", (_why, t, code) => {
    const v = appleVerdict(t as AppleTransaction | null, ORDER, "mp_inr_199", BUNDLE);
    expect(v.ok).toBe(false);
    expect("code" in v ? v.code : null).toBe(code);
  });
});

describe("store product names (same as SQL mp_store_product)", () => {
  it("₹ whole rupees, $ cents", () => {
    expect(storeProductId("inr", 19900)).toBe("mp_inr_199");
    expect(storeProductId("usd", 299)).toBe("mp_usd_299");
    expect(storeProductId("inr", 19950)).toBeNull();
    expect(storeProductId("usd", 0)).toBeNull();
  });
});
