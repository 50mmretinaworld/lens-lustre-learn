/**
 * Admin → Marketplace: its own main menu with 18 pages (design approved by the Owner, 28 and 29 Dec 2026). Admin only (no sub-role
 * lists these pages). Pages that change the shop page work on one draft with a live preview beside them; visitors see the
 * changes after Publish. Every action is checked again by the database.
 */
import "@/styles/marketplace-admin.css";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Loader2, Undo2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { CardDesignPage } from "@/components/admin/marketplace/CardDesignPage";
import { CategoriesPage, GooglePage, LicencesPage, PAGE_TABS, SearchPage, ShopPagePage, WhoPage, WordsPage, type PageTab } from "@/components/admin/marketplace/DraftPages";
import { DraftProvider, useDraft } from "@/components/admin/marketplace/draft";
import { Btn } from "@/components/admin/marketplace/fields";
import { LivePreview } from "@/components/admin/marketplace/LivePreview";
import { MoneyPage } from "@/components/admin/marketplace/MoneyPage";
import { PhotosPage } from "@/components/admin/marketplace/PhotosPage";
import { SellersPage } from "@/components/admin/marketplace/SellersPage";
import { HomePage } from "@/components/admin/marketplace/DashboardPage";
import { CollectionsPage, HistoryPage, OrdersPage } from "@/components/admin/marketplace/ShopDeskPages";
import { CartMailsPage } from "@/components/admin/marketplace/CartMailsPage";
import CouponsTab from "@/components/admin/marketplace/CouponsTab";
import TheftTab from "@/components/admin/marketplace/TheftTab";
import { isMarketplaceTab, MARKETPLACE_MENU, OLD_TABS, type MarketplaceTab } from "@/lib/marketplace/adminMenu";
import { cn } from "@/lib/utils";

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
  const [busy, setBusy] = useState(false);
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
  const publish = async () => { setBusy(true); try { await d.publish(); } finally { setBusy(false); } };

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 px-4 md:px-0">
      <div className="mpa mpa-top">
        <h1>{title}</h1>
        <select className="pagesel" aria-label="Marketplace menu" value={section} onChange={(e) => navigate(`/admin/${e.target.value}`)}>{MARKETPLACE_MENU.map((m) => <option key={m.tab} value={m.tab}>{m.label}</option>)}</select>
        {(DRAFT.includes(section) || d.changes > 0) && (
          <div className="pub">
            <span aria-live="polite">{d.saving ? "Keeping your draft…" : d.changes ? `${d.changes} ${d.changes === 1 ? "change" : "changes"} not published` : "Everything is published"}</span>
            <Btn disabled={!d.canUndo || busy} onClick={d.undo}><Undo2 size={18} aria-hidden />Undo</Btn>
            <Btn tone="go" disabled={!d.changes || busy} onClick={() => void publish()}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Publish</Btn>
          </div>
        )}
      </div>
      {d.error && (
        <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{d.error}<button type="button" className="underline" onClick={() => void d.reload()}>Open the newest page</button></AlertDescription></Alert>
      )}
      <div className={cn("mpa-cols", !see && "one1")}>
        <div className="mpa ed">{pages[section]()}</div>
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
