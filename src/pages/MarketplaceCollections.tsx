/**
 * /marketplace/collections            every collection
 * /marketplace/collections/:slug      one collection: name, short text, its photos in the admin's order
 * (SQL 20261226_8120; design approved by the Owner, 26 Dec 2026)
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Images } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { CollectionCard } from "@/components/marketplace/CollectionCard";
import { MP_PAGE, ShopClosed, ShopEmpty, ShopLoading } from "@/components/marketplace/ShopParts";
import { ScopedResults, ShopStrip } from "@/components/marketplace/ShopResults";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopCollections, type ShopCollection, useShopNoindex } from "@/lib/marketplace/shop";
import NotFound from "./NotFound";

type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "all"; list: ShopCollection[] } | { state: "one"; c: ShopCollection };

export default function MarketplaceCollections() {
  const { slug } = useParams();
  const noindex = useShopNoindex();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const failed = (e: unknown) => setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void (async () => {
      try {
        const list = await shopCollections({ slug });
        if (!live) return;
        if (!slug) setLoad({ state: "all", list });
        else setLoad(list[0] ? { state: "one", c: list[0] } : { state: "missing" });
      } catch (e) {
        if (live) failed(e);
      }
    })();
    return () => { live = false; };
  }, [slug]);

  if (load.state === "loading") return <ShopLoading />;
  if (load.state === "closed") return <ShopClosed />;
  if (load.state === "missing") return <NotFound />;

  if (load.state === "one") {
    return (
      <>
        <PageSEO title={`${load.c.name} — photo collection`} description={`${load.c.blurb ?? `${load.c.name}: a photo collection.`} Licences on the 50mm Retina World Photo Marketplace.`} noindex={noindex} />
        <ScopedResults key={load.c.slug} collection={load.c.slug} title={load.c.name} text={load.c.blurb} scopeName={load.c.name} />
      </>
    );
  }

  return (
    <main className={MP_PAGE}>
      <PageSEO title="Photo collections" description="Photos on one theme, chosen by the 50mm Retina World team. Licences on the 50mm Retina World Photo Marketplace." noindex={noindex} />
      {/* the same bar and heading as a search (design 28 Dec), then the collection cards of the front page */}
      <ShopStrip />
      <section className="sec res" aria-labelledby="mps-colls">
        <header>
          <div><h1 id="mps-colls">Collections</h1><p>Photos on one theme, chosen by the 50mm Retina World team.</p></div>
        </header>
        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
        {load.state === "all" && (load.list.length === 0
          ? <ShopEmpty icon={<Images />} title="No collections yet" action={<Button asChild variant="secondary" className="px-6"><Link to="/marketplace?all=1">See all photos</Link></Button>}>Our team is choosing the first ones.</ShopEmpty>
          : <div className="colls">{load.list.map((c) => <CollectionCard key={c.slug} c={c} />)}</div>)}
      </section>
    </main>
  );
}
