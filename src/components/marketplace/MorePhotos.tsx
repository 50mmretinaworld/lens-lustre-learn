/**
 * Photo page, below the coupon box: when a coupon brings the price under what Razorpay takes (₹1), the buyer adds photos of the
 * same photographer. Every photo keeps its price (Owner, 29 Dec 2026).
 */
import "@/styles/mp-C.css";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import OptimizedImage from "@/components/OptimizedImage";
import { basketQuote, photosWord } from "@/lib/marketplace/cart";
import type { Currency, Licence } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, type ShopPhoto } from "@/lib/marketplace/shop";

export function MorePhotos({ code, missing, each, picks, chosen, onToggle, licence, currency, onCannot }: {
  /** The coupon that still waits for more photos; null = it works, or there is none. */
  code: string | null;
  missing: number;
  /** The price of this photo, as shown. */
  each: string;
  picks: ShopPhoto[];
  chosen: string[];
  onToggle: (id: string) => void;
  licence: Licence;
  currency: Currency;
  /** Photos of `chosen` this buyer cannot buy (already bought, taken off sale just now). */
  onCannot: (ids: string[]) => void;
}) {
  const bad = useQuery({
    queryKey: ["marketplace", "basket", chosen, licence, currency], enabled: chosen.length > 0, staleTime: 30_000, retry: false,
    queryFn: async () => (await basketQuote(chosen.map((photo) => ({ photo, licence })), currency, null)).lines.filter((l) => l.problem).map((l) => l.photo),
  }).data;
  useEffect(() => { if (bad?.length) onCannot(bad); }, [bad]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!code && !chosen.length) return null;
  const enough = picks.length - chosen.length >= missing;
  return (
    <div className="more">
      <p role="status">
        {!code ? <><b>{photosWord(1 + chosen.length)} in one payment.</b> Press a photo to take it out or add it.</>
          : enough ? <><b>Add {missing} more {missing === 1 ? "photo" : "photos"} to use <span className="ccode">{code}</span>.</b> Each photo stays {each}.</>
          : <><b>Put more photos into your cart to use <span className="ccode">{code}</span>.</b> Each photo stays {each}.</>}
      </p>
      <div className="picks">
        {picks.map((p) => {
          const src = previewUrl(p.preview_key);
          return (
            <button key={p.id} type="button" aria-pressed={chosen.includes(p.id)} onClick={() => onToggle(p.id)} {...noSave}>
              <span className="ppic">{src && <OptimizedImage src={src} alt="" className="h-full w-full object-cover" />}</span>
              <small>{p.title}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
