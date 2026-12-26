/**
 * /marketplace/collections            every collection
 * /marketplace/collections/:slug      one collection: name, short text, its photos in the admin's order
 * (SQL 20261226_8120; design approved by the Owner, 26 Dec 2026)
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Images, Loader2 } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { CollectionCard, photoCount } from "@/components/marketplace/CollectionCard";
import { MP_THEME, ShopClosed, ShopEmpty, ShopGallery, ShopLoading } from "@/components/marketplace/ShopParts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopCollections, shopPhotos, type ShopCollection, type ShopPhoto, useShopNoindex } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";
import NotFound from "./NotFound";

type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "all"; list: ShopCollection[] } | { state: "one"; c: ShopCollection; rows: ShopPhoto[]; total: number };

export default function MarketplaceCollections() {
  const { slug } = useParams();
  const noindex = useShopNoindex();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const failed = (e: unknown) => setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void (async () => {
      try {
        const [list, photos] = await Promise.all([shopCollections({ slug }), slug ? shopPhotos({ collection: slug }) : null]);
        if (!live) return;
        if (!photos) setLoad({ state: "all", list });
        else setLoad(list[0] ? { state: "one", c: list[0], ...photos } : { state: "missing" });
      } catch (e) {
        if (live) failed(e);
      }
    })();
    return () => { live = false; };
  }, [slug]);

  const showMore = useCallback(async () => {
    if (load.state !== "one") return;
    setBusy(true);
    try {
      const r = await shopPhotos({ collection: load.c.slug, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      setLoad({ ...load, rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))], total: r.total || load.rows.length });
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }, [load]);

  if (load.state === "loading") return <ShopLoading />;
  if (load.state === "closed") return <ShopClosed />;
  if (load.state === "missing") return <NotFound />;

  const one = load.state === "one" ? load : null;
  const text = one ? one.c.blurb : "Photos on one theme, chosen by the 50mm Retina World team.";
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title={one ? `${one.c.name} — photo collection` : "Photo collections"}
        description={`${text ?? `${one?.c.name}: a photo collection.`} Licences on the 50mm Retina World Photo Marketplace.`} noindex={noindex} />
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 md:px-6">
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link>
          </Button>
        </div>
        <header className="pb-6">
          {one && <p className="text-sm font-medium text-primary">Collection</p>}
          <h1 className="mp-display mt-1 break-words text-[2rem] md:text-5xl">{one ? one.c.name : "Collections"}</h1>
          {text && <p className="mt-2.5 max-w-xl text-sm text-muted-foreground md:text-base">{text}</p>}
        </header>
        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
        {load.state === "all" && (load.list.length === 0
          ? <ShopEmpty icon={<Images />} title="No collections yet" action={<Button asChild variant="secondary" className="rounded-full px-6"><Link to="/marketplace">See all photos</Link></Button>}>Our team is choosing the first ones.</ShopEmpty>
          : <div className="grid gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">{load.list.map((c) => <CollectionCard key={c.slug} c={c} />)}</div>)}
        {one && (
          <>
            <p className="mb-3 text-sm font-semibold">{photoCount(one.total)}</p>
            <ShopGallery rows={one.rows} />
            {one.rows.length < one.total && (
              <div className="mt-10 flex justify-center">
                <Button variant="secondary" className="h-11 rounded-full px-7" onClick={() => void showMore()} disabled={busy}>
                  {busy && <Loader2 className="animate-spin" />} Show more photos
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
