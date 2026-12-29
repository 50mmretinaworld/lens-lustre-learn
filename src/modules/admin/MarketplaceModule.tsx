/**
 * Admin → Marketplace: its own main menu with 18 pages (design approved by the Owner, 28 and 29 Dec 2026). Admin only (no sub-role
 * lists these pages). Pages that change the shop page work on one draft with a live preview beside them; visitors see the
 * changes after Publish. Every action is checked again by the database.
 */
import "@/styles/marketplace-admin.css";
import { lazy, Suspense, useCallback, useEffect, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CardDesignPage } from "@/components/admin/marketplace/CardDesignPage";
import { GooglePage, LicencesPage, PAGE_TABS, SearchPage, ShopPagePage, WhoPage, WordsPage, type PageTab } from "@/components/admin/marketplace/DraftPages";
import { DraftProvider, useDraft } from "@/components/admin/marketplace/draft";
import { LivePreview } from "@/components/admin/marketplace/LivePreview";
import { PublishBar } from "@/components/admin/marketplace/PublishBar";
import { isMarketplaceTab, MARKETPLACE_MENU, OLD_TABS, type MarketplaceTab } from "@/lib/marketplace/adminMenu";
import { cn } from "@/lib/utils";

// each list page is its own file, loaded when it is opened (one file for all was over the size limit, 29 Dec 2026)
const HomePage = lazy(() => import("@/components/admin/marketplace/DashboardPage").then((m) => ({ default: m.HomePage })));
const PhotosPage = lazy(() => import("@/components/admin/marketplace/PhotosPage").then((m) => ({ default: m.PhotosPage })));
const CategoriesPage = lazy(() => import("@/components/admin/marketplace/CategoriesPage").then((m) => ({ default: m.CategoriesPage })));
const CollectionsPage = lazy(() => import("@/components/admin/marketplace/ShopDeskPages").then((m) => ({ default: m.CollectionsPage })));
const SellersPage = lazy(() => import("@/components/admin/marketplace/SellersPage").then((m) => ({ default: m.SellersPage })));
const OrdersPage = lazy(() => import("@/components/admin/marketplace/OrdersTab").then((m) => ({ default: m.OrdersPage })));
const CouponsTab = lazy(() => import("@/components/admin/marketplace/CouponsTab"));
const CartMailsPage = lazy(() => import("@/components/admin/marketplace/CartMailsPage").then((m) => ({ default: m.CartMailsPage })));
const MoneyPage = lazy(() => import("@/components/admin/marketplace/MoneyPage").then((m) => ({ default: m.MoneyPage })));
const TheftTab = lazy(() => import("@/components/admin/marketplace/TheftTab"));
const HistoryPage = lazy(() => import("@/components/admin/marketplace/ShopDeskPages").then((m) => ({ default: m.HistoryPage })));

/** The part of the shop shown beside each page. */
const SEE: Partial<Record<MarketplaceTab, string>> = { mp_card: ".s-fresh", mp_search: ".hero", mp_cats: ".s-cats", mp_colls: ".s-colls", mp_licence: ".s-licence", mp_words: ".s-faq" };
const SEE_TAB: Record<PageTab, string> = { top: ".hero", look: ".hero", sections: ".s-cats", cards: ".s-fresh", sell: ".s-sell", notice: ".note" };
/** Pages that write into the draft, so Undo and Publish show there. */
const DRAFT: MarketplaceTab[] = ["mp_page", "mp_card", "mp_search", "mp_cats", "mp_licence", "mp_words", "mp_seo", "mp_who", "mp_history"];

function Desk({ section }: { section: MarketplaceTab }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const d = useDraft();
  // the open part of Shop page lives in the address (?part=notice), so it stays when the page is opened from elsewhere
  const part = params.get("part");
  const tab: PageTab = PAGE_TABS.some(([k]) => k === part) ? (part as PageTab) : "top";
  const setTab = useCallback((t: PageTab) => navigate(t === "top" ? "/admin/mp_page" : `/admin/mp_page?part=${t}`, { replace: true }), [navigate]);
  const go = useCallback((page: string, to?: string) => navigate(page === "page" && to && to !== "top" ? `/admin/mp_page?part=${to}` : `/admin/mp_${page}`), [navigate]);

  // /admin/marketplace?tab=photos (admin front page, bell) opens that page
  const old = section === "marketplace" ? params.get("tab") : null;
  useEffect(() => { if (old && OLD_TABS[old]) navigate(`/admin/${OLD_TABS[old]}`, { replace: true }); }, [old, navigate]);

  const pages: Record<MarketplaceTab, () => ReactNode> = {
    marketplace: () => <HomePage go={go} />, mp_page: () => <ShopPagePage tab={tab} onTab={setTab} />, mp_card: () => <CardDesignPage />, mp_search: () => <SearchPage />, mp_cats: () => <CategoriesPage />,
    mp_photos: () => <PhotosPage />, mp_colls: () => <CollectionsPage />, mp_people: () => <SellersPage />, mp_orders: () => <OrdersPage />, mp_coupons: () => <CouponsTab />, mp_mails: () => <CartMailsPage />,
    mp_money: () => <MoneyPage />, mp_licence: () => <LicencesPage />, mp_words: () => <WordsPage />, mp_copies: () => <TheftTab />, mp_seo: () => <GooglePage />,
    mp_who: () => <WhoPage />, mp_history: () => <HistoryPage />,
  };
  const see = section === "mp_page" ? SEE_TAB[tab] : SEE[section];
  const open = (what: string) => {
    if (what === "topics") go("search");
    else go("page", what === "hero" ? "top" : what);
  };
  const title = MARKETPLACE_MENU.find((m) => m.tab === section)?.label;
  const bar = DRAFT.includes(section) || d.changes > 0 || d.planAt !== null;

  return (
    <div className={cn("mx-auto max-w-[1500px] space-y-5 px-4 md:px-0", bar && "mpa-has-bar")}>
      <div className="mpa mpa-top">
        <h1>{title}</h1>
        <select className="pagesel" aria-label="Marketplace menu" value={section} onChange={(e) => navigate(`/admin/${e.target.value}`)}>{MARKETPLACE_MENU.map((m) => <option key={m.tab} value={m.tab}>{m.label}</option>)}</select>
      </div>
      {bar && <PublishBar />}
      {d.error && (
        <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{d.error}<button type="button" className="underline" onClick={() => void d.reload()}>Open the newest page</button></AlertDescription></Alert>
      )}
      <div className={cn("mpa-cols", !see && "one1")}>
        <div className="mpa ed"><Suspense fallback={<Loader2 className="mx-auto my-20 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}>{pages[section]()}</Suspense></div>
        {see && <LivePreview look={see} onOpen={open} />}
      </div>
    </div>
  );
}

export default function MarketplaceModule({ section = "marketplace" }: { section?: string }) {
  const page: MarketplaceTab = isMarketplaceTab(section) ? section : "marketplace";
  return (
    <DraftProvider loading={(error) => (error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : <Loader2 className="mx-auto my-20 h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />)}>
      <Desk section={page} />
    </DraftProvider>
  );
}
