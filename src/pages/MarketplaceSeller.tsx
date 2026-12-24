/**
 * /marketplace/by/:handle — a photographer's shop (Photo Marketplace step 3, SQL 20261224_8020).
 * :handle is the member's name-URL, or their id when they have none. Unknown, suspended or not-approved → NotFound.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import PresenceAvatar from "@/components/PresenceAvatar";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/page-kit";
import { ShopClosed, ShopEmpty, ShopGrid, ShopLoading } from "@/components/marketplace/ShopParts";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopPhotos, shopSeller, type ShopPhoto, type ShopSeller, useShopNoindex } from "@/lib/marketplace/shop";
import { memberPath } from "@/lib/urlHelpers";

type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "ready"; s: ShopSeller; rows: ShopPhoto[]; total: number };

export default function MarketplaceSeller() {
  const noindex = useShopNoindex();
  const { handle = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoad({ state: "loading" });
    try {
      const s = await shopSeller(handle);
      if (!s) { setLoad({ state: "missing" }); return; }
      const r = await shopPhotos({ seller: s.seller_id });
      setLoad({ state: "ready", s, rows: r.rows, total: r.total });
    } catch (e) {
      setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) });
    }
  }, [handle]);

  useEffect(() => { void fetchAll(); }, [fetchAll]);

  const showMore = async () => {
    if (load.state !== "ready") return;
    setMore(true);
    try {
      const r = await shopPhotos({ seller: load.s.seller_id, offset: load.rows.length });
      const seen = new Set(load.rows.map((p) => p.id));
      setLoad({ ...load, rows: [...load.rows, ...r.rows.filter((p) => !seen.has(p.id))] });
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    } finally {
      setMore(false);
    }
  };

  if (load.state === "loading") return <ShopLoading />;
  if (load.state === "closed") return <ShopClosed />;
  if (load.state === "missing") return <NotFound />;
  if (load.state === "error") {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>
      </main>
    );
  }

  const { s } = load;
  const name = s.seller_name ?? "";
  const since = s.selling_since ? new Date(s.selling_since).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : null;
  return (
    <main className="min-h-screen bg-background">
      <PageSEO title={`Photos for licence${name ? ` by ${name}` : ""}`} description={`Buy licences for photos${name ? ` by ${name}` : ""} on the 50mm Retina World Photo Marketplace.`} noindex={noindex} />
      <div className="mx-auto w-full max-w-6xl space-y-5 px-4 pb-12 pt-5 md:py-10">
        <PageHeader back={{ label: "Photo Marketplace", to: "/marketplace" }} title="Photographer's shop" />
        <Panel className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center" as="section">
          <PresenceAvatar src={s.seller_avatar} name={name} userId={s.seller_id} size={72} showDot={false} showRing={false} />
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-xl font-semibold"><MemberName userId={s.seller_id} name={s.seller_name} /></h2>
            <p className="text-sm text-muted-foreground">
              {s.photo_count === 1 ? "1 photo for sale" : `${s.photo_count.toLocaleString("en-IN")} photos for sale`}
              {since ? ` · selling since ${since}` : ""}
            </p>
            {s.bio && <p className="line-clamp-3 whitespace-pre-line text-sm">{s.bio}</p>}
          </div>
          {memberPath(s.seller_handle) && (
          <Button asChild variant="outline" size="sm" className="self-start sm:self-center">
            <Link to={memberPath(s.seller_handle) ?? "/"}>View profile</Link>
          </Button>
          )}
        </Panel>

        {load.rows.length === 0 ? <ShopEmpty>No photos on sale right now.</ShopEmpty> : <ShopGrid rows={load.rows} showSeller={false} />}
        {load.rows.length < load.total && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={() => void showMore()} disabled={more}>
              {more && <Loader2 className="animate-spin" />} Show more
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
