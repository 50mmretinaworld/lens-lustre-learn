/**
 * "My sales" on /marketplace/sell (Photo Marketplace step 4, 20261224_8040).
 *
 * Read-only: every figure comes from mp_my_sales (the order's own snapshot at the time of sale), so a later
 * admin change to the commission never alters what is shown here. The share is "held" until the refund window
 * ends; the job engine then puts it in the 50mm Wallet (in dollars; ₹ sales at the Wallet rate of that day).
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/page-kit";
import { formatMinor, type Currency } from "@/lib/marketplace/money";
import { mySales, ORDER_WORDS, totalsByCurrency, type Sale } from "@/lib/marketplace/orders";

const when = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

function Totals({ label, t }: { label: string; t: Partial<Record<Currency, number>> }) {
  const parts = (Object.keys(t) as Currency[]).map((c) => formatMinor(t[c] ?? 0, c));
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold">{parts.length ? parts.join(" · ") : "—"}</p>
    </div>
  );
}

export default function SellerSales() {
  const [sales, setSales] = useState<Sale[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    mySales().then((s) => { if (live) setSales(s); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, []);

  return (
    <Panel className="space-y-3 p-4" as="section" aria-labelledby="mp-sales-h">
      <h2 id="mp-sales-h" className="font-semibold">My sales</h2>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!sales && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {sales && sales.length === 0 && <p className="text-sm text-muted-foreground">No sales yet.</p>}
      {sales && sales.length > 0 && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <Totals label="Held (refund window)" t={totalsByCurrency(sales, "paid")} />
            <Totals label="Sent to your Wallet" t={totalsByCurrency(sales, "released")} />
          </div>
          <ul className="divide-y divide-border">
            {sales.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{s.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.licence === "standard" ? "Standard" : "Extended"} · {s.channel === "web" ? "Website" : s.channel === "android" ? "Android app" : "iPhone app"} · {when(s.paid_at)} · {s.licence_no}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {s.paid_minor < s.shown_minor && `Price ${formatMinor(s.shown_minor, s.currency)}, coupon −${formatMinor(s.shown_minor - s.paid_minor, s.currency)} · `}
                    Paid {formatMinor(s.paid_minor, s.currency)} − fee {formatMinor(s.fee_minor, s.currency)} − 50mm {s.commission_pct}% {formatMinor(s.commission_minor, s.currency)}
                    {s.status === "paid" && ` · in Wallet after ${when(s.hold_until)}`}
                    {s.status === "released" && s.wallet_usd != null && ` · $${s.wallet_usd.toFixed(2)} added ${when(s.released_at)}`}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold">{formatMinor(s.photographer_minor, s.currency)}</p>
                  <Badge variant={s.status === "refunded" ? "destructive" : "secondary"}>{ORDER_WORDS[s.status]}</Badge>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
