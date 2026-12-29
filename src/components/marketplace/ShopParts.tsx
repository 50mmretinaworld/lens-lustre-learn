/**
 * Photo Marketplace — shared pieces of the shop pages. The look (src/styles/marketplace.css, scoped to `mp-theme`) and the
 * page styles (marketplace-page.css, scoped to `mps`) follow the settings an admin makes in Admin → Marketplace.
 *
 * Images are always the WATERMARKED preview (previewUrl refuses any other key). Right-click and drag are blocked as
 * a courtesy only; the real protection is that the original never reaches a browser.
 */
import "@/styles/marketplace.css";
import { useEffect, useState, type ReactNode } from "react";
import { ImageOff, Store } from "lucide-react";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { useShop } from "@/components/marketplace/ShopFrame";
import PageSEO from "@/components/PageSEO";
import { Skeleton } from "@/components/ui/skeleton";
import { shapeRatio } from "@/lib/marketplace/cardView";
import { cn } from "@/lib/utils";

/** The root class of every marketplace screen and pop-up (src/styles/marketplace.css). */
export const MP_THEME = "mp-theme";
/** A whole marketplace page: the look plus the page styles (marketplace-page.css). Not for pop-ups. */
export const MP_PAGE = "mp-theme mps min-h-screen pb-16";

/** The shop gallery: cards of one shape, each photo in the view its photographer set (Card Design). */
export const ShopGallery = PhotoWall;

const WIDE = "(min-width: 768px)";
const WIDER = "(min-width: 1280px)";
const columnsNow = () => {
  if (typeof window === "undefined" || !window.matchMedia) return 2;
  return window.matchMedia(WIDER).matches ? 4 : window.matchMedia(WIDE).matches ? 3 : 2;
};

/** 2 columns on phones, 3 on tablets, 4 on wide screens. */
export function useGalleryColumns(max = 4) {
  const [n, setN] = useState(columnsNow);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const qs = [WIDE, WIDER].map((q) => window.matchMedia(q));
    const on = () => setN(columnsNow());
    qs.forEach((q) => q.addEventListener?.("change", on));
    return () => qs.forEach((q) => q.removeEventListener?.("change", on));
  }, []);
  return Math.min(n, max);
}

/** Loading: soft blocks of the card shape (Admin → Card Design), in the gallery's own rows, instead of a spinner. */
export function GallerySkeleton({ count = 10 }: { count?: number }) {
  const cols = useGalleryColumns();
  const ratio = String(shapeRatio(useShop().page.card.shape));
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} className="w-full rounded-xl motion-reduce:animate-none" style={{ aspectRatio: ratio }} />)}
    </div>
  );
}

/** Whole-page loading for the photographer's shop. */
export function ShopLoading() {
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")} aria-busy="true">
      <span className="sr-only" role="status">Loading</span>
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pb-12 pt-5 md:px-6 md:pt-8">
        <div className="flex items-center gap-4">
          <Skeleton className="h-16 w-16 rounded-full motion-reduce:animate-none" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-48 rounded-full motion-reduce:animate-none" />
            <Skeleton className="h-4 w-32 rounded-full motion-reduce:animate-none" />
          </div>
        </div>
        <GallerySkeleton />
      </div>
    </main>
  );
}

export function ShopClosed() {
  const { page } = useShop();
  return (
    <main className={MP_PAGE}>
      <PageSEO title="Photo Marketplace" description="Licences for photos by 50mm Retina World photographers." noindex />
      <ShopEmpty icon={<Store />} title={page.words.closed} className="py-24" heading="h1" />
    </main>
  );
}

/** An empty place: icon, one heading, one line, and (when there is one) the next step. */
export function ShopEmpty({ title, children, icon, action, className, heading = "h2" }: {
  title: ReactNode; children?: ReactNode; icon?: ReactNode; action?: ReactNode; className?: string; heading?: "h1" | "h2";
}) {
  const H = heading;
  return (
    <div className={cn("mx-auto flex max-w-sm flex-col items-center px-4 py-14 text-center", className)}>
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary [&_svg]:h-7 [&_svg]:w-7" aria-hidden>
        {icon ?? <ImageOff />}
      </span>
      <H className="mt-5 text-lg font-bold">{title}</H>
      {children && <p className="mt-1.5 text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/** Small coloured state label (photo in review / on sale / turned down, purchase refunded …). */
export function StateDot({ tone, children, className }: { tone: "ok" | "wait" | "bad" | "plain"; children: ReactNode; className?: string }) {
  const dot = { ok: "bg-[hsl(var(--mp-ok))]", wait: "bg-[hsl(var(--mp-wait))]", bad: "bg-destructive", plain: "bg-muted-foreground" }[tone];
  const text = { ok: "text-[hsl(var(--mp-ok))]", wait: "text-[hsl(var(--mp-wait))]", bad: "text-destructive", plain: "text-muted-foreground" }[tone];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-background/90 px-2.5 py-1 text-xs font-semibold", text, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", dot)} aria-hidden />
      {children}
    </span>
  );
}
