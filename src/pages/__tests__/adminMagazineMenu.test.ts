/**
 * Owner 28 Dec 2026: Magazine is its own main menu in Admin (not under Editorial), and Winners sits in the
 * site footer, not in the top menu.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canAccessTab } from "@/lib/adminRoleAccess";
import { SYSTEM_PAGES } from "@/hooks/core/useNavigationMenu";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const panel = read("src/pages/AdminPanel.tsx");

describe("Admin side menu · Magazine", () => {
  it("is a main menu with Issues, Trash and Who can see it", () => {
    const group = /\{ label: "Magazine", items: \[([\s\S]*?)\] as const \}/.exec(panel)?.[1] ?? "";
    expect([...group.matchAll(/\["([^"]+)", "([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual([
      ["magazine", "Issues"], ["magazine_trash", "Trash"], ["magazine_access", "Who can see it"],
    ]);
    const editorial = /\{ label: "Editorial", items: \[([\s\S]*?)\] as const \}/.exec(panel)?.[1] ?? "";
    expect(editorial).not.toContain("magazine");
  });
  it("every entry has an address and a screen", () => {
    const routes = /const VALID_ROUTES = new Set\(\[([\s\S]*?)\]\)/.exec(panel)?.[1] ?? "";
    for (const r of ["magazine", "magazine_trash", "magazine_access"]) {
      expect(routes).toContain(`"${r}"`);
      expect(panel).toContain(`currentRoute === "${r}" &&`);
    }
  });
  it("is for full admins only", () => {
    for (const r of ["magazine", "magazine_trash", "magazine_access"] as const) {
      expect(canAccessTab(["super_admin"], r)).toBe(true);
      expect(canAccessTab(["content_editor"], r)).toBe(false);
    }
  });
});

describe("Winners is in the footer", () => {
  it("has a footer link and is not in the top menu", () => {
    expect(read("src/components/SiteFooter.tsx")).toContain('to="/winners"');
    expect(SYSTEM_PAGES.find((p) => p.path === "/winners")?.show_in_nav).toBe(false);
    expect(read("src/components/Navbar.tsx")).not.toContain('to: "/winners"');
  });
});
