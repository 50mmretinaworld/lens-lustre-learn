/** Owner 28 Dec 2026: Marketplace is its own main menu in Admin with 18 pages (Card Design and Cart emails came 29 Dec); old addresses keep working. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canAccessTab } from "@/lib/adminRoleAccess";
import { isMarketplaceTab, MARKETPLACE_MENU, OLD_TABS } from "@/lib/marketplace/adminMenu";

const panel = readFileSync(resolve(process.cwd(), "src/pages/AdminPanel.tsx"), "utf8");

describe("Admin side menu · Marketplace", () => {
  it("is a main menu with the 18 approved pages, in order", () => {
    const group = /\{ label: "Marketplace", items: \[([\s\S]*?)\] as const \}/.exec(panel)?.[1] ?? "";
    expect([...group.matchAll(/\["([^"]+)", "([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual(MARKETPLACE_MENU.map((m) => [m.tab, m.label]));
    expect(MARKETPLACE_MENU).toHaveLength(18);
    // Card Design (Owner approved 29 Dec 2026) sits right after Shop page
    expect(MARKETPLACE_MENU.findIndex((m) => m.label === "Card Design")).toBe(MARKETPLACE_MENU.findIndex((m) => m.label === "Shop page") + 1);
    expect(panel).not.toContain('"eCommerce"');
  });
  it("every entry has an address, and one line draws them all so a draft is not lost between pages", () => {
    const routes = /const VALID_ROUTES = new Set\(\[([\s\S]*?)\]\)/.exec(panel)?.[1] ?? "";
    for (const m of MARKETPLACE_MENU) expect(routes).toContain(`"${m.tab}"`);
    expect(panel.match(/<MarketplaceModule/g)).toHaveLength(1);
    expect(panel).toContain("isMarketplaceTab(currentRoute) &&");
  });
  it("is for full admins only", () => {
    for (const m of MARKETPLACE_MENU) {
      expect(canAccessTab(["super_admin"], m.tab)).toBe(true);
      expect(canAccessTab(["content_editor"], m.tab)).toBe(false);
    }
  });
  it("old ?tab= addresses lead to a page that exists", () => {
    for (const t of Object.values(OLD_TABS)) expect(isMarketplaceTab(t)).toBe(true);
  });
});
