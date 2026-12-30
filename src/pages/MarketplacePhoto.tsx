/**
 * /marketplace/photo/:id — one photo in the Photo Marketplace (step 3, SQL 20261224_8020; design v2, Owner 25 Dec 2026).
 *
 * The large WATERMARKED preview, title, photographer, both licences with their prices, and the facts a buyer needs
 * (pixel size, file type and size, releases). Buying (step 4, SQL 8040): mp-checkout makes the order — the DATABASE
 * reads the price — Razorpay takes the payment, mp-confirm reads it back from Razorpay and issues the licence.
 * In the apps (steps 6–7, SQL 8060) the store takes the payment instead (lib/marketplace/storeBuy.ts); the iPhone
 * app file holds no other way to pay (isNativeIOSApp() is folded to true there: scripts/ios-no-payments.mjs).
 * Nothing on this page decides a price or an amount.
 *
 * Layout: wide screens — photo on the left, a "buy dock" that sticks on the right. Phones — the photo edge to edge,
 * then title + photographer and the licence choice; a buy bar sticks above the app's bottom bar until the licence
 * box itself is on screen, and its licence part opens the licence choice as a bottom sheet.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Check, ChevronDown, ChevronRight, Download, ImageOff, Loader2, ShieldCheck, ShoppingBag, Star } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import MemberName from "@/components/MemberName";
import PageSEO from "@/components/PageSEO";
import PresenceAvatar from "@/components/PresenceAvatar";
import NotFound from "@/pages/NotFound";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cleanCode, COUPON_RE, quoteCoupon, type Quote } from "@/lib/marketplace/coupons";
import { CouponBox } from "@/components/marketplace/CouponBox";
import { MP_THEME, ShopClosed, ShopGallery } from "@/components/marketplace/ShopParts";
import { useShop } from "@/components/marketplace/ShopFrame";
import { ShopStrip } from "@/components/marketplace/ShopResults";
import { SignInLink } from "@/components/marketplace/SignIn";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { BOUGHT_PATH, downloadLicence } from "@/lib/marketplace/orders";
import { SoldOutBox } from "@/components/marketplace/SoldOutBox";
import { buyLicence, buyMany } from "@/lib/marketplace/webBuy";
import { BuyRow } from "@/components/marketplace/CartButton";
import { MorePhotos } from "@/components/marketplace/MorePhotos";
import { photosWord, useCartStore, withCoupon } from "@/lib/marketplace/cart";
import { appStore, buyInApp, inAppReady, storePrice, storeProductId } from "@/lib/marketplace/storeBuy";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { CURRENCY_WORDS, currenciesOf, formatMinor, formatPrice, licencePrice, priceToMinor, type Currency } from "@/lib/marketplace/money";
import { previewUrl } from "@/lib/marketplace/photos";
import { countView } from "@/lib/marketplace/sellPage";
import { LoveButton } from "@/components/marketplace/LoveButton";
import { FullLicence, PhotoNumber, PreviewViewer, ShareButton, ZoomHint } from "@/components/marketplace/PhotoExtras";
import {
  defaultCurrency, figuresNote, figureText, fileSize, megapixels, noSave, sellerShopPath, ShopClosedError, shopPhoto, shopPhotos, shopSimilar,
  type ShopPhoto, type ShopPhotoDetail, useFigures, useShopNoindex } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

type Licence = "standard" | "extended";
type Buy = { s: "idle" } | { s: "starting" } | { s: "confirming" } | { s: "done"; orderId: string; licenceNo: string | null }
  | { s: "many"; sold: number; back: number } | { s: "waiting" } | { s: "error"; message: string };
type Load = { state: "loading" } | { state: "closed" } | { state: "missing" } | { state: "error"; message: string }
  | { state: "ready"; p: ShopPhotoDetail };

const OTHER: Record<Licence, Licence> = { standard: "extended", extended: "standard" };

/** The two licences, each with its line and price: a radio group (arrow keys switch, one tab stop). */
function LicenceSwitch({ p, c, pick, onPick }: { p: ShopPhotoDetail; c: Currency; pick: Licence; onPick: (l: Licence) => void }) {
  const { page: { lic } } = useShop();
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = OTHER[pick];
    onPick(next);
    e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-licence="${next}"]`)?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Licence" className="lics">
      {(["standard", "extended"] as const).map((l) => {
        const on = pick === l, w = lic[l === "standard" ? "std" : "ext"];
        return (
          <button key={l} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-licence={l} onKeyDown={onKey} onClick={() => onPick(l)} className={on ? "now" : undefined}>
            <span><b>{w.name}</b><small>{w.line}</small></span><em>{formatPrice(licencePrice(p, c, l) ?? 0, c)}</em>
          </button>
        );
      })}
    </div>
  );
}

function LicencePoints({ pick }: { pick: Licence }) {
  const { page: { lic } } = useShop();
  const w = lic[pick === "standard" ? "std" : "ext"];
  return <ul aria-label={`${w.name} licence covers`}>{w.yes.map((pt, i) => <li key={i}><Check className="ic" size={18} aria-hidden />{pt}</li>)}</ul>;
}

function CurrencyPick({ curs, c, onPick }: { curs: Currency[]; c: Currency; onPick: (x: Currency) => void }) {
  if (curs.length < 2) return null;
  return (
    <div className="cur" role="group" aria-label="Pay in">
      {curs.map((x) => <button key={x} type="button" aria-pressed={c === x} className={c === x ? "now" : undefined} onClick={() => onPick(x)}>{CURRENCY_WORDS[x]}</button>)}
    </div>
  );
}

function PhotoLoading() {
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")} aria-busy="true">
      <span className="sr-only" role="status">Loading</span>
      <div className="mx-auto w-full max-w-7xl md:px-6 md:pt-6">
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-10">
          <Skeleton className="aspect-[4/3] w-full rounded-md motion-reduce:animate-none md:rounded-3xl" />
          <div className="space-y-4 px-4 pt-5 md:px-0 lg:pt-0">
            <Skeleton className="h-7 w-3/4 rounded-full motion-reduce:animate-none" />
            <Skeleton className="h-10 w-1/2 rounded-full motion-reduce:animate-none" />
            <Skeleton className="h-16 w-full rounded-xl motion-reduce:animate-none" />
            <Skeleton className="h-11 w-full rounded-md motion-reduce:animate-none" />
          </div>
        </div>
      </div>
    </main>
  );
}

export default function MarketplacePhoto() {
  const noindex = useShopNoindex();
  const { page, may, ready: shopReady, figureWords } = useShop();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [pick, setPick] = useState<Licence>("standard");
  const [cur, setCur] = useState<Currency | null>(null);
  const [buy, setBuy] = useState<Buy>({ s: "idle" });
  const [dl, setDl] = useState(false);
  const [coupon, setCoupon] = useState<Pick<Quote, "code" | "pct"> | null>(null);
  const [extra, setExtra] = useState<string[]>([]); // photos added for one payment with this one
  const [cannot, setCannot] = useState<string[]>([]);
  const [quoting, setQuoting] = useState(false);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const { user } = useAuth();
  const cart = useCartStore();
  const [more, setMore] = useState<ShopPhoto[]>([]);
  const [similar, setSimilar] = useState<ShopPhoto[]>([]);
  const [storeText, setStoreText] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [boughtIt, setBoughtIt] = useState(false); // a sold out photo that this member bought
  const [big, setBig] = useState(false); // the preview as large as the screen (work 39)
  const closeBig = useCallback(() => setBig(false), []);
  const [dockSeen, setDockSeen] = useState(false);
  const dock = useRef<HTMLElement>(null);
  const buyBox = useRef<HTMLDivElement>(null);
  const onScreen = useMemo(() => (load.state === "ready" ? [load.p] : []), [load]);
  const figures = useFigures(onScreen);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    setPick("standard");
    setCur(null);
    setBuy({ s: "idle" });
    setCoupon(null);
    setExtra([]);
    setCannot([]);
    setCodeErr(null);
    setBig(false);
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

  // item 23: one view of this photo (once a day from this browser; never the photographer, nor an admin: SQL 8340)
  useEffect(() => {
    if (sellerId && sellerId !== user?.id) void countView(id).catch(() => undefined);
  }, [sellerId, id, user?.id]);

  // photos by others with the same tags, colours or shape (extra: a failure only hides the row)
  useEffect(() => {
    let live = true;
    setSimilar([]);
    if (sellerId) shopSimilar(id).then((r) => { if (live) setSimilar(r); }).catch(() => undefined);
    return () => { live = false; };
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

  // phones: the buy bar steps aside while the licence box's own Buy button is on screen
  useEffect(() => {
    const el = buyBox.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setDockSeen(e.isIntersecting), { threshold: 0.6, rootMargin: "0px 0px -120px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ready]);

  if (load.state === "loading") return <PhotoLoading />;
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
  // this photo, and the photos of the same photographer that were added for one payment
  const minorOf = (x: ShopPhoto) => { const v = licencePrice(x, c, pick); return v === null ? null : priceToMinor(v, c); };
  const each = priceToMinor(price, c);
  const others = more.filter((x) => minorOf(x) !== null && !cannot.includes(x.id)).sort((a, b) => minorOf(a)! - minorOf(b)!);
  const added = others.filter((x) => extra.includes(x.id));
  const prices = [each, ...added.map((x) => minorOf(x)!)];
  const base = prices.reduce((a, b) => a + b, 0);
  const withPct = (pct: number) => withCoupon(prices, pct, c);
  const wants = coupon && withPct(coupon.pct).need > 1 ? coupon : null;
  const used = coupon && !wants ? coupon : null;
  const due = used ? withPct(used.pct).due : base;
  const applyCode = (code: string, inCur: Currency = c) => {
    const k = cleanCode(code);
    if (!COUPON_RE.test(k)) { setCodeErr("A coupon code is 4 to 20 letters or numbers."); return; }
    setQuoting(true); setCodeErr(null);
    quoteCoupon(p.id, pick, inCur, k).then((q) => setCoupon({ code: q.code, pct: q.pct }), (e) => { setCoupon(null); setCodeErr(marketErrorText(e)); }).finally(() => setQuoting(false));
  };
  const priceWords = curs.map((x) => `${page.lic.std.name} licence ${formatPrice(licencePrice(p, x, "standard")!, x)}, ${page.lic.ext.name} ${formatPrice(licencePrice(p, x, "extended")!, x)}`).join("; ");
  const mp = megapixels(p.width, p.height);
  const ratio = p.preview_w && p.preview_h ? `${p.preview_w} / ${p.preview_h}` : "4 / 3";
  const priceText = used || added.length ? formatMinor(due, c) : storeText ?? formatPrice(price, c);
  const choose = (l: Licence) => { setPick(l); setCodeErr(null); };
  // the share of 50mm differs between ₹ and $, so a coupon is asked about again
  const chooseCur = (x: Currency) => { setCur(x); setExtra([]); if (coupon) applyCode(coupon.code, x); };
  const own = !!user && user.id === p.seller_id;
  // Sold out (SQL 20261230_8380): nobody can buy it; its buyer finds the download in place of the licences
  const soldOut = p.card?.sold_out === true && buy.s !== "done" && buy.s !== "many";
  const fig = figures[p.id];
  const soldFigure = fig?.reported_sold ?? null;
  const licName = page.lic[pick === "standard" ? "std" : "ext"].name;
  const needsUpdate = appStore() !== null && !inAppReady();
  const busy = buy.s === "starting" || buy.s === "confirming";

  const startBuy = () => {
    if (!user) return;
    setBuy({ s: "starting" });
    if (added.length) {
      buyMany([p, ...added].map((x) => ({ photo: x.id, licence: pick })), c, used?.code ?? null, due, { email: user.email ?? undefined }, () => setBuy({ s: "confirming" }))
        .then((r) => { void cart.refresh(); setBuy(r.kind === "paid" ? { s: "many", sold: r.sold, back: r.back } : r.kind === "waiting" ? { s: "waiting" } : { s: "idle" }); })
        .catch((e) => setBuy({ s: "error", message: marketErrorText(e) }));
      return;
    }
    // inside the apps the store's own payment, never Razorpay (steps 6–7, SQL 8060)
    (isNativeIOSApp() || inAppReady()
      ? buyInApp(p.id, pick, c, used?.code ?? null, () => setBuy({ s: "confirming" }))
      : buyLicence(p.id, pick, c, { email: user.email ?? undefined }, () => setBuy({ s: "confirming" }), used?.code))
      .then((r) => { void cart.refresh(); setBuy(r.kind === "paid" ? { s: "done", orderId: r.orderId, licenceNo: r.licenceNo }
        : r.kind === "waiting" ? { s: "waiting" } : { s: "idle" }); })
      .catch((e) => setBuy({ s: "error", message: marketErrorText(e) }));
  };
  const startDownload = (orderId: string) => {
    setDl(true);
    downloadLicence(orderId).catch((e) => setBuy({ s: "error", message: marketErrorText(e) })).finally(() => setDl(false));
  };
  const toDock = () => dock.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  // the photographer: the whole row leads to their photos (design 28 Dec)
  const sellerRow = (
    <Link to={sellerShopPath(p)} className="who">
      <PresenceAvatar src={p.seller_avatar} name={p.seller_name} userId={p.seller_id} size={44} showDot={false} showRing={false} />
      <span className="min-w-0"><b className="block truncate"><MemberName userId={p.seller_id} name={p.seller_name} /></b><small>Photographer</small></span>
    </Link>
  );

  // Owner 26 Dec: NO buying inside the apps (Google / Apple require their own payment for digital items).
  // The apps show the photo, prices and licences; no Buy button, no coupon, no link out to pay.
  const inApp = appStore() !== null || isNativeIOSApp();
  const closedToBuyers = shopReady && !may.buy && (!!user || page.who.buy === "off");
  // the admin's line under Buy (work 78): "Price includes GST." / "Price without GST." / none. Only where buying is offered.
  const taxLine = page.words.tax.trim() ? <p className="mpk-tax">{page.words.tax}</p> : null;
  const couponBox = (
    <CouponBox key={p.id} photoId={p.id} currency={c} shown={base} each={formatPrice(price, c)} withPct={withPct} used={used} busy={quoting} error={codeErr} guest={!user}
      onApply={applyCode} onRemove={() => { setCoupon(null); setExtra([]); setCodeErr(null); }} onTyped={() => setCodeErr(null)} />
  );
  const buyArea = closedToBuyers && buy.s !== "done" && buy.s !== "many" ? (
    <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">Buying is closed right now.</p>
  ) : inApp ? (
    <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground" data-mp-no-app-buy="">Buying photo licences is not available in the app.</p>
  ) : !user ? (
    <div className="space-y-3">{couponBox}<BuyRow photoId={p.id} licence={pick} guest><SignInLink className="bb">Sign in to buy</SignInLink></BuyRow>{taxLine}</div>
  ) : own ? (
    <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">This is your photo.</p>
  ) : buy.s === "done" ? (
    <div className="space-y-2">
      <Alert><AlertDescription>{page.words.thanks} Your licence number is <strong className="font-bold">{buy.licenceNo ?? "being issued"}</strong>. You can download the full photo up to 5 times.</AlertDescription></Alert>
      <Button size="lg" className="w-full" disabled={dl} onClick={() => startDownload(buy.orderId)}>
        {dl ? <Loader2 className="animate-spin" /> : <Download />} Download the photo
      </Button>
      <Button asChild variant="secondary" className="w-full"><Link to={BOUGHT_PATH}>My purchases</Link></Button>
    </div>
  ) : buy.s === "many" ? (
    <div className="space-y-2">
      <Alert><AlertDescription>{page.words.thanks} {photosWord(buy.sold)}, each with its own licence number.{buy.back > 0 && ` A photo went off sale while you paid: ${formatMinor(buy.back, c)} goes back to you.`}</AlertDescription></Alert>
      <Button asChild size="lg" className="w-full"><Link to={BOUGHT_PATH}>Open my purchases</Link></Button>
    </div>
  ) : needsUpdate ? (
    <Alert><AlertDescription>Update the 50mm Retina World app from {isNativeIOSApp() ? "the App Store" : "Google Play"} to buy photos in the app.</AlertDescription></Alert>
  ) : (
    <div className="space-y-3">
      {/* coupons are not offered in the iPhone app (Apple prices are fixed App Store products) */}
      {!isNativeIOSApp() && couponBox}
      <MorePhotos code={wants?.code ?? null} missing={wants ? withPct(wants.pct).need - prices.length : 0} each={formatPrice(price, c)} licence={pick} currency={c}
        picks={others.slice(0, Math.max(3, Math.ceil(((wants ? withPct(wants.pct).need - 1 : added.length) || 1) / 3) * 3))} chosen={added.map((x) => x.id)}
        onToggle={(x) => setExtra((l) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]))}
        onCannot={(ids) => { setCannot((l) => [...l, ...ids]); setExtra((l) => l.filter((y) => !ids.includes(y))); }} />
      <BuyRow photoId={p.id} licence={pick}>
        <button type="button" className="bb" disabled={busy} onClick={startBuy}>
          {busy && <Loader2 className="animate-spin" size={18} aria-hidden />}
          {buy.s === "confirming" ? "Confirming your payment…"
            : <span>{added.length ? `Buy ${photosWord(prices.length)}` : page.words.buy} · {used && <><s>{formatMinor(base, c)}</s>{" "}</>}{priceText}</span>}
        </button>
      </BuyRow>
      {taxLine}
      {buy.s === "waiting" && <Alert><AlertDescription>Your payment is still being confirmed. It will appear in <Link to={BOUGHT_PATH} className="text-primary underline">My purchases</Link> within a few minutes. You are never charged twice.</AlertDescription></Alert>}
      {buy.s === "error" && <Alert variant="destructive"><AlertDescription>{buy.message}</AlertDescription></Alert>}
      <p className="flex gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
        <span>{isNativeIOSApp() ? "Paid through the App Store." : inAppReady() ? "Paid through Google Play." : "Secure payment by Razorpay."} The photographer is paid for every licence.</span>
      </p>
    </div>
  );

  const noBar = inApp || closedToBuyers || soldOut;
  // the phone bar's main button: the same actions as the licence box
  const barAction = !user ? (
    <SignInLink className="bb bar">Sign in to buy</SignInLink>
  ) : own ? (
    <Button disabled variant="secondary" className="h-11 shrink-0 rounded-full px-5">Your photo</Button>
  ) : buy.s === "done" ? (
    <Button className="h-11 shrink-0 rounded-full px-5" disabled={dl} onClick={() => startDownload(buy.orderId)}>
      {dl ? <Loader2 className="animate-spin" /> : <Download />} Download
    </Button>
  ) : buy.s === "many" ? (
    <Button asChild className="h-11 shrink-0 rounded-full px-5"><Link to={BOUGHT_PATH}>My purchases</Link></Button>
  ) : needsUpdate ? (
    <Button className="h-11 shrink-0 rounded-full px-5" onClick={toDock}>Buy</Button>
  ) : (
    <button type="button" className="bb bar" disabled={busy} onClick={startBuy}>
      {busy && <Loader2 className="animate-spin" size={18} aria-hidden />}{buy.s === "confirming" ? "Confirming…" : "Buy"}
    </button>
  );

  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title={`${p.title} — photo licence`} description={`${p.title} by ${p.seller_name ?? "a 50mm Retina World photographer"}. ${soldOut ? "Sold out" : priceWords}.`} noindex={noindex} />
      <div className="mps"><ShopStrip back="Back" onBack={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/marketplace"))} /></div>
      <div className="mps pb-12">
        {/* design 28 Dec: the photo on a quiet stage at its own shape; beside it (under it on narrow screens) title, photographer, licences, Buy */}
        <div className="one">
          <div className="min-w-0">
            <div className="stage select-none" {...noSave}>
              {src ? (
                // a click or a tap opens the watermarked preview as large as the screen, with zoom (work 39)
                <button type="button" className="mpk-open" style={{ "--r": ratio.replace(" / ", "/") } as CSSProperties} onClick={() => setBig(true)} aria-label={`${p.title}: open full screen`}>
                  <OptimizedImage src={src} alt={p.title} loading="eager" fetchPriority="high" className="h-full w-full object-contain" />
                  {/* on top of the mark that is burned into the preview file: a stronger one, when an admin chose it */}
                  {page.card.mark !== "Light" && <span aria-hidden className={cn("wm", page.card.mark)}>50mm Retina World</span>}
                  {soldOut && !boughtIt && <span className="mpk-out">Sold out</span>}
                  <ZoomHint />
                </button>
              ) : (
                <div style={{ "--r": ratio.replace(" / ", "/") } as CSSProperties}>
                  <span className="flex h-full items-center justify-center"><ImageOff className="h-8 w-8 text-muted-foreground" aria-hidden /></span>
                </div>
              )}
            </div>
            {big && src && <PreviewViewer src={src} alt={p.title} mark={page.card.mark !== "Light" ? page.card.mark : null} onClose={closeBig} />}
            <p className="mt-2 text-xs text-muted-foreground">Preview with watermark. You get the full photo, without the watermark, after you buy a licence.</p>
          </div>

          <aside className="min-w-0 self-start min-[1121px]:sticky min-[1121px]:top-[calc(var(--safe-top)+var(--frame-top)+1.5rem)] min-[1121px]:row-span-2">
            <h1>{p.title}</h1>
            {sellerRow}
            <div className="marks">
              {page.card.hearts && (user ? may.hearts : page.who.hearts !== "off") && <LoveButton id={p.id} loved={p.loved} score={fig?.score} big />}
              <ShareButton id={p.id} title={p.title} />
              {page.card.sold && <span data-mp-sold=""><ShoppingBag size={17} aria-hidden />{soldFigure === null ? <span className="sr-only">Sold: no number given</span> : figureText(figureWords, "sold", soldFigure)}</span>}
              {p.choice && <span><Star size={17} aria-hidden />Editor's choice</span>}
            </div>
            {((page.card.hearts && fig?.score != null) || (page.card.sold && soldFigure !== null)) && <p className="-mt-2 mb-4 text-xs text-muted-foreground" data-mp-figures-note="">{figuresNote(page)}</p>}

            {soldOut ? <SoldOutBox photoId={p.id} similar={similar.length > 0} onMine={setBoughtIt} /> : <section ref={dock} id="mp-buy" aria-label="Choose a licence" className="scroll-mt-24">
              <CurrencyPick curs={curs} c={c} onPick={chooseCur} />
              <LicenceSwitch p={p} c={c} pick={pick} onPick={choose} />
              <FullLicence pick={pick === "standard" ? "std" : "ext"} />
              <div ref={buyBox} className="mt-1">{buyArea}</div>
              <LicencePoints pick={pick} />
            </section>}
            {p.tags.length > 0 && (
              <div className="tags" aria-label="Tags">
                {p.tags.map((t) => <Link key={t} to={`/marketplace?tag=${encodeURIComponent(t)}`}>{t}</Link>)}
              </div>
            )}
          </aside>

          {/* the description and the file facts */}
          <div className="min-w-0 space-y-6">
            {p.description && <p className="max-w-prose whitespace-pre-line text-sm leading-relaxed">{p.description}</p>}
            <section aria-labelledby="mp-file-h">
              <h2 id="mp-file-h" className="mb-3 text-sm font-semibold">About this file</h2>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-sm sm:grid-cols-4">
                <PhotoNumber id={p.id} />
                {p.width && p.height && (
                  <div className="bg-background p-3">
                    <dt className="text-xs text-muted-foreground">Size</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">{p.width.toLocaleString("en-IN")} × {p.height.toLocaleString("en-IN")} px{mp ? <span className="block text-xs font-normal text-muted-foreground">{mp}</span> : null}</dd>
                  </div>
                )}
                <div className="bg-background p-3">
                  <dt className="text-xs text-muted-foreground">File</dt>
                  <dd className="mt-0.5 font-medium">{p.file_type}<span className="block text-xs font-normal text-muted-foreground">{fileSize(p.file_bytes)}</span></dd>
                </div>
                <div className="bg-background p-3">
                  <dt className="text-xs text-muted-foreground">Model release</dt>
                  <dd className="mt-0.5 font-medium">{p.model_release ? "Yes" : "No"}</dd>
                </div>
                <div className="bg-background p-3">
                  <dt className="text-xs text-muted-foreground">Property release</dt>
                  <dd className="mt-0.5 font-medium">{p.property_release ? "Yes" : "No"}</dd>
                </div>
              </dl>
              <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
                <span>Checked by our team. The photographer confirmed they own all rights. Copying or removing the watermark breaks Indian copyright law.</span>
              </p>
              <p className="mt-1 text-xs"><Link to={`/marketplace/report?photo=${p.id}`} className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-2 hover:text-foreground">Check a licence or report a problem with this photo</Link></p>
            </section>
          </div>
        </div>

        {similar.length > 0 && (
          <section className="sec" aria-labelledby="mp-sim-h">
            <header><h2 id="mp-sim-h">Similar photos</h2></header>
            <ShopGallery rows={similar} />
          </section>
        )}

        {more.length > 0 && (
          <section className="sec" aria-labelledby="mp-more-h">
            <header>
              <h2 id="mp-more-h" className="min-w-0">More from <MemberName userId={p.seller_id} name={p.seller_name ?? "this photographer"} /></h2>
              <Link to={sellerShopPath(p)} className="all" aria-label="See all photos by this photographer">See all <ChevronRight size={18} aria-hidden /></Link>
            </header>
            <ShopGallery rows={more} showSeller={false} />
          </section>
        )}

        {/* room so the last lines are not hidden under the phone buy bar */}
        {!noBar && <div className="h-20 min-[1121px]:hidden" aria-hidden />}
      </div>

      {/* phones: the buy bar, just above the app's bottom bar (never inside the apps: no buying there) */}
      {!noBar && <div
        className={cn(
          "mp-glass fixed inset-x-0 bottom-[var(--frame-bottom,0px)] z-40 border-t border-border transition-[opacity,transform,visibility] duration-200 motion-reduce:transition-none min-[1121px]:hidden",
          dockSeen && "invisible translate-y-2 opacity-0",
        )}
        data-mp-buybar=""
      >
        <div className="mps mpsbar mx-auto flex max-w-2xl items-center gap-3 px-4 py-2">
          <button type="button" onClick={() => setSheet(true)}
            className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${licName} licence, ${priceText}. Change licence`}>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">{licName} licence <ChevronDown className="h-3.5 w-3.5" aria-hidden /></span>
            <span className="mp-display text-xl">{priceText}</span>
          </button>
          {barAction}
        </div>
      </div>}

      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="bottom" className={cn(MP_THEME, "max-h-[85dvh] overflow-y-auto rounded-t-2xl px-4 pb-[calc(1.25rem+var(--safe-bottom))] pt-5")}>
          <SheetHeader className="text-left">
            <SheetTitle>Choose a licence</SheetTitle>
            <SheetDescription>Both licences give you the full photo without the watermark.</SheetDescription>
          </SheetHeader>
          <div className="mps mt-4 space-y-4">
            <CurrencyPick curs={curs} c={c} onPick={chooseCur} />
            <LicenceSwitch p={p} c={c} pick={pick} onPick={choose} />
            <LicencePoints pick={pick} />
            <Button size="lg" className="w-full" onClick={() => setSheet(false)}>Done</Button>
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
