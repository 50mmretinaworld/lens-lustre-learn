/**
 * "Offers from 50mm" on /marketplace/sell (Photo Marketplace step 5, SQL 20261224_8050; design v2: the Offers tab).
 * 50mm suggests a coupon; it works on this photographer's photos only after they accept it. The discount comes only
 * out of their share (50mm's commission stays on the shown price), so each offer shows that sum before they decide.
 * mp_coupon_decide checks the seller and the offer again.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Tag } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ShopEmpty, StateDot } from "@/components/marketplace/ShopParts";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import { couponExample, decideCoupon, myCoupons, type MyCoupon } from "@/lib/marketplace/coupons";
import { formatMinor, RAZORPAY_EXAMPLE_PCT } from "@/lib/marketplace/money";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function SellerCoupons({ settings }: { settings: MarketSettings }) {
  const [rows, setRows] = useState<MyCoupon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setRows(await myCoupons()); setError(null); } catch (e) { setError(marketErrorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const decide = async (c: MyCoupon, yes: boolean) => {
    setBusy(c.id);
    try {
      await decideCoupon(c.id, yes);
      toast({ title: yes ? `${c.code} is on for your photos` : `${c.code} is off for your photos` });
      await load();
    } catch (e) {
      setError(marketErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="mp-offers-h" className="space-y-3">
      <h2 id="mp-offers-h" className="sr-only">Offers from 50mm</h2>
      <p className="text-sm text-muted-foreground">
        A coupon works on your photos only if you accept it. The discount comes out of your share; 50mm's commission stays the same.
      </p>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Skeleton className="h-28 w-full rounded-2xl motion-reduce:animate-none" />}
      {rows && rows.length === 0 && !error && (
        <ShopEmpty icon={<Tag />} title="No offers right now">When 50mm suggests a coupon for your photos, it shows here for you to accept or decline.</ShopEmpty>
      )}
      {rows && rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((c) => {
            const ex = couponExample(10000, c.pct, settings.commission_pct, RAZORPAY_EXAMPLE_PCT);
            return (
              <li key={c.id} className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <strong className="font-mono text-base">{c.code}</strong>
                      <span className="mp-display text-xl text-primary">{c.pct}% off</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Until {day(c.ends_at)}{c.my_uses > 0 && <>, used {c.my_uses}× on your photos</>}
                    </p>
                  </div>
                  <StateDot tone={c.accepted == null ? "wait" : c.accepted ? "ok" : "plain"}>{c.accepted == null ? "Not answered" : c.accepted ? "Accepted" : "Declined"}</StateDot>
                </div>
                {c.note && <p className="text-muted-foreground">{c.note}</p>}
                <p className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
                  On a ₹100 photo: buyer pays {formatMinor(ex.paid, "inr")}, Razorpay about {formatMinor(ex.fee, "inr")}, 50mm {formatMinor(ex.commission, "inr")}, you get about {formatMinor(ex.photographer, "inr")}.
                </p>
                <div className="flex gap-2">
                  {c.accepted !== true && (
                    <Button className="h-11 rounded-full px-6" disabled={busy === c.id} onClick={() => void decide(c, true)}>
                      {busy === c.id && <Loader2 className="animate-spin" />} Accept
                    </Button>
                  )}
                  {c.accepted !== false && (
                    <Button variant="secondary" className="h-11 rounded-full px-6" disabled={busy === c.id} onClick={() => void decide(c, false)}>
                      {c.accepted ? "Stop using it" : "Decline"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
