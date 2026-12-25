import { describe, expect, it } from "vitest";
import { playVerdict } from "../../../../supabase/functions/_shared/playVerdict";

const ORDER = "44444444-4444-4444-8444-444444444444";

describe("Google Play purchase verdict (step 6, SQL 8060)", () => {
  it("purchased, for THIS order → recorded with Google's order id", () => {
    const v = playVerdict({ purchaseState: 0, obfuscatedExternalAccountId: ORDER, orderId: "GPA.1234-5678-9012-34567", regionCode: "IN" }, ORDER);
    expect(v).toEqual({ ok: true, storeOrderId: "GPA.1234-5678-9012-34567", detail: { purchase_type: null, region: "IN", test: false } });
  });
  it("a purchase made for another order never pays this one", () => {
    const v = playVerdict({ purchaseState: 0, obfuscatedExternalAccountId: "55555555-5555-4555-8555-555555555555" }, ORDER);
    expect(v).toMatchObject({ ok: false, wait: false, code: "MP-PAY-031" });
  });
  it("pending → wait; cancelled → refused; unknown to Google → refused", () => {
    expect(playVerdict({ purchaseState: 2, obfuscatedExternalAccountId: ORDER }, ORDER)).toEqual({ ok: false, wait: true });
    expect(playVerdict({ purchaseState: 1, obfuscatedExternalAccountId: ORDER }, ORDER)).toMatchObject({ code: "MP-PAY-033" });
    expect(playVerdict(null, ORDER)).toMatchObject({ code: "MP-PAY-032" });
  });
  it("a licence-tester purchase is marked as a test; an odd order id is not stored", () => {
    const v = playVerdict({ purchaseState: 0, obfuscatedExternalAccountId: ORDER, purchaseType: 0, orderId: "weird" }, ORDER);
    expect(v).toMatchObject({ ok: true, storeOrderId: null, detail: { test: true } });
  });
});
