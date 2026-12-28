/**
 * /marketplace/purchases — My purchases (Photo Marketplace step 4, SQL 20261224_8040; design v2).
 * Every licence the member bought: licence number, what was paid, downloads left, and the download of the ORIGINAL
 * file (through /api/market/download — at most 5 per licence, each logged). A refunded licence cannot be downloaded.
 */
import "@/styles/marketplace.css";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Copy, Download, ImageOff, Loader2, ShoppingBag } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MP_THEME, ShopEmpty, StateDot } from "@/components/marketplace/ShopParts";
import { SignInRedirect } from "@/components/marketplace/SignIn";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { downloadLicence, myPurchases, type Purchase } from "@/lib/marketplace/orders";
import { recoverInApp } from "@/lib/marketplace/storeBuy";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; rows: Purchase[] };

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Downloads left as a row of small steps (one per allowed download). */
function DownloadMeter({ left, limit }: { left: number; limit: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex gap-1" aria-hidden>
        {Array.from({ length: limit }, (_, i) => (
          <span key={i} className={cn("h-1.5 w-5 rounded-full", i < left ? "bg-primary" : "bg-muted")} />
        ))}
      </div>
      <span className="text-xs text-muted-foreground">{left} of {limit} downloads left</span>
    </div>
  );
}

function PurchaseRow({ p, onDone }: { p: Purchase; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const src = previewUrl(p.preview_key);
  const left = Math.max(p.download_limit - p.downloads, 0);
  const refunded = p.status === "refunded";
  const get = async () => {
    setBusy(true);
    try {
      await downloadLicence(p.id);
      toast({ title: "Download started", description: `${left - 1} of ${p.download_limit} downloads left for this licence.` });
      onDone();
    } catch (e) {
      toast({ title: "Download did not start", description: marketErrorText(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  const copy = () => {
    void navigator.clipboard?.writeText(p.licence_no).then(
      () => toast({ title: "Licence number copied" }),
      () => toast({ title: "Could not copy", description: p.licence_no }),
    );
  };
  const thumb = (
    <div className="mp-edge h-20 w-20 shrink-0 select-none overflow-hidden rounded-xl bg-muted sm:h-24 sm:w-24" {...noSave}>
      {src ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><ImageOff className="h-5 w-5 text-muted-foreground" aria-hidden /></div>}
    </div>
  );
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 py-5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      {p.photo_id && !refunded ? <Link to={photoShopPath(p.photo_id)} aria-label={p.title} className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{thumb}</Link> : thumb}
      <div className="min-w-0 space-y-1.5">
        <p className="truncate text-base font-semibold leading-tight">
          {p.photo_id && !refunded ? <Link to={photoShopPath(p.photo_id)} className="hover:underline">{p.title}</Link> : p.title}
        </p>
        {p.seller_id && <p className="truncate text-sm text-muted-foreground">by <MemberName userId={p.seller_id} name={p.seller_name} /></p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="rounded-full bg-secondary px-2 py-0.5 font-semibold text-secondary-foreground">{p.licence_words?.name ?? (p.licence === "standard" ? "Standard" : "Extended")} licence</span>
          <span className="font-semibold tabular-nums text-foreground">{formatMinor(p.paid_minor, p.currency)}</span>
          <span>{day(p.paid_at)}</span>
        </div>
        <div className="flex items-center gap-1">
          <code className="truncate font-mono text-xs text-muted-foreground">{p.licence_no}</code>
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" aria-label="Copy licence number" onClick={copy}><Copy /></Button>
        </div>
        {!!p.licence_words?.yes?.length && (
          <details className="text-sm text-muted-foreground"><summary className="cursor-pointer">What this licence allows</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{p.licence_words.yes.map((t) => <li key={t}>{t}</li>)}</ul></details>
        )}
      </div>
      <div className="col-span-2 flex flex-col gap-2 sm:col-span-1 sm:items-end">
        {refunded ? (
          <StateDot tone="bad" className="self-start bg-transparent px-0">Refunded</StateDot>
        ) : (
          <>
            <Button className="h-11 w-full rounded-full px-6 sm:w-auto" disabled={busy || !p.can_download} onClick={() => void get()}>
              {busy ? <Loader2 className="animate-spin" /> : <Download />} Download
            </Button>
            <DownloadMeter left={left} limit={p.download_limit} />
          </>
        )}
      </div>
    </li>
  );
}

export default function MarketplacePurchases() {
  const { user, loading: authLoading } = useAuth();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      setLoad({ state: "ready", rows: await myPurchases() });
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    }
  }, [user]);
  useEffect(() => { void refresh(); }, [refresh]);
  // in the apps: a store purchase the app could not hand over before (closed, offline) is handed over now
  useEffect(() => {
    if (!user) return;
    void recoverInApp().then((n) => { if (n > 0) void refresh(); });
  }, [user, refresh]);

  if (!authLoading && !user) return <SignInRedirect />;
  const count = load.state === "ready" ? load.rows.length : null;
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title="My purchases — Photo Marketplace" description="Photo licences you bought on 50mm Retina World." noindex />
      <div className="mx-auto w-full max-w-3xl px-4 pb-16 md:px-6">
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link>
          </Button>
        </div>
        <header className="pb-4 pt-1 md:pb-6">
          <h1 className="mp-display text-[2rem] md:text-5xl">My purchases</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {count ? <><strong className="font-semibold text-foreground">{count === 1 ? "1 licence" : `${count} licences`}</strong>. </> : null}
            Download the full photo up to 5 times per licence, and keep the licence number.
          </p>
        </header>

        {load.state === "loading" && (
          <ul className="divide-y divide-border border-t border-border" aria-busy="true">
            <li className="sr-only" role="status">Loading</li>
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex gap-4 py-5">
                <Skeleton className="h-20 w-20 rounded-xl motion-reduce:animate-none sm:h-24 sm:w-24" />
                <div className="flex-1 space-y-2 pt-1">
                  <Skeleton className="h-4 w-2/3 rounded-full motion-reduce:animate-none" />
                  <Skeleton className="h-3 w-1/3 rounded-full motion-reduce:animate-none" />
                  <Skeleton className="h-3 w-1/2 rounded-full motion-reduce:animate-none" />
                </div>
              </li>
            ))}
          </ul>
        )}
        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
        {load.state === "ready" && (load.rows.length === 0 ? (
          <ShopEmpty icon={<ShoppingBag />} title="No purchases yet"
            action={<Button asChild className="h-11 rounded-full px-6"><Link to="/marketplace">Browse the marketplace</Link></Button>}>
            Photo licences you buy show here, ready to download.
          </ShopEmpty>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {load.rows.map((p) => <PurchaseRow key={p.id} p={p} onDone={() => void refresh()} />)}
          </ul>
        ))}
      </div>
    </main>
  );
}
