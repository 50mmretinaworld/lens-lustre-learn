/**
 * Photo Marketplace — photo cards of the shop. Every card has the one shape an admin sets (Admin → Card Design) and shows
 * the photo as its photographer set it (CardPicture; design approved by the Owner, 29 Dec 2026), so no card is taller
 * than the next. What a card shows (title, price, heart, size) is set in Admin → Marketplace → Shop page → Photos.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Star } from "lucide-react";
import MemberName from "@/components/MemberName";
import { CardPicture, dimsOf } from "@/components/marketplace/CardPicture";
import { LoveButton } from "@/components/marketplace/LoveButton";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { shapeRatio } from "@/lib/marketplace/cardView";
import { fromPrices } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { aboutRupees, noSave, photoShopPath, type ShopPhoto, useFigures, useShopRate } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";
import "@/styles/mp-K.css";

/** Width ÷ height of the preview, kept between tall 1:2 and wide 2.2:1 so one odd file cannot break a row. */
export function ratioOf(p: Pick<ShopPhoto, "preview_w" | "preview_h">): number {
  const r = p.preview_w && p.preview_h ? p.preview_w / p.preview_h : 4 / 3;
  return Math.min(2.2, Math.max(0.5, r));
}

export function PhotoCard({ p, score = null, showSeller = true, eager = false, className, style }: { p: ShopPhoto; score?: number | null; showSeller?: boolean; eager?: boolean; className?: string; style?: CSSProperties }) {
  const { page: { card, who }, may } = useShop();
  const { user } = useAuth();
  const src = previewUrl(p.preview_key);
  const price = fromPrices(p), gone = p.card?.sold_out === true;
  // a photo sold in dollars only: "about ₹425" for a buyer in India, with the same rate the price order uses (SQL 8320)
  const about = aboutRupees(p, useShopRate(card.price && !gone && p.price_std == null && p.price_std_usd != null));
  return (
    <figure className={cn("ph", className)} style={{ ...style, ["--mpc-r" as string]: shapeRatio(card.shape) }} data-shop-tile="">
      <Link to={photoShopPath(p.id)} className="open" aria-label={gone ? `${p.title}, sold out` : card.price ? `${p.title}, from ${price}${about ? `, ${about}` : ""}` : p.title} {...noSave}>
        {src ? <CardPicture fit src={src} dims={dimsOf(p)} card={p.card} shape={card.shape} alt={p.title} eager={eager} />
          : <span className="flex h-full items-center justify-center"><ImageOff aria-hidden /></span>}
      </Link>
      {p.choice && <span className="pick"><Star size={14} aria-hidden />Editor's choice</span>}
      {card.hearts && (user ? may.hearts : who.hearts !== "off") && <span className="heart"><LoveButton id={p.id} loved={p.loved} score={score} /></span>}
      {(card.name || card.price || gone) && (
        <figcaption aria-hidden>
          {card.name && <><b>{p.title}</b>{showSeller && <span><MemberName userId={p.seller_id} name={p.seller_name} /></span>}</>}
          {gone ? <em>Sold out</em> : card.price && <em>{price}{about && <small className="about">{about}</small>}</em>}
        </figcaption>
      )}
    </figure>
  );
}

/** The narrowest card for each size (Admin → Shop page → Photos → Photo size): on a phone, then on a computer. */
const MIN = { Small: [110, 170], Medium: [150, 230], Large: [300, 320] } as const;
export const GAP = 12;
/** How many cards fit in a row `w` pixels wide. */
export function wallColumns(w: number, size: keyof typeof MIN): number {
  const min = MIN[size][w < 700 ? 0 : 1];
  return Math.max(1, Math.floor((w + GAP) / (min + GAP)));
}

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
  // before the width is known the browser fills the row by itself (the same narrowest card)
  const cols = w ? wallColumns(w, card.size) : 0;
  const tight = cols > 0 && (w - GAP * (cols - 1)) / cols < 215;
  const style = { ["--mpc-r" as string]: shapeRatio(card.shape), ["--mpc-min" as string]: `${MIN[card.size][1]}px`, ...(cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : {}) } as CSSProperties;
  return (
    <div ref={box} className="wall mpc-wall" data-shop-grid="" style={style}>
      {rows.map((p, i) => <PhotoCard key={p.id} p={p} score={figures[p.id]?.score} showSeller={showSeller} eager={i < eager} className={tight ? "tight" : undefined} />)}
    </div>
  );
}
