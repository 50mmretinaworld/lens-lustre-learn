/**
 * /marketplace/by/:handle — one photographer's photos for sale, in the same view as a search (design approved by the Owner,
 * 28 Dec 2026).
 */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import { MP_PAGE, ShopClosed, ShopLoading } from "@/components/marketplace/ShopParts";
import { ScopedResults } from "@/components/marketplace/ShopResults";
import { SellerHead } from "@/components/marketplace/SellerHead";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopSeller, type ShopSeller, useShopNoindex } from "@/lib/marketplace/shop";
import NotFound from "./NotFound";

type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string } | { state: "ready"; s: ShopSeller };

export default function MarketplaceSeller() {
  const noindex = useShopNoindex();
  const { handle = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    shopSeller(handle).then(
      (s) => { if (live) setLoad(s ? { state: "ready", s } : { state: "missing" }); },
      (e) => { if (live) setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) }); });
    return () => { live = false; };
  }, [handle]);

  if (load.state === "loading") return <ShopLoading />;
  if (load.state === "closed") return <ShopClosed />;
  if (load.state === "missing") return <NotFound />;
  if (load.state === "error") {
    return <main className={MP_PAGE}><div className="mx-auto max-w-2xl px-4 py-10"><Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert></div></main>;
  }
  const { s } = load, by = s.seller_name ? ` by ${s.seller_name}` : "";
  return (
    <>
      <PageSEO title={`Photos for licence${by}`} description={`Buy licences for photos${by} on the 50mm Retina World Photo Marketplace.`} noindex={noindex} />
      <ScopedResults key={s.seller_id} seller={s.seller_id} title={<MemberName userId={s.seller_id} name={s.seller_name} />} text={s.bio}
        head={<SellerHead s={s} />} scopeName={<><MemberName userId={s.seller_id} name={s.seller_name} />{"'s photos"}</>} />
    </>
  );
}
