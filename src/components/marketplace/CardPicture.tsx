/**
 * ONE CARD PICTURE for every photo card of the Marketplace: My photos, the view editor, and every wall and card of the
 * shop (Card Design, approved by the Owner, 29 Dec 2026). Every card has the admin's shape; the photo sits in it as its
 * photographer set it (lib/marketplace/cardView.ts). The photo's own page keeps the whole photo and does not use this.
 *
 * Drawn with a CSS transform on the watermarked preview: no new image file. The picture's box is known before the file
 * arrives (the preview's size comes with the photo), so nothing moves while it loads. Without a known size the plain
 * views are drawn the same way by the browser's own cover / contain until the file tells its size.
 */
import "@/styles/mp-B.css";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import OptimizedImage from "@/components/OptimizedImage";
import { backColour, pictureBox, resolveView, shapeRatio, type CardData, type CardShape, type CardView, type Dims } from "@/lib/marketplace/cardView";
import { cn } from "@/lib/utils";

export interface CardPictureProps {
  src: string | null;
  /** The size of the picture (any copy of it: only the shape counts). */
  dims: Dims | null;
  card?: CardData | null;
  /** A view to draw instead of the saved one (the editor). */
  view?: CardView;
  shape: CardShape;
  alt: string;
  eager?: boolean;
  /** Fill the box around it (a tile of the shop) instead of having its own height. */
  fit?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export const dimsOf = (p: { preview_w: number | null; preview_h: number | null }): Dims | null =>
  p.preview_w && p.preview_h ? { w: p.preview_w, h: p.preview_h } : null;

export function CardPicture({ src, dims, card, view, shape, alt, eager = false, fit = false, className, style, children }: CardPictureProps) {
  const R = shapeRatio(shape);
  const v = view ?? resolveView(card, shape);
  const box = useRef<HTMLSpanElement>(null);
  const [found, setFound] = useState<Dims | null>(null);
  const size = dims ?? found;

  // only when the size did not come with the photo: the file tells it once it has loaded
  useLayoutEffect(() => {
    const el = box.current;
    if (dims || !el || !src) return;
    const seen = (e: Event) => {
      const i = e.target as HTMLImageElement;
      if (i.tagName === "IMG" && i.closest(".mpc-img") && i.naturalWidth && i.naturalHeight) setFound({ w: i.naturalWidth, h: i.naturalHeight });
    };
    el.addEventListener("load", seen, true);
    return () => el.removeEventListener("load", seen, true);
  }, [dims, src]);

  let imgStyle: CSSProperties;
  if (size) {
    const b = pictureBox(size, R, v);
    imgStyle = {
      left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%`,
      transform: `${b.rotate ? `rotate(${b.rotate}deg) ` : ""}translate(${b.tx}%, ${b.ty}%)`,
    };
  } else {
    imgStyle = { left: 0, top: 0, width: "100%", height: "100%", ["--fit" as string]: v.mode === "whole" ? "contain" : "cover", ["--pos" as string]: `${v.x * 100}% ${v.y * 100}%` };
  }
  const back = backColour(v, card);
  const soft = v.mode === "whole" && v.bg === "blur" && src;

  return (
    <span ref={box} className={cn("mpc", fit && "fit", className)} style={{ ...style, ["--r" as string]: R }}>
      <span className="mpc-pic" style={back ? { background: back } : undefined}>
        {soft && <span className="mpc-soft" aria-hidden><OptimizedImage src={src} alt="" loading={eager ? "eager" : "lazy"} /></span>}
        {src && <span className={cn("mpc-img", !size && "nodims")} style={imgStyle}><OptimizedImage src={src} alt={alt} loading={eager ? "eager" : "lazy"} /></span>}
      </span>
      {children}
    </span>
  );
}
