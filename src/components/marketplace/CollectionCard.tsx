/**
 * Photo Marketplace — a collection's card (design approved by the Owner, 28 Dec 2026): one big and two small photos, the
 * name, its short text and how many photos. The same card on the shop's front page and on /marketplace/collections.
 */
import { Link } from "react-router-dom";
import OptimizedImage from "@/components/OptimizedImage";
import { previewUrl } from "@/lib/marketplace/photos";
import { collectionPath, noSave, type ShopCollection } from "@/lib/marketplace/shop";

export const photoCount = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);

export function CollectionCard({ c }: { c: ShopCollection }) {
  const covers = c.covers.map(previewUrl).filter((u): u is string => Boolean(u)).slice(0, 3);
  return (
    <Link to={collectionPath(c.slug)} data-collection="">
      <span className="trio" {...noSave}>{covers.map((src) => <OptimizedImage key={src} src={src} alt="" />)}</span>
      <b>{c.name}</b><small>{c.blurb ? `${c.blurb.replace(/[.\s]+$/, "")}. ` : ""}{photoCount(c.photos)}</small>
    </Link>
  );
}
