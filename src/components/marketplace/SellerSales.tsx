/**
 * "Sales" on /marketplace/sell (Photo Marketplace step 4, 20261224_8040; design v2).
 *
 * Read-only: every figure comes from mp_my_sales (the order's own snapshot at the time of sale), so a later
 * admin change to the commission never alters what is shown here. The share is "held" until the refund window
 * ends; the job engine then puts it in the 50mm Wallet (in dollars; ₹ sales at the Wallet rate of that day).
 * The page loads the list once (it also feeds the money strip) and hands it in.
 */
import { Receipt } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { ShopEmpty, StateDot } from "@/components/marketplace/ShopParts";
import { formatMinor } from "@/lib/marketplace/money";
import { ORDER_WORDS, type Sale } from "@/lib/marketplace/orders";

const when = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const CHANNEL: Record<Sale["channel"], string> = { web: "Website", android: "Android app", ios: "iPhone app" };

export default function SellerSales({ sales, error }: { sales: Sale[] | null; error: string | null; holdDays?: number }) {
  return (
    <section aria-labelledby="mp-sales-h" className="space-y-3">
      <h2 id="mp-sales-h" className="sr-only">My sales</h2>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!sales && !error && (
        <div className="space-y-3" aria-busy="true">
          <span className="sr-only" role="status">Loading</span>
          {[0, 1].map((i) => <Skeleton key={i} className="h-20 w-full rounded-2xl motion-reduce:animate-none" />)}
        </div>
      )}
      {sales && sales.length === 0 && !error && (
        <ShopEmpty icon={<Receipt />} title="No sales yet">Each licence a buyer pays for shows here, with your share.</ShopEmpty>
      )}
      {sales && sales.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {sales.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-3 px-4 py-4">
              <div className="min-w-0 space-y-1.5">
                <p className="truncate font-semibold">{s.title}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="rounded-full bg-secondary px-2 py-0.5 font-semibold text-secondary-foreground">{s.licence === "standard" ? "Standard" : "Extended"}</span>
                  <span>{CHANNEL[s.channel]}</span>
                  <span>{when(s.paid_at)}</span>
                  <span className="font-mono">{s.licence_no}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.paid_minor < s.shown_minor && <>Price {formatMinor(s.shown_minor, s.currency)}, coupon −{formatMinor(s.shown_minor - s.paid_minor, s.currency)}. </>}
                  Paid {formatMinor(s.paid_minor, s.currency)} − fee {formatMinor(s.fee_minor, s.currency)} − 50mm {s.commission_pct}% {formatMinor(s.commission_minor, s.currency)}.
                  {s.status === "paid" && ` In your Wallet after ${when(s.hold_until)}.`}
                  {s.status === "released" && s.wallet_usd != null && ` $${s.wallet_usd.toFixed(2)} added ${when(s.released_at)}.`}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <p className="mp-display text-xl">{formatMinor(s.photographer_minor, s.currency)}</p>
                <StateDot tone={s.status === "refunded" ? "bad" : s.status === "released" ? "ok" : "wait"} className="bg-transparent px-0 py-0">
                  {ORDER_WORDS[s.status]}
                </StateDot>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
