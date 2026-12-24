/**
 * "Offers from 50mm" on /marketplace/sell (Photo Marketplace step 5, SQL 20261224_8050).
 * 50mm suggests a coupon; it works on this photographer's photos only after they accept it. The discount comes only
 * out of their share (50mm's commission stays on the shown price), so each offer shows that sum before they decide.
 * mp_coupon_decide checks the seller and the offer again.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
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

  if (rows && rows.length === 0 && !error) return null;   // nothing offered: no empty box
  return (
    <Panel className="space-y-3 p-4" as="section" aria-labelledby="mp-offers-h">
      <h2 id="mp-offers-h" className="font-semibold">Offers from 50mm</h2>
      <p className="text-sm text-muted-foreground">
        A coupon works on your photos only if you accept it. The discount comes out of your share; 50mm's commission stays the same.
      </p>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      <ul className="divide-y divide-border">
        {rows?.map((c) => {
          const ex = couponExample(10000, c.pct, settings.commission_pct, RAZORPAY_EXAMPLE_PCT);
          return (
            <li key={c.id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <strong className="font-mono">{c.code}</strong> · {c.pct}% off · until {day(c.ends_at)}
                  {c.my_uses > 0 && <span className="text-muted-foreground"> · used {c.my_uses}× on your photos</span>}
                </p>
                <Badge variant={c.accepted ? "default" : "secondary"}>{c.accepted == null ? "Not answered" : c.accepted ? "Accepted" : "Declined"}</Badge>
              </div>
              {c.note && <p className="text-muted-foreground">{c.note}</p>}
              <p className="text-xs text-muted-foreground">
                On a ₹100 photo: buyer pays {formatMinor(ex.paid, "inr")}, Razorpay about {formatMinor(ex.fee, "inr")}, 50mm {formatMinor(ex.commission, "inr")}, you get about {formatMinor(ex.photographer, "inr")}.
              </p>
              <div className="flex gap-2">
                {c.accepted !== true && (
                  <Button size="sm" disabled={busy === c.id} onClick={() => void decide(c, true)}>
                    {busy === c.id && <Loader2 className="animate-spin" />} Accept
                  </Button>
                )}
                {c.accepted !== false && (
                  <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => void decide(c, false)}>
                    {c.accepted ? "Stop using it" : "Decline"}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
