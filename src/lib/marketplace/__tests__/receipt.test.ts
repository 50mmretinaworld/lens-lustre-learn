import { describe, expect, it } from "vitest";
import { SITE_DISPLAY_HOST } from "@/lib/env";
import { licenceAddress, licenceLines, receiptRows, type OrderPaper } from "@/lib/marketplace/receipt";

const o: OrderPaper = {
  id: "8c1f27aa-0000-4000-8000-000000000001", title: "Childhood", photo_id: "27df5dbc-1111-4111-8111-111111111111", preview_key: null, licence: "extended",
  licence_no: "50MM-2026-000123", licence_words: { name: "Extended", line: "For products you sell.", yes: ["Everything in Standard"] }, currency: "inr", shown_minor: 12400,
  paid_minor: 9900, discount_pct: 20, coupon_code: "XMAS20", paid_at: "2026-12-28T12:35:00Z", status: "paid", refunded_at: null, gateway: "razorpay",
  gateway_payment_id: "pay_Q27hd8xYz12345", buyer_name: "Mira Paul", buyer_email: "mira@example.com", seller_name: "Neil Basu", tax_line: null,
};
const row = (x: OrderPaper, k: string) => receiptRows(x).find(([a]) => a === k)?.[1];

describe("receipt and licence paper", () => {
  it("the receipt holds seller, buyer, amount and order number, and makes no tax up", () => {
    expect(row(o, "Order number")).toBe("8c1f-27aa");
    expect(row(o, "Sold by")).toBe("Neil Basu, through 50mm Retina World");
    expect(row(o, "Bought by")).toBe("Mira Paul, mira@example.com");
    expect(row(o, "Coupon")).toBe("XMAS20 20% off");
    expect(row(o, "Paid")).toBe("₹99");
    expect(row(o, "Payment")).toBe("Razorpay pay_Q27hd8xYz12345");
    expect(row(o, "Tax")).toBeUndefined();
    expect(row({ ...o, tax_line: "Price includes GST." }, "Tax")).toBe("Price includes GST.");
  });
  it("a refunded order says so on both papers", () => {
    const back = { ...o, status: "refunded" as const, refunded_at: "2026-12-29T06:00:00Z" };
    expect(row(back, "Money given back")).toBe("29 Dec 2026");
    expect(licenceLines(back).date).toContain("not valid any more");
  });
  it("the licence reads as drawn, and its address holds the photo number", () => {
    const l = licenceLines(o);
    expect(l.title).toBe("Extended licence");
    expect(l.facts).toBe("No. 50MM-2026-000123. Buyer: Mira Paul. Photo by Neil Basu, #27df5dbc.");
    expect(l.check).toBe(`Check it at ${SITE_DISPLAY_HOST}/licence/50MM-2026-000123-27df5dbc`);
    expect(licenceAddress({ ...o, photo_id: null })).toBe(`${SITE_DISPLAY_HOST}/licence/50MM-2026-000123-8c1f27aa`);
  });
});
