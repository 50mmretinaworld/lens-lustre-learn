/**
 * The page of a sold out photo, in place of the licences (drawing "Sold photos: what changes", part 4, approved by the
 * Owner, 30 Dec 2026). A visitor cannot buy it. A member who bought it finds the download here.
 * The shop never says how many were sold.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useShop } from "@/components/marketplace/ShopFrame";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { BOUGHT_PATH, downloadLicence, myPurchases, type Purchase } from "@/lib/marketplace/orders";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** `similar`: the row "Similar photos" is on this page; without it the button leads to the shop. `onMine`: did this member buy it? */
export function SoldOutBox({ photoId, similar, onMine }: { photoId: string; similar: boolean; onMine?: (yes: boolean) => void }) {
  const uid = useAuth().user?.id;
  const { page: { lic } } = useShop();
  const [mine, setMine] = useState<Purchase | null | "looking">(uid ? "looking" : null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    const know = (p: Purchase | null) => { if (on) { setMine(p); onMine?.(p !== null); } };
    if (!uid) { know(null); return; }
    setMine("looking");
    // a failure only hides the buyer's box: the download is in My purchases too
    myPurchases().then((rows) => know(rows.find((r) => r.photo_id === photoId && r.status !== "refunded") ?? null), () => know(null));
    return () => { on = false; };
  }, [uid, photoId, onMine]);

  // a buyer never reads "Sold out" first and "You bought this photo" a moment later
  if (mine === "looking") return <section className="mpk-outbox min-h-[150px]" aria-busy="true"><span className="sr-only" role="status">Loading</span></section>;

  if (mine) {
    const get = () => {
      setBusy(true);
      downloadLicence(mine.id).then(() => toast({ title: "Download started" }), (e) => toast({ title: "Download did not start", description: marketErrorText(e), variant: "destructive" }))
        .finally(() => setBusy(false));
    };
    return (
      <section className="mpk-outbox" aria-labelledby="mp-out-h">
        <h2 id="mp-out-h">You bought this photo</h2>
        <p>On {day(mine.paid_at)}, {mine.licence_words?.name ?? lic[mine.licence === "standard" ? "std" : "ext"].name} licence {mine.licence_no}. It is sold out in the shop now, but it stays yours.</p>
        {mine.can_download && <button type="button" className="bb" disabled={busy} onClick={get}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Download the photo</button>}
        <Link to={BOUGHT_PATH} className="alt">My purchases</Link>
      </section>
    );
  }
  return (
    <section className="mpk-outbox" aria-labelledby="mp-out-h">
      <h2 id="mp-out-h">Sold out</h2>
      <p>This photo is not sold any more.</p>
      {similar ? <button type="button" className="alt" onClick={() => document.getElementById("mp-sim-h")?.scrollIntoView({ behavior: "smooth", block: "center" })}>See similar photos</button>
        : <Link to="/marketplace" className="alt">Go to the shop</Link>}
    </section>
  );
}
