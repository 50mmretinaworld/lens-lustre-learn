import { describe, expect, it } from "vitest";
import { cleanCode, COUPON_RE, couponExample } from "../coupons";

describe("coupons (step 5, SQL 8050)", () => {
  it("the Owner's example: ₹100, 20% coupon, 2% fee, 10% commission → photographer ₹68.40", () => {
    expect(couponExample(10000, 20, 10, 2)).toEqual({ paid: 8000, fee: 160, commission: 1000, photographer: 6840 });
  });
  it("commission stays on the SHOWN price, so only the photographer's share shrinks", () => {
    const none = couponExample(10000, 0, 10, 2);
    const some = couponExample(10000, 20, 10, 2);
    expect(some.commission).toBe(none.commission);
    expect(none.photographer - some.photographer).toBe((none.paid - some.paid) - (none.fee - some.fee));
  });
  it("codes are upper-case letters and numbers, 4 to 20", () => {
    expect(cleanCode(" diwali-20 ")).toBe("DIWALI20");
    expect(COUPON_RE.test("AB1")).toBe(false);
    expect(COUPON_RE.test(cleanCode("festive2026"))).toBe(true);
  });
});
