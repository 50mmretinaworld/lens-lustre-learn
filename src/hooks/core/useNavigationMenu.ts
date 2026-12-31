import { useState, useCallback } from "react";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { isShopPath } from "@/lib/native/iosReview";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { queryKeys } from "@/lib/queryKeys";
import { getSiteSetting, invalidateSiteSetting } from "@/lib/siteSettingsCache";
import { safeRandomUUID } from "@/lib/safeUuid";

export interface MenuItem {
  id: string;
  label: string;
  path: string;
  icon: string;
  description: string;
  type: "system" | "managed" | "external";
  parent_id: string | null;
  sort_order: number;
  visibility: "all" | "guest" | "authenticated" | "admin";
  meta_title: string;
  meta_description: string;
  og_image: string;
  noindex: boolean;
  show_in_nav: boolean;
  open_new_tab: boolean;
}

export interface MenuTree extends MenuItem {
  children: MenuTree[];
}

/** Default system pages */
export const SYSTEM_PAGES: Omit<MenuItem, "id" | "sort_order">[] = [
  { label: "Home", path: "/", icon: "Home", description: "Landing page", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Competitions", path: "/competitions", icon: "Trophy", description: "Photography competitions", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false },
  { label: "Journal", path: "/journal", icon: "Newspaper", description: "Photography journal & articles", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false },
  { label: "Courses", path: "/courses", icon: "BookOpen", description: "Learn photography skills", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false },
  // Shown only while the `magazine` switch lets this visitor in (Navbar checks useMagazineMenuAllowed).
  { label: "Magazine", path: "/magazine", icon: "Bookmark", description: "Monthly magazine issues", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false },
  { label: "Winners", path: "/winners", icon: "Award", description: "Competition winners showcase", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Premium Members", path: "/premium-members", icon: "Star", description: "Honoured members", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false },
  // Owner 28 Dec 2026: after Premium Members, for everyone (visitors too).
  // Not in the iPhone app (App Store 3.1.1), neither from here nor from the saved menu (forThisApp below).
  ...(isNativeIOSApp() ? [] : [{ label: "Marketplace", path: "/marketplace", icon: "Store", description: "Licences for photos", type: "system" as const, parent_id: null, visibility: "all" as const, meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: true, open_new_tab: false }]),
  { label: "Certificates", path: "/certificates", icon: "FileCheck", description: "Verify & view certificates", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Discover", path: "/discover", icon: "Compass", description: "Discover photographers & portfolios", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Feed", path: "/feed", icon: "Rss", description: "Community news feed", type: "system", parent_id: null, visibility: "authenticated", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Friends", path: "/friends", icon: "Users", description: "Friends & network", type: "system", parent_id: null, visibility: "authenticated", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Referrals", path: "/referrals", icon: "UserPlus", description: "Referral program", type: "system", parent_id: null, visibility: "authenticated", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Help & Support", path: "/help-support", icon: "HelpCircle", description: "Get help & support", type: "system", parent_id: null, visibility: "all", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Login", path: "/login", icon: "LogIn", description: "Sign in to your account", type: "system", parent_id: null, visibility: "guest", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
  { label: "Sign Up", path: "/signup", icon: "UserPlus", description: "Create an account", type: "system", parent_id: null, visibility: "guest", meta_title: "", meta_description: "", og_image: "", noindex: false, show_in_nav: false, open_new_tab: false },
];

/** Build tree structure from flat list */
export function buildMenuTree(items: MenuItem[]): MenuTree[] {
  const map = new Map<string, MenuTree>();
  const roots: MenuTree[] = [];

  items.forEach((item) => {
    map.set(item.id, { ...item, children: [] });
  });

  items.forEach((item) => {
    const node = map.get(item.id)!;
    if (item.parent_id && map.has(item.parent_id)) {
      map.get(item.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  const sortFn = (a: MenuTree, b: MenuTree) => a.sort_order - b.sort_order;
  roots.sort(sortFn);
  roots.forEach((r) => r.children.sort(sortFn));

  return roots;
}

/**
 * A system page added to the code AFTER the admin saved the menu (Premium
 * Members, 26 Nov 2026) is appended to the saved menu, so it shows without an
 * admin re-saving. System pages cannot be deleted in the menu builder, so a
 * missing one was never there — never one the admin removed. The admin can
 * still hide or move it; once saved it is in the stored menu like the rest.
 */
export function withNewSystemPages(saved: MenuItem[]): MenuItem[] {
  if (!Array.isArray(saved) || saved.length === 0) return saved;
  const have = new Set(saved.map((i) => i.path));
  const top = saved.reduce((m, i) => Math.max(m, i.sort_order ?? 0), 0);
  const added = SYSTEM_PAGES.filter((sp) => !have.has(sp.path)).map((sp, k) => ({
    ...sp,
    id: `system:${sp.path}`,
    sort_order: top + 1 + k,
  }));
  return added.length ? [...saved, ...added] : saved;
}

/** The menu as THIS app may show it: the iPhone app has no shop, whatever the admin's saved menu holds. */
export function forThisApp(items: MenuItem[]): MenuItem[] {
  const menu = withNewSystemPages(items);
  return isNativeIOSApp() && Array.isArray(menu) ? menu.filter((i) => !isShopPath(i.path)) : menu;
}

async function fetchMenuItems(): Promise<MenuItem[]> {
  // N3 · the ONE settings reader (edge copy first, batched): no separate round trip to the database.
  const value = await getSiteSetting("navigation_menu");
  if (value && Array.isArray(value)) {
    return value as unknown as MenuItem[];
  }

  // Initialize with system pages
  return SYSTEM_PAGES.map((sp, i) => ({
    ...sp,
    id: safeRandomUUID(),
    sort_order: i,
  }));
}

export function useNavigationMenu() {
  const queryClient = useQueryClient();

  const { data: menuItems = [], isLoading: loading } = useQuery({
    queryKey: queryKeys.navigationMenu(),
    queryFn: async () => {
      // U-04: dashboard-init seeds navigation_menu. Wait before firing a
      // dedicated `site_settings?key=navigation_menu` request.
      const { awaitDashboardBootstrap } = await import("@/lib/dashboardInitGate");
      await awaitDashboardBootstrap();
      const seeded = queryClient.getQueryData<MenuItem[]>(queryKeys.navigationMenu());
      if (seeded && seeded.length > 0) return seeded;
      return fetchMenuItems();
    },
    // however the menu arrived (this read, dashboard-init's seed, the admin live sync)
    select: forThisApp,
    staleTime: 5 * 60_000,
  });

  const saveMenu = useCallback(async (items: MenuItem[], userId?: string) => {
    const { error } = await supabase.from("site_settings").upsert({
      key: "navigation_menu",
      value: items as any,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    });
    if (!error) {
      invalidateSiteSetting("navigation_menu");   // the shared reader must not serve the old menu
      queryClient.setQueryData(queryKeys.navigationMenu(), items);
    }
    return error;
  }, [queryClient]);

  const refetch = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: queryKeys.navigationMenu() });
  }, [queryClient]);

  const menuTree = buildMenuTree(menuItems);

  return { menuItems, menuTree, loading, saveMenu, refetch };
}
