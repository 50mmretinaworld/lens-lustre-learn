/**
 * /marketplace/photo/:id — one photo in the Photo Marketplace (step 3, SQL 20261224_8020).
 *
 * The large WATERMARKED preview, title, photographer, both licences with their prices, and the facts a buyer needs
 * (pixel size, file type and size, releases). Buying opens in step 4 (web checkout); until then the choice is shown
 * with "Buying opens soon". Prices come from the database; nothing on this page decides a price.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, ImageOff, ShieldCheck } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import PresenceAvatar from "@/components/PresenceAvatar";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Chip, chipCls, PageHeader, Panel } from "@/components/ui/page-kit";
import { ShopClosed, ShopGrid, ShopLoading } from "@/components/marketplace/ShopParts";
import { marketErrorText } from "@/lib/marketplace/api";
import { CURRENCY_WORDS, currenciesOf, formatPrice, licencePrice, type Currency } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import {
  defaultCurrency, fileSize, LICENCE_POINTS, megapixels, noSave, sellerShopPath, ShopClosedError, shopPhoto, shopPhotos,
  type ShopPhoto, type ShopPhotoDetail, useShopNoindex } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

type Licence = "standard" | "extended";
type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "ready"; p: ShopPhotoDetail };

export default function MarketplacePhoto() {
  const noindex = useShopNoindex();
  const { id = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pick, setPick] = useState<Licence>("standard");
  const [cur, setCur] = useState<Currency | null>(null);
  const [more, setMore] = useState<ShopPhoto[]>([]);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    setPick("standard");
    setCur(null);
    shopPhoto(id)
      .then((p) => { if (live) setLoad(p ? { state: "ready", p } : { state: "missing" }); })
      .catch((e) => { if (live) setLoad(e instanceof ShopClosedError ? { state: "closed" } : { state: "error", message: marketErrorText(e) }); });
    return () => { live = false; };
  }, [id]);

  const sellerId = load.state === "ready" ? load.p.seller_id : null;
  useEffect(() => {
    if (!sellerId) return;
    shopPhotos({ seller: sellerId, limit: 9 })
      .then((r) => setMore(r.rows.filter((x) => x.id !== id).slice(0, 8)))
      .catch(() => setMore([]));
  }, [sellerId, id]);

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

  const p = load.p;
  const src = previewUrl(p.preview_key);
  const curs = currenciesOf(p);
  const c: Currency = cur && curs.includes(cur) ? cur : defaultCurrency(curs);
  const price = licencePrice(p, c, pick) ?? 0;
  const priceWords = curs.map((x) => `Standard licence ${formatPrice(licencePrice(p, x, "standard")!, x)}, Extended ${formatPrice(licencePrice(p, x, "extended")!, x)}`).join("; ");
  const mp = megapixels(p.width, p.height);
  const ratio = p.preview_w && p.preview_h ? `${p.preview_w} / ${p.preview_h}` : "4 / 3";

  return (
    <main className="min-h-screen bg-background">
      <PageSEO title={`${p.title} — photo licence`} description={`${p.title} by ${p.seller_name ?? "a 50mm Retina World photographer"}. ${priceWords}.`} noindex={noindex} />
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pb-12 pt-5 md:py-10">
        <PageHeader back={{ label: "Photo Marketplace", to: "/marketplace" }} title={p.title} />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4">
            <div className="flex select-none items-center justify-center overflow-hidden rounded-xl border border-border bg-muted" style={{ aspectRatio: ratio }} {...noSave}>
              {src
                ? <OptimizedImage src={src} alt={p.title} loading="eager" fetchPriority="high" className="h-full w-full object-contain" />
                : <ImageOff className="h-8 w-8 text-muted-foreground" aria-hidden />}
            </div>
            <p className="text-xs text-muted-foreground">Preview with watermark. You get the full photo, without the watermark, after you buy a licence.</p>
            {p.description && <p className="whitespace-pre-line text-sm">{p.description}</p>}
            {p.tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {p.tags.map((t) => (
                  <Link key={t} to={`/marketplace?tag=${encodeURIComponent(t)}`} className={chipCls(false)}>#{t}</Link>
                ))}
              </div>
            )}
          </div>

          <aside className="space-y-4">
            <Panel className="flex items-center gap-3 p-4">
              <PresenceAvatar src={p.seller_avatar} name={p.seller_name} userId={p.seller_id} size={44} to={sellerShopPath(p)} showDot={false} showRing={false} />
              <div className="min-w-0">
                <p className="truncate font-medium"><MemberName userId={p.seller_id} name={p.seller_name} /></p>
                <Link to={sellerShopPath(p)} className="text-sm text-primary hover:underline">See all their photos</Link>
              </div>
            </Panel>

            <Panel className="space-y-3 p-4" as="section">
              <h2 className="font-semibold">Choose a licence</h2>
              {curs.length > 1 && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Pay in">
                  {curs.map((x) => <Chip key={x} on={c === x} onClick={() => setCur(x)}>{CURRENCY_WORDS[x]}</Chip>)}
                </div>
              )}
              <div role="radiogroup" aria-label="Licence" className="space-y-2">
                {(["standard", "extended"] as const).map((l) => {
                  const on = pick === l;
                  return (
                    <button key={l} type="button" role="radio" aria-checked={on} onClick={() => setPick(l)}
                      className={cn("w-full rounded-lg border p-3 text-left transition-colors", on ? "border-primary bg-primary/5" : "border-border hover:border-foreground/40")}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="font-medium">{l === "standard" ? "Standard licence" : "Extended licence"}</span>
                        <span className="whitespace-nowrap font-semibold tabular-nums">{formatPrice(licencePrice(p, c, l) ?? 0, c)}</span>
                      </span>
                      <ul className="mt-2 space-y-1">
                        {LICENCE_POINTS[l].map((pt) => (
                          <li key={pt} className="flex gap-2 text-xs text-muted-foreground"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />{pt}</li>
                        ))}
                      </ul>
                    </button>
                  );
                })}
              </div>
              <Button className="w-full" disabled>Buy for {formatPrice(price, c)} — opening soon</Button>
              <p className="text-xs text-muted-foreground">Payments open in the next update. The photographer is paid for every licence.</p>
            </Panel>

            <Panel className="p-4" as="section">
              <h2 className="mb-2 font-semibold">About this file</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                {p.width && p.height && <><dt className="text-muted-foreground">Size</dt><dd className="tabular-nums">{p.width.toLocaleString("en-IN")} × {p.height.toLocaleString("en-IN")} px{mp ? ` (${mp})` : ""}</dd></>}
                <dt className="text-muted-foreground">File</dt><dd>{p.file_type}, {fileSize(p.file_bytes)}</dd>
                <dt className="text-muted-foreground">Model release</dt><dd>{p.model_release ? "Yes" : "No"}</dd>
                <dt className="text-muted-foreground">Property release</dt><dd>{p.property_release ? "Yes" : "No"}</dd>
              </dl>
              <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
                Checked by our team. The photographer confirmed they own all rights. Copying or removing the watermark breaks Indian copyright law.
              </p>
            </Panel>
          </aside>
        </div>

        {more.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">More from <MemberName userId={p.seller_id} name={p.seller_name ?? "this photographer"} /></h2>
            <ShopGrid rows={more} showSeller={false} />
          </section>
        )}
      </div>
    </main>
  );
}
