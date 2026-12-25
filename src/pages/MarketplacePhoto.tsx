/**
 * /marketplace/photo/:id — one photo in the Photo Marketplace (step 3, SQL 20261224_8020).
 *
 * The large WATERMARKED preview, title, photographer, both licences with their prices, and the facts a buyer needs
 * (pixel size, file type and size, releases). Buying (step 4, SQL 8040): mp-checkout makes the order — the DATABASE
 * reads the price — Razorpay takes the payment, mp-confirm reads it back from Razorpay and issues the licence.
 * In the apps (steps 6–7, SQL 8060) the store takes the payment instead (lib/marketplace/storeBuy.ts); the iPhone
 * app file holds no other way to pay (isNativeIOSApp() is folded to true there: scripts/ios-no-payments.mjs).
 * Nothing on this page decides a price or an amount.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, Download, ImageOff, Loader2, ShieldCheck, Tag, X } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import PresenceAvatar from "@/components/PresenceAvatar";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cleanCode, COUPON_RE, quoteCoupon, type Quote } from "@/lib/marketplace/coupons";
import { Chip, chipCls, PageHeader, Panel } from "@/components/ui/page-kit";
import { ShopClosed, ShopGrid, ShopLoading } from "@/components/marketplace/ShopParts";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { downloadLicence, PURCHASES_PATH } from "@/lib/marketplace/orders";
import { buyLicence } from "@/lib/marketplace/webBuy";
import { appStore, buyInApp, inAppReady, storePrice, storeProductId } from "@/lib/marketplace/storeBuy";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { CURRENCY_WORDS, currenciesOf, formatMinor, formatPrice, licencePrice, type Currency } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import {
  defaultCurrency, fileSize, LICENCE_POINTS, megapixels, noSave, sellerShopPath, ShopClosedError, shopPhoto, shopPhotos,
  type ShopPhoto, type ShopPhotoDetail, useShopNoindex } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

type Licence = "standard" | "extended";
type Buy = { s: "idle" } | { s: "starting" } | { s: "confirming" } | { s: "done"; orderId: string; licenceNo: string | null }
  | { s: "waiting" } | { s: "error"; message: string };
type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "ready"; p: ShopPhotoDetail };

export default function MarketplacePhoto() {
  const noindex = useShopNoindex();
  const { id = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pick, setPick] = useState<Licence>("standard");
  const [cur, setCur] = useState<Currency | null>(null);
  const [buy, setBuy] = useState<Buy>({ s: "idle" });
  const [dl, setDl] = useState(false);
  const [code, setCode] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const { user } = useAuth();
  const [more, setMore] = useState<ShopPhoto[]>([]);
  const [storeText, setStoreText] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    setPick("standard");
    setCur(null);
    setBuy({ s: "idle" });
    setQuote(null);
    setCode("");
    setCodeErr(null);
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

  // in the apps the Buy button shows the STORE's own price (the member's App Store / Google Play currency)
  const ready = load.state === "ready" ? load.p : null;
  useEffect(() => {
    setStoreText(null);
    if (!ready || !inAppReady()) return;
    const cs = currenciesOf(ready);
    const cc = cur && cs.includes(cur) ? cur : defaultCurrency(cs);
    const pr = licencePrice(ready, cc, pick);
    const pid = pr == null ? null : storeProductId(cc, cc === "inr" ? pr * 100 : pr);
    if (!pid) return;
    let live = true;
    void storePrice(pid).then((t) => { if (live) setStoreText(t); });
    return () => { live = false; };
  }, [ready, cur, pick]);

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
  // a coupon price belongs to one licence + currency; any change asks again
  const q = quote && quote.shown_minor === (c === "inr" ? price * 100 : price) ? quote : null;
  const applyCode = () => {
    const k = cleanCode(code);
    if (!COUPON_RE.test(k)) { setCodeErr("A coupon code is 4 to 20 letters or numbers."); return; }
    setQuoting(true); setCodeErr(null);
    quoteCoupon(p.id, pick, c, k).then(setQuote, (e) => { setQuote(null); setCodeErr(marketErrorText(e)); }).finally(() => setQuoting(false));
  };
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
            {/* phones (Owner 25 Dec, "pro eCommerce"): price + Buy right under the photo; it jumps to the licence box */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 lg:hidden">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{pick === "standard" ? "Standard licence" : "Extended licence"}</p>
                <p className="text-lg font-semibold tabular-nums">{q ? formatMinor(q.due_minor, c) : storeText ?? formatPrice(price, c)}</p>
              </div>
              <Button className="shrink-0 px-6" onClick={() => {
                const box = document.getElementById("mp-buy");
                box?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}>
                {buy.s === "done" ? "Download" : user && user.id === p.seller_id ? "Your photo" : "Buy"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Preview with watermark. You get the full photo, without the watermark, after you buy a licence.</p>
            <p className="text-xs"><Link to={`/marketplace/report?photo=${p.id}`} className="text-muted-foreground underline">Check a licence or report a problem with this photo</Link></p>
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

            <div id="mp-buy" className="-mt-4 scroll-mt-20" aria-hidden />
            <Panel className="space-y-3 p-4" as="section">
              <h2 className="font-semibold">Choose a licence</h2>
              {curs.length > 1 && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Pay in">
                  {curs.map((x) => <Chip key={x} on={c === x} onClick={() => { setCur(x); setQuote(null); }}>{CURRENCY_WORDS[x]}</Chip>)}
                </div>
              )}
              <div role="radiogroup" aria-label="Licence" className="space-y-2">
                {(["standard", "extended"] as const).map((l) => {
                  const on = pick === l;
                  return (
                    <button key={l} type="button" role="radio" aria-checked={on} onClick={() => { setPick(l); setQuote(null); }}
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
              {!user ? (
                <Button asChild className="w-full"><Link to="/login">Sign in to buy</Link></Button>
              ) : user.id === p.seller_id ? (
                <p className="text-sm text-muted-foreground">This is your photo.</p>
              ) : buy.s === "done" ? (
                <div className="space-y-2">
                  <Alert><AlertDescription>Paid. Your licence number is <strong className="font-mono">{buy.licenceNo ?? "being issued"}</strong>. You can download the full photo up to 5 times.</AlertDescription></Alert>
                  <Button className="w-full" disabled={dl} onClick={() => {
                    setDl(true);
                    downloadLicence(buy.orderId).catch((e) => setBuy({ s: "error", message: marketErrorText(e) })).finally(() => setDl(false));
                  }}>{dl ? <Loader2 className="animate-spin" /> : <Download />} Download the photo</Button>
                  <Button asChild variant="outline" className="w-full"><Link to={PURCHASES_PATH}>My purchases</Link></Button>
                </div>
              ) : appStore() !== null && !inAppReady() ? (
                <Alert><AlertDescription>Update the 50mm Retina World app from {isNativeIOSApp() ? "the App Store" : "Google Play"} to buy photos in the app.</AlertDescription></Alert>
              ) : (
                <>
                  {/* coupons are not offered in the iPhone app (Apple prices are fixed App Store products) */}
                  {!isNativeIOSApp() && (q ? (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
                      <span className="flex items-center gap-2"><Tag className="h-4 w-4 text-primary" aria-hidden />Coupon <strong className="font-mono">{q.code}</strong>: {q.pct}% off</span>
                      <Button variant="ghost" size="sm" aria-label="Remove coupon" onClick={() => { setQuote(null); setCode(""); }}><X /></Button>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); applyCode(); }}>
                        <Input value={code} onChange={(e) => { setCode(cleanCode(e.target.value)); setCodeErr(null); }} placeholder="Coupon code"
                          aria-label="Coupon code" maxLength={20} className="font-mono" autoComplete="off" />
                        <Button type="submit" variant="outline" disabled={quoting || !code}>{quoting && <Loader2 className="animate-spin" />} Apply</Button>
                      </form>
                      {codeErr && <p className="text-xs text-destructive" role="alert">{codeErr}</p>}
                    </div>
                  ))}
                  <Button className="w-full" disabled={buy.s === "starting" || buy.s === "confirming"} onClick={() => {
                    setBuy({ s: "starting" });
                    // inside the apps the store's own payment, never Razorpay (steps 6–7, SQL 8060)
                    (isNativeIOSApp() || inAppReady()
                      ? buyInApp(p.id, pick, c, q?.code ?? null, () => setBuy({ s: "confirming" }))
                      : buyLicence(p.id, pick, c, { email: user.email ?? undefined }, () => setBuy({ s: "confirming" }), q?.code))
                      .then((r) => setBuy(r.kind === "paid" ? { s: "done", orderId: r.orderId, licenceNo: r.licenceNo }
                        : r.kind === "waiting" ? { s: "waiting" } : { s: "idle" }))
                      .catch((e) => setBuy({ s: "error", message: marketErrorText(e) }));
                  }}>
                    {(buy.s === "starting" || buy.s === "confirming") && <Loader2 className="animate-spin" />}
                    {buy.s === "confirming" ? "Confirming your payment…" : `Buy for ${q ? formatMinor(q.due_minor, c) : storeText ?? formatPrice(price, c)}`}
                  </Button>
                  {buy.s === "waiting" && <Alert><AlertDescription>Your payment is still being confirmed. It will appear in <Link to={PURCHASES_PATH} className="text-primary underline">My purchases</Link> within a few minutes. You are never charged twice.</AlertDescription></Alert>}
                  {buy.s === "error" && <Alert variant="destructive"><AlertDescription>{buy.message}</AlertDescription></Alert>}
                  <p className="text-xs text-muted-foreground">{isNativeIOSApp() ? "Paid through the App Store." : inAppReady() ? "Paid through Google Play." : "Secure payment by Razorpay."} The photographer is paid for every licence.</p>
                </>
              )}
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
