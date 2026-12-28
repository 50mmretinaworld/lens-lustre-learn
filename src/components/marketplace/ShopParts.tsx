/**
 * Photo Marketplace — shared pieces of the shop pages (design v2, Owner 25 Dec 2026: "fully advanced theme model,
 * more style"). The photographs are the design: a masonry gallery where every photo keeps its own shape, no card
 * boxes, a small glass price pill on the photo, title + photographer under it on phones and on hover from tablets up.
 * The marketplace's own look lives in src/styles/marketplace.css (scoped to `mp-theme`).
 *
 * Images are always the WATERMARKED preview (previewUrl refuses any other key). Right-click and drag are blocked as
 * a courtesy only; the real protection is that the original never reaches a browser.
 */
import "@/styles/marketplace.css";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Store } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import { LoveButton } from "@/components/marketplace/LoveButton";
import PageSEO from "@/components/PageSEO";
import { Skeleton } from "@/components/ui/skeleton";
import { fromPrices } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath, shortCount, type ShopPhoto } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

/** The root class of every marketplace screen and pop-up (src/styles/marketplace.css). */
export const MP_THEME = "mp-theme";

/** Width ÷ height of the watermarked preview, kept between tall 1:2 and wide 2.2:1 so one odd file cannot break a column. */
function ratioOf(p: Pick<ShopPhoto, "preview_w" | "preview_h">): number {
  const r = p.preview_w && p.preview_h ? p.preview_w / p.preview_h : 4 / 3;
  return Math.min(2.2, Math.max(0.5, r));
}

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

/**
 * Masonry: each photo goes into the column that is shortest so far (heights known from the preview's own size, so
 * nothing jumps when the images arrive). "Show more" only appends, so the photos already on screen stay put.
 */
function columnsOf<T extends Pick<ShopPhoto, "preview_w" | "preview_h">>(rows: T[], cols: number, caption: number): T[][] {
  const out: T[][] = Array.from({ length: cols }, () => []);
  const h = new Array<number>(cols).fill(0);
  for (const p of rows) {
    let k = 0;
    for (let i = 1; i < cols; i++) if (h[i] < h[k] - 0.01) k = i;
    out[k].push(p);
    h[k] += 1 / ratioOf(p) + caption;
  }
  return out;
}

export function GalleryTile({ p, showSeller = true, eager = false }: { p: ShopPhoto; showSeller?: boolean; eager?: boolean }) {
  const src = previewUrl(p.preview_key);
  const price = fromPrices(p);
  return (
    <div className="group relative">
    <div className="absolute right-2 top-2 z-10"><LoveButton id={p.id} loves={p.loves} loved={p.loved} /></div>
    <Link
      to={photoShopPath(p.id)}
      aria-label={`${p.title}, from ${price}`}
      className="block rounded-xl outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
      data-shop-tile=""
    >
      <div className="mp-lift mp-edge relative overflow-hidden rounded-xl bg-muted">
        <div className="select-none" style={{ aspectRatio: String(ratioOf(p)) }} {...noSave}>
          {src ? (
            <OptimizedImage src={src} alt={p.title} loading={eager ? "eager" : "lazy"} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center"><ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden /></div>
          )}
        </div>
        <span
          aria-hidden
          className="mp-pill pointer-events-none absolute bottom-2 left-2 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums transition-opacity md:group-hover:opacity-0 md:group-focus-visible:opacity-0"
        >
          {price}
        </span>
        {/* tablets and up: title, photographer and price rise in on hover / keyboard focus */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden translate-y-1 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 pb-3 pt-14 text-white opacity-0 transition duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none md:block"
        >
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{p.title}</p>
              {showSeller && <p className="truncate text-xs text-white/80">by <MemberName userId={p.seller_id} name={p.seller_name} />{p.sold > 0 && <> · {shortCount(p.sold)} sold</>}</p>}
            </div>
            <span className="mp-display shrink-0 text-base">{price}</span>
          </div>
        </div>
      </div>
      {/* phones: one tight line under the photo */}
      <p className="mt-2 truncate px-0.5 text-[13px] leading-snug md:hidden">
        <span className="font-semibold text-foreground">{p.title}</span>
        {showSeller && <span className="text-muted-foreground"> by <MemberName userId={p.seller_id} name={p.seller_name} /></span>}
      </p>
    </Link>
    </div>
  );
}

/** The shop gallery. `max` caps the columns. */
export function ShopGallery({ rows, showSeller = true, max = 4 }: { rows: ShopPhoto[]; showSeller?: boolean; max?: number }) {
  const cols = useGalleryColumns(max);
  const columns = columnsOf(rows, cols, cols === 2 ? 0.2 : 0);
  return (
    <div className="flex items-start gap-3 md:gap-5" data-shop-grid="">
      {columns.map((col, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col gap-4 md:gap-5">
          {col.map((p, j) => <GalleryTile key={p.id} p={p} showSeller={showSeller} eager={j < 2} />)}
        </div>
      ))}
    </div>
  );
}

/** Phones: a sideways row of photos at one height (each keeps its own shape). */
export function ShopStrip({ rows }: { rows: ShopPhoto[] }) {
  return (
    <div data-shop-strip="" className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {rows.map((p) => {
        const src = previewUrl(p.preview_key);
        const price = fromPrices(p);
        return (
          <Link key={p.id} to={photoShopPath(p.id)} aria-label={`${p.title}, from ${price}`} style={{ aspectRatio: String(ratioOf(p)) }}
            className="mp-edge relative block h-44 shrink-0 snap-start overflow-hidden rounded-xl bg-muted outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring">
            <div className="h-full w-full select-none" {...noSave}>
              {src ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover" /> : null}
            </div>
            <span aria-hidden className="mp-pill absolute bottom-2 left-2 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums">{price}</span>
          </Link>
        );
      })}
    </div>
  );
}

const SKELETON_RATIOS = [0.75, 1.33, 1, 0.8, 1.5, 0.67, 1.2, 0.9, 1.33, 0.75, 1, 1.5];

/** Loading: soft blocks in the gallery's own shape, instead of a spinner. */
export function GallerySkeleton({ count = 10 }: { count?: number }) {
  const cols = useGalleryColumns();
  const fake = SKELETON_RATIOS.slice(0, count).map((r, i) => ({ id: String(i), preview_w: Math.round(r * 100), preview_h: 100 }));
  return (
    <div className="flex items-start gap-3 md:gap-5" aria-hidden>
      {columnsOf(fake, cols, 0).map((col, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col gap-4 md:gap-5">
          {col.map((p) => (
            <div key={p.id}>
              <Skeleton className="w-full rounded-xl motion-reduce:animate-none" style={{ aspectRatio: String(ratioOf(p)) }} />
              <Skeleton className="mt-2 h-3 w-3/4 rounded-full motion-reduce:animate-none md:hidden" />
            </div>
          ))}
        </div>
      ))}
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
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title="Photo Marketplace" description="Licences for photos by 50mm Retina World photographers." noindex />
      <ShopEmpty icon={<Store />} title="The Photo Marketplace is not open yet" className="py-24" heading="h1">
        Photographers are getting their photos ready. Please come back soon.
      </ShopEmpty>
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
