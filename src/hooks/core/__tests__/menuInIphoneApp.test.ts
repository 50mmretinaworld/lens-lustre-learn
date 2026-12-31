/** iOS 2.0 · the admin's saved menu names the Marketplace; the iPhone app has no shop, so the link is taken out there and only there. */
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ios: false }));
vi.mock("@/lib/native/authDeepLink", async (orig) => ({ ...(await orig<object>()), isNativeIOSApp: () => h.ios }));
const { forThisApp, SYSTEM_PAGES } = await import("../useNavigationMenu");

const saved = SYSTEM_PAGES.map((p, i) => ({ ...p, id: String(i), sort_order: i }));
const paths = () => forThisApp(saved).map((i) => i.path);

describe("the menu in each app", () => {
  it("website and Android: with the Marketplace", () => { h.ios = false; expect(paths()).toContain("/marketplace"); });
  it("iPhone: without it, everything else stays", () => {
    h.ios = true;
    expect(paths()).not.toContain("/marketplace");
    expect(paths()).toHaveLength(saved.length - 1);
  });
});
