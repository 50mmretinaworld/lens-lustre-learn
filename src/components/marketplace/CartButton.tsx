/**
 * The orange "+ cart" button beside Buy (Owner, 29 Dec 2026). A press puts the photo with the chosen licence into the cart,
 * the next press takes it out; the dot on the button says it is in. Its colour is set in Admin, Shop look.
 */
import "@/styles/mp-C.css";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { SignInLink } from "@/components/marketplace/SignIn";
import { marketErrorText } from "@/lib/marketplace/api";
import { cartDrop, cartPut, useCartIds, useCartStore } from "@/lib/marketplace/cart";
import type { Licence } from "@/lib/marketplace/money";
import { PURCHASES_PATH } from "@/lib/marketplace/orders";

const Face = () => (
  <>
    <span aria-hidden>+</span>
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 3h3l2.6 11.5h10.8L21 7H6" /><circle cx="9" cy="19.5" r="1.5" /><circle cx="17" cy="19.5" r="1.5" />
    </svg>
  </>
);

/** `children` is the Buy button: both stand in one row, and what the cart says stands below them. */
export function BuyRow({ photoId, licence, guest = false, children }: { photoId: string; licence: Licence; guest?: boolean; children: ReactNode }) {
  const ids = useCartIds(!guest).data;
  const store = useCartStore();
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const inside = !!ids?.includes(photoId);
  const press = async () => {
    setBusy(true); setErr(null);
    try {
      if (inside) await cartDrop([photoId]); else await cartPut(photoId, licence);
      store.setIds((x) => (inside ? x.filter((i) => i !== photoId) : [photoId, ...x.filter((i) => i !== photoId)]));
      void store.refresh();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <div className="buyrow">
        {children}
        {guest ? <SignInLink className="plus" aria-label="Sign in to add to cart"><Face /></SignInLink> : (
          <button type="button" className={inside ? "plus in" : "plus"} aria-pressed={inside} aria-label={inside ? "Take out of the cart" : "Add to cart"} disabled={busy} onClick={() => void press()}>
            {busy ? <Loader2 className="animate-spin" size={24} aria-hidden /> : <Face />}
          </button>
        )}
      </div>
      {!guest && <p className="said" role="status">{inside && ids && <>In your cart. <Link to={PURCHASES_PATH}>Open cart ({ids.length})</Link></>}</p>}
      {err && <p className="cerr" role="alert">{err}</p>}
    </div>
  );
}
