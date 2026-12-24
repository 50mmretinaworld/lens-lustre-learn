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
import { formatRupees } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath, type ShopPhoto } from "@/lib/marketplace/shop";

export function ShopPhotoCard({ p, showSeller = true }: { p: ShopPhoto; showSeller?: boolean }) {
  const src = previewUrl(p.preview_key);
  return (
    <Panel className="group overflow-hidden" as="section">
      <Link to={photoShopPath(p.id)} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${p.title}, from ${formatRupees(p.price_std * 100)}`}>
        <div className="flex aspect-[4/3] select-none items-center justify-center overflow-hidden bg-muted" {...noSave}>
          {src
            ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
            : <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden />}
        </div>
      </Link>
      <div className="space-y-1 p-3">
        <Link to={photoShopPath(p.id)} className="line-clamp-1 font-medium hover:underline" title={p.title}>{p.title}</Link>
        <div className="flex items-baseline justify-between gap-2 text-sm">
          {showSeller
            ? <span className="min-w-0 truncate text-muted-foreground">by <MemberName userId={p.seller_id} name={p.seller_name ?? "Photographer"} /></span>
            : <span />}
          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">from {formatRupees(p.price_std * 100)}</span>
        </div>
      </div>
    </Panel>
  );
}

export function ShopGrid({ rows, showSeller = true }: { rows: ShopPhoto[]; showSeller?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-shop-grid="">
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
