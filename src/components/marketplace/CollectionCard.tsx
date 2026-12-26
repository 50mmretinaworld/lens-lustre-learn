/** Photo Marketplace — a collection's card: one big and two small photos, the name, how many photos (SQL 20261226_8120). */
import { Link } from "react-router-dom";
import OptimizedImage from "@/components/OptimizedImage";
import { previewUrl } from "@/lib/marketplace/photos";
import { collectionPath, COLLECTIONS_PATH, noSave, type ShopCollection } from "@/lib/marketplace/shop";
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
      <p className="mt-2 truncate text-[15px] font-semibold">{c.name}</p>
      <p className="text-[13px] text-muted-foreground">{photoCount(c.photos)}</p>
    </Link>
  );
}

/** The newest four at the top of the shop. Phones: a sideways row. */
export function CollectionRow({ rows }: { rows: ShopCollection[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="mp-coll-h" className="mb-7 mt-4 md:mb-10 md:mt-6">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="mp-coll-h" className="text-lg font-bold">Collections</h2>
        <Link to={COLLECTIONS_PATH} className="tap-44 shrink-0 text-sm text-primary hover:underline">See all</Link>
      </div>
      <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-4 md:gap-5 md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden">
        {rows.slice(0, 4).map((c) => <CollectionCard key={c.slug} c={c} className="w-[71vw] shrink-0 snap-start md:w-auto" />)}
      </div>
    </section>
  );
}
