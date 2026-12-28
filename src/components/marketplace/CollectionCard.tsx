/** Photo Marketplace — a collection's card: one big and two small photos, the name, how many photos (SQL 20261226_8120). */
import { Link } from "react-router-dom";
import OptimizedImage from "@/components/OptimizedImage";
import { previewUrl } from "@/lib/marketplace/photos";
import { collectionPath, noSave, type ShopCollection } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

export const photoCount = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);

export function CollectionCard({ c, className }: { c: ShopCollection; className?: string }) {
  const covers = c.covers.map(previewUrl).filter((u): u is string => Boolean(u)).slice(0, 3);
  return (
    <Link to={collectionPath(c.slug)} data-collection=""
      className={cn("group block min-w-0 rounded-xl outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <div {...noSave} className={cn("mp-lift mp-edge grid aspect-[3/2] select-none gap-[3px] overflow-hidden rounded-xl bg-muted",
        covers.length >= 3 ? "grid-cols-[2fr_1fr] grid-rows-2" : covers.length === 2 ? "grid-cols-2" : "")}>
        {covers.map((src, i) => (
          <div key={src} className={cn("min-h-0 min-w-0 overflow-hidden", i === 0 && covers.length >= 3 && "row-span-2")}>
            <OptimizedImage src={src} alt="" className="h-full w-full object-cover" />
          </div>
        ))}
      </div>
      <p className="mt-2 truncate text-lg font-semibold">{c.name}</p>
      <p className="text-[13px] text-muted-foreground">{photoCount(c.photos)}</p>
    </Link>
  );
}
