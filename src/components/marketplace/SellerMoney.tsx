/**
 * The money strip of Sell your photos (item 43, drawing s-sell): what is held in the refund window and when the next part
 * becomes free, what reached the Wallet, how many licences were sold, and Open my Wallet. From mp_my_sales (each sale's
 * share, currency and hold date). ₹ and $ are shown side by side, never added.
 */
import "@/styles/mp-M.css";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Sale } from "@/lib/marketplace/orders";
import { heldLine, moneyStrip, moneyText } from "@/lib/marketplace/sellPage";

export function SellerMoney({ sales }: { sales: Sale[] | null }) {
  const m = sales ? moneyStrip(sales) : null;
  const cells = m ? [
    { value: moneyText(m.held), label: heldLine(m) },
    { value: moneyText(m.sent), label: "sent to your Wallet" },
    { value: m.sold.toLocaleString("en-IN"), label: m.sold === 1 ? "licence sold" : "licences sold" },
  ] : null;
  return (
    <section aria-label="Your earnings" className="mpm-money">
      {(cells ?? [null, null, null]).map((c, i) => (
        <div key={i} className="mpm-money-cell">
          {c ? (<><strong title={c.value}>{c.value}</strong><span>{c.label}</span></>)
            : (<><Skeleton className="h-6 w-20 rounded-full motion-reduce:animate-none" /><Skeleton className="mt-2 h-3 w-24 rounded-full motion-reduce:animate-none" /></>)}
        </div>
      ))}
      <div className="mpm-money-cell">
        <Button asChild className="mpm-wallet"><Link to="/wallet">Open my Wallet</Link></Button>
      </div>
    </section>
  );
}
