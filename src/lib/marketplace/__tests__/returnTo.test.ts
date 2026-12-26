import { beforeEach, describe, expect, it } from "vitest";
import { rememberReturnPath, takeReturnPath } from "../returnTo";

const PHOTO = "/marketplace/photo/0b5c3f0e-1111-4111-8111-111111111111";

describe("the page to come back to after sign-in", () => {
  beforeEach(() => sessionStorage.clear());
  it("gives the page back once", () => {
    rememberReturnPath(PHOTO);
    expect(takeReturnPath()).toBe(PHOTO);
    expect(takeReturnPath()).toBeNull();
  });
  it("keeps the shop's filters", () => {
    rememberReturnPath("/marketplace?shape=landscape&colour=blue");
    expect(takeReturnPath()).toBe("/marketplace?shape=landscape&colour=blue");
  });
  it("forgets it after 15 minutes, and does not trust a time in the future", () => {
    rememberReturnPath(PHOTO, 1_000);
    expect(takeReturnPath(1_000 + 15 * 60_000 + 1)).toBeNull();
    rememberReturnPath(PHOTO, 5_000);
    expect(takeReturnPath(4_000)).toBeNull();
  });
  it.each(["https://evil.example/marketplace", "//evil.example/marketplace", "/\\evil.example", "/feed", "/admin", "/marketplaces", "/marketplace/../admin", "/marketplace//evil.example", "javascript:alert(1)", ""])(
    "refuses %s, also when it was written by hand", (bad) => {
      rememberReturnPath(bad);
      expect(sessionStorage.length).toBe(0);
      sessionStorage.setItem("mp_return_to", JSON.stringify({ path: bad, at: Date.now() }));
      expect(takeReturnPath()).toBeNull();
    });
  it("survives broken storage content", () => {
    sessionStorage.setItem("mp_return_to", "{");
    expect(takeReturnPath()).toBeNull();
  });
});
