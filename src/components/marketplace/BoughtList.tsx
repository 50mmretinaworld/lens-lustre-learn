/**
 * My purchases, the part "Bought" (Photo Marketplace step 4, SQL 20261224_8040).
 * Every licence the member bought: licence number, what was paid, downloads left, and the download of the ORIGINAL
 * file (through /api/market/download, 5 per licence, each logged; more when our team gives them). With each: the receipt
 * and the licence as PDF, and "Help" (Owner, 29 Dec 2026; SQL 20261229_8330). A refunded licence cannot be downloaded.
 */
import "@/styles/mp-L.css";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Copy, ImageOff, Loader2, ShoppingBag } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PurchaseHelp } from "@/components/marketplace/PurchaseHelp";
import { ShopEmpty, StateDot } from "@/components/marketplace/ShopParts";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { askHelp, downloadLicence, myPurchases, orderPath, type Purchase } from "@/lib/marketplace/orders";
import { openLicence, openReceipt } from "@/lib/marketplace/receipt";
import { recoverInApp } from "@/lib/marketplace/storeBuy";
import { previewUrl } from "@/lib/marketplace/photos";
import { noSave, photoShopPath } from "@/lib/marketplace/shop";
import { publicUrl } from "@/lib/publicUrl";
import { finishOpenPayments } from "@/lib/marketplace/webBuy";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; rows: Purchase[] };

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Why a bought photo is not for sale now (drawing "Sold photos: what changes", part 6). The download stays. */
const STAYS: Partial<Record<NonNullable<Purchase["shop"]>, string>> = {
  sold_out: "Sold out in the shop. Your download stays.",
  gone: "Not in the shop any more. Your download stays.",
  left: "The photographer closed their account. Your download stays.",
};

/** `alone`: the page of this one photo, so it has no "Copy my link". */
function PurchaseRow({ p, onDone, alone = false }: { p: Purchase; onDone: () => void; alone?: boolean }) {
  const [busy, setBusy] = useState<"" | "file" | "receipt" | "licence" | "more">("");
  const [help, setHelp] = useState(false);
  const src = previewUrl(p.preview_key);
  const left = Math.max(p.download_limit - p.downloads, 0);
  const refunded = p.status === "refunded";
  const usedUp = !refunded && left === 0;
  const run = (what: typeof busy, title: string, act: () => Promise<void>) => async () => {
    setBusy(what);
    try { await act(); } catch (e) { toast({ title, description: marketErrorText(e), variant: "destructive" }); } finally { setBusy(""); }
  };
  const get = run("file", "Download did not start", async () => {
    await downloadLicence(p.id);
    toast({ title: "Download started", description: `${left - 1} of ${p.download_limit} downloads left for this licence.` });
    onDone();
  });
  const more = run("more", "This did not work", async () => {
    await askHelp(p.id, "more");
    toast({ title: "Sent to our team", description: "We answer by e-mail." });
    onDone();
  });
  const copy = () => {
    void navigator.clipboard?.writeText(p.licence_no).then(
      () => toast({ title: "Licence number copied" }),
      () => toast({ title: "Could not copy", description: p.licence_no }),
    );
  };
  const copyLink = () => {
    const url = publicUrl(orderPath(p.id));
    const no = () => toast({ title: "Could not copy", description: url });
    if (!navigator.clipboard) { no(); return; }
    void navigator.clipboard.writeText(url).then(() => toast({ title: "Link copied", description: "Only you can download with it, signed in to this account." }), no);
  };
  const lost = p.shop === "lost";
  const spin = (what: typeof busy) => busy === what && <Loader2 className="animate-spin" size={18} aria-hidden />;
  const name = p.licence_words?.name ?? (p.licence === "standard" ? "Standard" : "Extended");
  const thumb = src ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-cover" /> : <ImageOff size={20} aria-hidden />;
  const open = p.photo_id && !refunded && (p.shop === undefined || p.shop === "on_sale" || p.shop === "sold_out") ? photoShopPath(p.photo_id) : null;
  return (
    <li className="mpl-row">
      {open ? <Link to={open} aria-label={p.title} className="cpic" {...noSave}>{thumb}</Link> : <span className="cpic" {...noSave}>{thumb}</span>}
      <div className="cwho">
        <b>{open ? <Link to={open}>{p.title}</Link> : p.title}, {name}</b>
        {p.seller_id ? <small>by <MemberName userId={p.seller_id} name={p.seller_name} /></small> : <small>by a photographer who left</small>}
        <small className="mpl-no">Licence <span>{p.licence_no}</span>, {day(p.paid_at)}, {formatMinor(p.paid_minor, p.currency)}<button type="button" aria-label="Copy licence number" onClick={copy}><Copy size={15} aria-hidden /></button></small>
        {refunded ? <StateDot tone="bad" className="bg-transparent px-0">Refunded</StateDot>
          : lost ? <small>The file of this photo is gone. Press Help and our team answers you.</small>
          : usedUp ? <small>All {p.download_limit} downloads are used.{p.asks?.more ? " Our team has your request for more. We answer by e-mail." : ""}</small>
            : <small>{left} of {p.download_limit} downloads left</small>}
        {!refunded && p.shop && STAYS[p.shop] && <small className="mpl-stay">{STAYS[p.shop]}</small>}
        <div className="mpl-bt">
          {!refunded && !usedUp && !lost && <button type="button" className="bb" disabled={!!busy || !p.can_download} onClick={() => void get()}>{spin("file")}Download</button>}
          {usedUp && !lost && <button type="button" className="bb" disabled={!!busy || !!p.asks?.more} onClick={() => void more()}>{spin("more")}{p.asks?.more ? "Asked for more" : "Ask for more downloads"}</button>}
          {!alone && !refunded && !lost && <button type="button" className="alt" onClick={copyLink}>Copy my link</button>}
          <button type="button" className="alt" disabled={!!busy} onClick={() => void run("receipt", "The receipt was not made", () => openReceipt(p.id))()}>{spin("receipt")}Receipt (PDF)</button>
          <button type="button" className="alt" disabled={!!busy} onClick={() => void run("licence", "The licence was not made", () => openLicence(p.id))()}>{spin("licence")}Licence (PDF)</button>
          {!refunded && <button type="button" className="alt" disabled={!!busy} onClick={() => setHelp(true)}>Help</button>}
        </div>
        {!!p.licence_words?.yes?.length && (
          <details><summary>What this licence allows</summary>
            <ul>{p.licence_words.yes.map((t) => <li key={t}>{t}</li>)}</ul></details>
        )}
      </div>
      {help && <PurchaseHelp p={p} onClose={() => setHelp(false)} onSent={() => { setHelp(false); onDone(); }} />}
    </li>
  );
}

/** `onCount` tells the page how many licences there are. `only` + `none`: the page of one bought photo, and what it shows when that purchase is not this member's. */
export default function BoughtList({ onCount, only, none }: { onCount?: (n: number) => void; only?: string; none?: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.id;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const refresh = useCallback(async () => {
    if (!uid) return;
    try {
      const rows = await myPurchases();
      setLoad({ state: "ready", rows });
      onCount?.(rows.length);
    } catch (e) {
      setLoad({ state: "error", message: marketErrorText(e) });
    }
  }, [uid, onCount]);
  useEffect(() => { void refresh(); }, [refresh]);
  // a payment whose end the site never heard: in the apps the store's, on the website Razorpay's
  useEffect(() => {
    if (!uid) return;
    void recoverInApp().then((n) => { if (n > 0) void refresh(); });
    finishOpenPayments().then((n) => { if (n > 0) void refresh(); }, () => undefined);
  }, [uid, refresh]);

  const rows = load.state === "ready" ? load.rows.filter((p) => !only || p.id === only) : [];
  return (
    <>
        {load.state === "loading" && (
          <ul className="divide-y divide-border border-t border-border" aria-busy="true">
            <li className="sr-only" role="status">Loading</li>
            {(only ? [0] : [0, 1, 2]).map((i) => (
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
        {load.state === "ready" && (rows.length === 0 ? only ? none : (
          <ShopEmpty icon={<ShoppingBag />} title="No purchases yet"
            action={<Button asChild className="h-11 rounded-full px-6"><Link to="/marketplace">Browse the marketplace</Link></Button>}>
            Photo licences you buy show here, ready to download.
          </ShopEmpty>
        ) : (
          <ul className="mpl">
            {rows.map((p) => <PurchaseRow key={p.id} p={p} alone={!!only} onDone={() => void refresh()} />)}
          </ul>
        ))}
    </>
  );
}
