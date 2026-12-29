/**
 * Admin → Marketplace: the 18 pages of its main menu (Owner, 28 Dec 2026; "Card Design" right after "Shop page" and
 * "Cart emails", 29 Dec 2026). `tab` is the address: /admin/<tab>.
 */
export const MARKETPLACE_MENU = [
  { tab: "marketplace", label: "Dashboard" },
  { tab: "mp_page", label: "Shop page" },
  { tab: "mp_card", label: "Card Design" },
  { tab: "mp_search", label: "Search" },
  { tab: "mp_cats", label: "Categories" },
  { tab: "mp_photos", label: "Photos" },
  { tab: "mp_colls", label: "Collections" },
  { tab: "mp_people", label: "Photographers" },
  { tab: "mp_orders", label: "Orders" },
  { tab: "mp_coupons", label: "Coupons" },
  { tab: "mp_mails", label: "Cart emails" },
  { tab: "mp_money", label: "Prices and money" },
  { tab: "mp_licence", label: "Licences" },
  { tab: "mp_words", label: "Words and pages" },
  { tab: "mp_copies", label: "Copies and reports" },
  { tab: "mp_seo", label: "Google and AI" },
  { tab: "mp_who", label: "Who can see it" },
  { tab: "mp_history", label: "History" },
] as const;
export type MarketplaceTab = (typeof MARKETPLACE_MENU)[number]["tab"];
export const isMarketplaceTab = (t: string): t is MarketplaceTab => MARKETPLACE_MENU.some((m) => m.tab === t);

/** Addresses from before 28 Dec 2026: /admin/marketplace?tab=… */
export const OLD_TABS: Record<string, MarketplaceTab> = {
  sellers: "mp_people", photos: "mp_photos", orders: "mp_orders", coupons: "mp_coupons", collections: "mp_colls", theft: "mp_copies", settings: "mp_money", activity: "mp_history",
};
