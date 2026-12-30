/**
 * /marketplace/purchases — My purchases. Two parts (Owner, 29 Dec 2026): "Cart" comes first (up to 300 photos, one payment,
 * SQL 20261229_8240), "Bought" holds the licences and their downloads (?tab=bought). Inside the apps nothing is bought, so
 * they show the bought photos only. ?order=<id> is the page of one bought photo: the link in the purchase e-mail and "Copy my
 * link" (Owner, 30 Dec 2026). It opens for its buyer only; it keeps working after the photo left the shop.
 */
import "@/styles/marketplace.css";
import "@/styles/mp-C.css";
import { lazy, Suspense, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import BoughtList from "@/components/marketplace/BoughtList";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { SignInRedirect } from "@/components/marketplace/SignIn";
import { useAuth } from "@/hooks/core/useAuth";
import { photosWord, useCartIds } from "@/lib/marketplace/cart";
import { formatMinor, type Currency } from "@/lib/marketplace/money";
import { appStore } from "@/lib/marketplace/storeBuy";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { cn } from "@/lib/utils";

const CartTab = lazy(() => import("@/components/marketplace/CartTab"));

export default function MarketplacePurchases() {
  const { user, loading: authLoading, signOut } = useAuth();
  const { page } = useShop();
  const inApp = isNativeIOSApp() || appStore() !== null;
  const [params, setParams] = useSearchParams();
  const [count, setCount] = useState<number | null>(null);
  const [paid, setPaid] = useState<{ sold: number; back: number; cur: Currency } | null>(null);
  const cart = useCartIds(!inApp).data;
  const bought = inApp || params.get("tab") === "bought";
  const show = (tab: "cart" | "bought") => setParams((p) => { const n = new URLSearchParams(p); if (tab === "bought") n.set("tab", tab); else n.delete("tab"); return n; }, { replace: true });

  const order = params.get("order");

  if (!authLoading && !user) return <SignInRedirect />;
  if (order) {
    return (
      <main className={cn(MP_THEME, "min-h-screen bg-background")}>
        <PageSEO title="Your photo — Photo Marketplace" description="A photo you bought on 50mm Retina World." noindex />
        <div className="mx-auto w-full max-w-6xl px-4 pb-16 md:px-6">
          <div className="py-2 md:py-4">
            <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground"><Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link></Button>
          </div>
          <header className="pb-4 pt-1"><h1 className="mp-display text-[2rem] md:text-5xl">Your photo</h1></header>
          <div className="mps">
            <BoughtList key={order} only={order} none={(
              <section className="mpl-other" aria-labelledby="mp-other-h">
                <h2 id="mp-other-h">This link belongs to another buyer</h2>
                <p>Only the person who bought this photo can download it. If it was you, sign in with the account you used to buy it.</p>
                {/* signing out here leads to the sign-in page, which brings the buyer back to this address */}
                <div className="mpl-bt"><button type="button" className="bb" onClick={() => void signOut()}>Sign in</button><Link to="/marketplace" className="alt">Go to the shop</Link></div>
              </section>
            )} />
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className={cn(MP_THEME, "min-h-screen bg-background")}>
      <PageSEO title="My purchases — Photo Marketplace" description="Your cart and the photo licences you bought on 50mm Retina World." noindex />
      <div className={cn("mx-auto w-full px-4 pb-16 md:px-6", inApp ? "max-w-3xl" : "max-w-6xl")}>
        <div className="py-2 md:py-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-9 px-2 text-muted-foreground">
            <Link to="/marketplace"><ArrowLeft /> Photo Marketplace</Link>
          </Button>
        </div>
        <header className="pb-4 pt-1">
          <h1 className="mp-display text-[2rem] md:text-5xl">My purchases</h1>
          {bought && (
            <p className="mt-2 text-sm text-muted-foreground">
              {count ? <><strong className="font-semibold text-foreground">{count === 1 ? "1 licence" : `${count} licences`}</strong>. </> : null}
              Download the full photo up to 5 times per licence, and keep the licence number.
            </p>
          )}
        </header>
        <div className="mps">
          {!inApp && (
            <div className="seg" role="group" aria-label="Part">
              <button type="button" aria-pressed={!bought} onClick={() => show("cart")}>Cart{cart ? ` (${cart.length})` : ""}</button>
              <button type="button" aria-pressed={bought} onClick={() => show("bought")}>Bought</button>
            </div>
          )}
          {bought && paid && (
            <Alert className="mb-4"><AlertDescription>
              {page.words.thanks} {photosWord(paid.sold)}, each with its own licence number.
              {paid.back > 0 && ` A photo went off sale while you paid: ${formatMinor(paid.back, paid.cur)} goes back to you.`}
            </AlertDescription></Alert>
          )}
          {bought ? <BoughtList onCount={setCount} />
            : <Suspense fallback={<p className="py-10 text-center" role="status">Loading</p>}><CartTab onPaid={(r) => { setPaid(r); show("bought"); }} onBought={() => show("bought")} /></Suspense>}
        </div>
      </div>
    </main>
  );
}
