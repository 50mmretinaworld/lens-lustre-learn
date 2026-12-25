/**
 * /marketplace/by/:handle — a photographer's shop (Photo Marketplace step 3, SQL 20261224_8020; design v2).
 * :handle is the member's name-URL, or their id when they have none. Unknown, suspended or not-approved → NotFound.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import PresenceAvatar from "@/components/PresenceAvatar";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MP_THEME, ShopClosed, ShopEmpty, ShopGallery, ShopLoading } from "@/components/marketplace/ShopParts";
import { marketErrorText } from "@/lib/marketplace/api";
import { ShopClosedError, shopPhotos, shopSeller, type ShopPhoto, type ShopSeller, useShopNoindex } from "@/lib/marketplace/shop";
import { memberPath } from "@/lib/urlHelpers";
import { cn } from "@/lib/utils";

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
      <main className={cn(MP_THEME, "min-h-screen bg-background")}>
        <div className="mx-auto max-w-2xl px-4 py-10"><Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert></div>
      </main>
    );
  }

  const { s } = load;
  const name = s.seller_name ?? "";
  const since = s.selling_since ? new Date(s.selling_since).toLocaleDateString("en-IN", { month: "long", year: "numeric" }) : null;
  const profile = memberPath(s.seller_handle);
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title={`Photos for licence${name ? ` by ${name}` : ""}`} description={`Buy licences for photos${name ? ` by ${name}` : ""} on the 50mm Retina World Photo Marketplace.`} noindex={noindex} />
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 md:px-6">
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link>
          </Button>
        </div>

        <header className="flex flex-col items-center gap-4 pb-6 pt-2 text-center md:flex-row md:items-end md:gap-6 md:pb-10 md:pt-4 md:text-left">
          <div className="rounded-full p-[3px] ring-2 ring-primary/70">
            <PresenceAvatar src={s.seller_avatar} name={name} userId={s.seller_id} size={88} showDot={false} showRing={false} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-primary">Photographer's shop</p>
            <h1 className="mp-display mt-1 text-[2rem] md:text-5xl"><MemberName userId={s.seller_id} name={s.seller_name} /></h1>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-sm text-muted-foreground md:justify-start">
              <span><strong className="font-semibold tabular-nums text-foreground">{s.photo_count.toLocaleString("en-IN")}</strong> {s.photo_count === 1 ? "photo for sale" : "photos for sale"}</span>
              {since && <span>Selling since {since}</span>}
            </div>
            {s.bio && <p className="mx-auto mt-3 line-clamp-3 max-w-xl whitespace-pre-line text-sm md:mx-0">{s.bio}</p>}
          </div>
          {profile && (
            <Button asChild variant="secondary" className="h-11 rounded-full px-6">
              <Link to={profile}>View profile</Link>
            </Button>
          )}
        </header>

        <div className="border-t border-border pt-6">
          {load.rows.length === 0
            ? <ShopEmpty title="No photos on sale right now">New photos show here as soon as our team checks them.</ShopEmpty>
            : <ShopGallery rows={load.rows} showSeller={false} />}
          {load.rows.length < load.total && (
            <div className="mt-10 flex justify-center">
              <Button variant="secondary" className="h-11 rounded-full px-7" onClick={() => void showMore()} disabled={more}>
                {more && <Loader2 className="animate-spin" />} Show more photos
              </Button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
