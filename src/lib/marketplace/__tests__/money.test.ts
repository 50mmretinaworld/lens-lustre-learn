import { describe, expect, it } from "vitest";
import { exampleRows, formatRupees, moneySplit, MoneyError } from "../money";

// The Owner's table (24 Dec 2026) — the SAME six cases the database PROBE checks (PROBE_20261224_8000).
const CASES: Array<[string, number, number, number, number, number]> = [
  // label, shown, paid, fee, commission, photographer (paise, commission 10%)
  ["web, Razorpay 2%", 10000, 10000, 200, 1000, 8800],
  ["web, Razorpay 2% + GST", 10000, 10000, 236, 1000, 8764],
  ["web + 20% coupon", 10000, 8000, 160, 1000, 6840],
  ["app 15%", 10000, 10000, 1500, 1000, 7500],
  ["app + 20% coupon", 10000, 8000, 1200, 1000, 5800],
  ["extended ₹500 web", 50000, 50000, 1000, 5000, 44000],
];

describe("moneySplit — the Owner's rule", () => {
  it.each(CASES)("%s", (_l, shown, paid, fee, commission, photographer) => {
    const s = moneySplit(shown, paid, fee, 10);
    expect(s.commissionPaise).toBe(commission);
    expect(s.photographerPaise).toBe(photographer);
    expect(s.receivedPaise).toBe(paid - fee);
    expect(s.commissionPaise + s.photographerPaise + fee).toBe(paid);
  });

  it("commission is on the SHOWN price, so a coupon costs only the photographer", () => {
    const full = moneySplit(10000, 10000, 0, 10);
    const coupon = moneySplit(10000, 8000, 0, 10);
    expect(coupon.commissionPaise).toBe(full.commissionPaise);
    expect(full.photographerPaise - coupon.photographerPaise).toBe(2000);
  });

  it("refuses a share below zero (90% coupon)", () => {
    expect(() => moneySplit(10000, 1000, 20, 10)).toThrow(MoneyError);
  });

  it("refuses paid > shown, fee > paid, and bad input", () => {
    expect(() => moneySplit(10000, 12000, 0, 10)).toThrow(/more than the shown/);
    expect(() => moneySplit(10000, 100, 200, 10)).toThrow(/fee is more/);
    expect(() => moneySplit(0, 0, 0, 10)).toThrow(MoneyError);
    expect(() => moneySplit(10000, 10000, 0, 60)).toThrow(MoneyError);
    expect(() => moneySplit(100.5, 100, 0, 10)).toThrow(MoneyError);
  });

  it("2-decimal commission rounds like the database (12.5% of ₹99 = ₹12.375 → ₹12.38)", () => {
    expect(moneySplit(9900, 9900, 0, 12.5).commissionPaise).toBe(1238);
  });
});

describe("formatRupees", () => {
  it("shows whole rupees without paise and Indian grouping", () => {
    expect(formatRupees(8800)).toBe("₹88");
    expect(formatRupees(8764)).toBe("₹87.64");
    expect(formatRupees(6840)).toBe("₹68.40");
    expect(formatRupees(14999900)).toBe("₹1,49,999");
  });
});

describe("exampleRows", () => {
  it("draws the four Admin examples and marks a refused one", () => {
    const rows = exampleRows(100, 10, 15, 20);
    expect(rows.map((r) => r.split?.photographerPaise)).toEqual([8764, 6811, 7500, 5800]);
    const refused = exampleRows(100, 10, 15, 90);
    expect(refused[1].split).toBeNull();
  });
});
