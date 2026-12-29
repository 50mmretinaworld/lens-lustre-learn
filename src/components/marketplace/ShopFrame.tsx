/**
 * Photo Marketplace — the frame around every /marketplace page (SQL 20261228_8160). It reads the page an admin edits once,
 * writes its look (Light/Dark, button colour, corners, heading letters) on <html> so pop-ups take it too, shows the
 * notice bar, and hands the settings to the pages.
 */
import "@/styles/marketplace.css";
import "@/styles/marketplace-page.css";
import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import PageOutlet from "@/components/PageOutlet";
import { useAuth } from "@/hooks/core/useAuth";
import { FIGURE_WORDS, lookVars, noticeShows, safePath, STANDARD, useShopPage, type ShopPage, type ShopPageState } from "@/lib/marketplace/page";

export type ShopState = ShopPageState & { ready: boolean };

/** Without a frame (a test, one part shown alone) the standard page is used; the database still decides everything. */
const ALONE: ShopState = { open: true, ready: true, page: STANDARD, may: { buy: true, sell: true, hearts: true, picture: true }, figureWords: FIGURE_WORDS };
const Shop = createContext<ShopState>(ALONE);
export const useShop = () => useContext(Shop);
export const ShopProvider = ({ value, children }: { value: ShopState; children: ReactNode }) => <Shop.Provider value={value}>{children}</Shop.Provider>;

export function NoticeBar({ n }: { n: ShopPage["notice"] }) {
  if (!noticeShows(n)) return null;
  const to = safePath(n.to_page);
  return (
    <div className="note" data-edit="notice" role="note">
      <span>{n.text}</span>
      {n.link && to && <Link to={to}>{n.link}</Link>}
    </div>
  );
}

export default function MarketplaceFrame() {
  const { user } = useAuth();
  const shop = useShopPage(user?.id);
  const { look, notice } = shop.page;
  const { pathname } = useLocation();
  const how = useNavigationType();

  // a page that is opened starts at its top; Back keeps the old place (the browser does that)
  useLayoutEffect(() => { if (how === "PUSH") window.scrollTo(0, 0); }, [pathname, how]);

  useLayoutEffect(() => {
    if (!shop.ready) return;
    const root = document.documentElement;
    const vars = lookVars(look);
    root.dataset.mps = look.theme;
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    return () => {
      delete root.dataset.mps;
      for (const k of Object.keys(vars)) root.style.removeProperty(k);
    };
  }, [shop.ready, look]);

  return (
    <ShopProvider value={shop}>
      {shop.ready && shop.open && <div className="mp-theme mps"><NoticeBar n={notice} /></div>}
      <PageOutlet />
    </ShopProvider>
  );
}
