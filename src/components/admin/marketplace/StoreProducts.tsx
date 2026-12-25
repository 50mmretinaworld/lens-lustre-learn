/**
 * Admin → Marketplace → Settings: the in-app products the stores must have (Photo Marketplace step 6, SQL 8060).
 * Google Play and Apple sell fixed products, so every price step is one product ("mp_inr_199", "mp_usd_500").
 * This list comes from admin_mp_store_products — exactly what the database will ask the app to sell — so the
 * Owner can create the same ids in Play Console / App Store Connect (one-time, consumable). A new price step
 * needs its product made there too, or the app answers "buy it on the website" for that price.
 */
import { useEffect, useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { adminStoreProducts, type StoreProduct } from "@/lib/marketplace/orders";

export default function StoreProducts() {
  const [rows, setRows] = useState<StoreProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { adminStoreProducts().then(setRows, (e) => setError(marketErrorText(e))); }, []);

  const copy = () => {
    if (!rows) return;
    void navigator.clipboard?.writeText(rows.map((r) => `${r.product_id}\t${r.price_text}`).join("\n"))
      .then(() => toast({ title: "Product list copied" }), () => undefined);
  };

  return (
    <Panel className="space-y-3 p-4" as="section" aria-labelledby="mp-store-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="mp-store-h" className="font-semibold">App store products</h2>
        {rows && rows.length > 0 && <Button size="sm" variant="outline" onClick={copy}><Copy /> Copy list</Button>}
      </div>
      <p className="text-sm text-muted-foreground">
        Inside the Android and iPhone apps buyers pay through Google Play / Apple, which sell fixed products. Each price step above is one
        product. Create these ids once in Play Console (one-time products) and App Store Connect (consumable). Save new price steps first.
      </p>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && (
        <ul className="grid gap-x-6 gap-y-1 font-mono text-sm sm:grid-cols-2">
          {rows.map((r) => <li key={r.product_id} className="flex justify-between gap-3"><span>{r.product_id}</span><span className="tabular-nums text-muted-foreground">{r.price_text}</span></li>)}
        </ul>
      )}
    </Panel>
  );
}
