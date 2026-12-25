/**
 * Photo Marketplace step 3 — shared pieces of the shop pages: the photo card, the grid, "not open yet", loading.
 * Images are always the WATERMARKED preview (previewUrl refuses any other key). Right-click and drag are blocked as
 * a courtesy only; the real protection is that the original never reaches a browser.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Loader2, Store } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import { Panel } from "@/components/ui/page-kit";
import PageSEO from "@/components/PageSEO";
import { fromPrices } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath, type ShopPhoto } from "@/lib/marketplace/shop";

export function ShopPhotoCard({ p, showSeller = true }: { p: ShopPhoto; showSeller?: boolean }) {
  const src = previewUrl(p.preview_key);
  return (
    <Panel className="group overflow-hidden" as="section">
      <Link to={photoShopPath(p.id)} className="relative block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${p.title}, from ${fromPrices(p)}`}>
        {/* shop card (Owner 25 Dec, "pro eCommerce"): square on phones (2 per row), 4:3 from tablet up; price on the photo */}
        <div className="flex aspect-square select-none items-center justify-center overflow-hidden bg-muted sm:aspect-[4/3]" {...noSave}>
          {src
            ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
            : <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden />}
        </div>
        <span className="absolute bottom-2 left-2 rounded-md bg-background/90 px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground shadow-sm backdrop-blur-sm sm:text-sm" aria-hidden>
          {fromPrices(p)}
        </span>
      </Link>
      <div className="space-y-0.5 p-2.5 sm:space-y-1 sm:p-3">
        <Link to={photoShopPath(p.id)} className="line-clamp-1 text-sm font-medium hover:underline sm:text-base" title={p.title}>{p.title}</Link>
        <div className="flex items-baseline justify-between gap-2 text-xs sm:text-sm">
          {showSeller
            ? <span className="min-w-0 truncate text-muted-foreground">by <MemberName userId={p.seller_id} name={p.seller_name} /></span>
            : <span />}
          <span className="hidden shrink-0 whitespace-nowrap font-semibold tabular-nums sm:inline">from {fromPrices(p)}</span>
        </div>
      </div>
    </Panel>
  );
}

export function ShopGrid({ rows, showSeller = true }: { rows: ShopPhoto[]; showSeller?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4" data-shop-grid="">
      {rows.map((p) => <ShopPhotoCard key={p.id} p={p} showSeller={showSeller} />)}
    </div>
  );
}

export function ShopLoading() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background" aria-busy="true">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
    </main>
  );
}

export function ShopClosed() {
  return (
    <main className="min-h-screen bg-background">
      <PageSEO title="Photo Marketplace" description="Licences for photos by 50mm Retina World photographers." noindex />
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
        <Store className="h-10 w-10 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">The Photo Marketplace is not open yet</h1>
        <p className="text-sm text-muted-foreground">Photographers are getting their photos ready. Please come back soon.</p>
      </div>
    </main>
  );
}

export function ShopEmpty({ children }: { children: ReactNode }) {
  return (
    <Panel className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <ImageOff className="h-8 w-8 text-muted-foreground" aria-hidden />
      <p className="text-sm text-muted-foreground">{children}</p>
    </Panel>
  );
}
