/**
 * The site's security headers must let a buyer pay (Photo Marketplace, Wallet top-up).
 *
 * 28 Dec 2026, measured on the live site: checkout.js loaded and the order was made, but the payment box is a frame from
 * api.razorpay.com, which frame-src did not list, so the buyer saw "This content is blocked". And with
 * Cross-Origin-Opener-Policy "same-origin" the browser gives that frame no window for the bank's page (card, netbanking).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const HEADERS = readFileSync("public/_headers", "utf8");
const csp = HEADERS.split("\n").find((l) => l.includes("Content-Security-Policy:")) ?? "";
const hosts = (name: string) => (csp.split(";").find((d) => d.trim().startsWith(name + " ")) ?? "").trim().split(/\s+/).slice(1);

describe("a buyer can pay with Razorpay", () => {
  it("loads checkout.js and shows the payment box", () => {
    expect(hosts("script-src")).toContain("https://checkout.razorpay.com");
    expect(hosts("frame-src")).toContain("https://api.razorpay.com");
    expect(hosts("connect-src")).toEqual(expect.arrayContaining(["https://api.razorpay.com", "https://lumberjack.razorpay.com"]));
  });
  it("lets the payment box open the bank's window", () => {
    expect(HEADERS).toMatch(/^ {2}Cross-Origin-Opener-Policy: same-origin-allow-popups\s*$/m);
  });
  it("names Razorpay's own addresses, no wildcard", () => {
    expect(csp).not.toContain("*.razorpay.com");
  });
});
