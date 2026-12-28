/**
 * Photo Marketplace — photos in rows that all end on the same edge, no photo cut (design approved 28 Dec 2026).
 * What a photo shows (title, price, heart, size) is set in Admin → Marketplace → Shop page → Photos.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Star } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import { LoveButton } from "@/components/marketplace/LoveButton";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { fromPrices } from "@/lib/marketplace/money";
import { justify } from "@/lib/marketplace/page";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath, type ShopPhoto, useFigures } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

/** Width ÷ height of the preview, kept between tall 1:2 and wide 2.2:1 so one odd file cannot break a row. */
export function ratioOf(p: Pick<ShopPhoto, "preview_w" | "preview_h">): number {
  const r = p.preview_w && p.preview_h ? p.preview_w / p.preview_h : 4 / 3;
  return Math.min(2.2, Math.max(0.5, r));
}

export function PhotoCard({ p, score = null, showSeller = true, eager = false, className, style }: { p: ShopPhoto; score?: number | null; showSeller?: boolean; eager?: boolean; className?: string; style?: CSSProperties }) {
  const { page: { card, who }, may } = useShop();
  const { user } = useAuth();
  const src = previewUrl(p.preview_key);
  const price = fromPrices(p);
  return (
    <figure className={cn("ph", className)} style={style} data-shop-tile="">
      <Link to={photoShopPath(p.id)} className="open" aria-label={card.price ? `${p.title}, from ${price}` : p.title} {...noSave}>
        {src ? <OptimizedImage src={src} alt={p.title} loading={eager ? "eager" : "lazy"} className="h-full w-full object-cover" />
          : <span className="flex h-full items-center justify-center"><ImageOff aria-hidden /></span>}
      </Link>
      {p.choice && <span className="pick"><Star size={14} aria-hidden />Editor's choice</span>}
      {card.hearts && (user ? may.hearts : who.hearts !== "off") && <span className="heart"><LoveButton id={p.id} loved={p.loved} score={score} /></span>}
      {(card.name || card.price) && (
        <figcaption aria-hidden>
          {card.name && <><b>{p.title}</b>{showSeller && <span><MemberName userId={p.seller_id} name={p.seller_name} /></span>}</>}
          {card.price && <em>{price}</em>}
        </figcaption>
      )}
    </figure>
  );
}

const HEIGHT = { Small: 180, Medium: 250, Large: 350 } as const;

export function PhotoWall({ rows, showSeller = true, eager = 0 }: { rows: ShopPhoto[]; showSeller?: boolean; eager?: number }) {
  const { page: { card } } = useShop();
  const figures = useFigures(rows);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = HEIGHT[card.size] * (w && w < 700 ? 0.72 : 1);
  const sizes = justify(rows.map(ratioOf), w, h);
  return (
    <div ref={box} className="wall" data-shop-grid="">
      {rows.map((p, i) => {
        const s = sizes[i];
        // before the width is known: the browser's own flex rows in about the same shape
        const style: CSSProperties = s ? { width: s[0], height: s[1] } : { flex: `${ratioOf(p)} 1 ${ratioOf(p) * h}px`, aspectRatio: String(ratioOf(p)) };
        return <PhotoCard key={p.id} p={p} score={figures[p.id]?.score} showSeller={showSeller} eager={i < eager} style={style} className={s && s[0] < 215 ? "tight" : undefined} />;
      })}
    </div>
  );
}
