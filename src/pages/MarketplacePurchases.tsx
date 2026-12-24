/**
 * /marketplace/purchases — My purchases (Photo Marketplace step 4, SQL 20261224_8040).
 * Every licence the member bought: licence number, what was paid, downloads left, and the download of the ORIGINAL
 * file (through /api/market/download — at most 5 per licence, each logged). A refunded licence cannot be downloaded.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Download, ImageOff, Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { downloadLicence, myPurchases, type Purchase } from "@/lib/marketplace/orders";
import { recoverInApp } from "@/lib/marketplace/storeBuy";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath } from "@/lib/marketplace/shop";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; rows: Purchase[] };

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function PurchaseRow({ p, onDone }: { p: Purchase; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const src = previewUrl(p.preview_key);
  const left = Math.max(p.download_limit - p.downloads, 0);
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
  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <div className="flex h-20 w-28 shrink-0 select-none items-center justify-center overflow-hidden rounded-md bg-muted" {...noSave}>
        {src ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover" /> : <ImageOff className="h-5 w-5 text-muted-foreground" aria-hidden />}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-medium">
          {p.photo_id && p.status !== "refunded" ? <Link to={photoShopPath(p.photo_id)} className="hover:underline">{p.title}</Link> : p.title}
        </p>
        {p.seller_id && <p className="truncate text-sm text-muted-foreground">by <MemberName userId={p.seller_id} name={p.seller_name} /></p>}
        <p className="text-sm text-muted-foreground">
          {p.licence === "standard" ? "Standard" : "Extended"} licence · {formatMinor(p.paid_minor, p.currency)} · {day(p.paid_at)}
        </p>
        <p className="font-mono text-xs text-muted-foreground">{p.licence_no}</p>
      </div>
      <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
        {p.status === "refunded"
          ? <Badge variant="destructive">Refunded</Badge>
          : <Button size="sm" disabled={busy || !p.can_download} onClick={() => void get()}>
              {busy ? <Loader2 className="animate-spin" /> : <Download />} Download
            </Button>}
        {p.status !== "refunded" && <span className="text-xs text-muted-foreground">{left} of {p.download_limit} downloads left</span>}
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

  if (!authLoading && !user) return <Navigate to="/login" replace />;
  return (
    <main className="min-h-screen bg-background">
      <PageSEO title="My purchases — Photo Marketplace" description="Photo licences you bought on 50mm Retina World." noindex />
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-12 pt-5 md:py-10">
        <PageHeader back={{ label: "Photo Marketplace", to: "/marketplace" }} title="My purchases"
          subtitle="Every photo licence you bought. Download the full photo up to 5 times per licence; keep the licence number." />
        {load.state === "loading" && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {load.state === "error" && <Alert variant="destructive"><AlertDescription>{load.message}</AlertDescription></Alert>}
        {load.state === "ready" && (load.rows.length === 0 ? (
          <Panel className="p-6 text-center" as="section">
            <p className="text-sm text-muted-foreground">You have not bought a photo licence yet.</p>
            <Button asChild variant="outline" className="mt-3"><Link to="/marketplace">Browse the marketplace</Link></Button>
          </Panel>
        ) : (
          <Panel className="p-0" as="section">
            <ul className="divide-y divide-border">
              {load.rows.map((p) => <PurchaseRow key={p.id} p={p} onDone={() => void refresh()} />)}
            </ul>
          </Panel>
        ))}
      </div>
    </main>
  );
}
