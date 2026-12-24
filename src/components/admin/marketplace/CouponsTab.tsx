/**
 * Admin → Marketplace → Coupons (Photo Marketplace step 5, SQL 20261224_8050).
 * Make a coupon suggestion (code, %, dates, use limit, note). Photographers then accept it or not on their
 * "Sell your photos" page; it works only on photos of those who accepted. A coupon's % never changes (photographers
 * accepted THAT %): end it and make another. admin_mp_coupon_save checks every field again.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { toast } from "@/hooks/core/use-toast";
import { getSettings, marketErrorText } from "@/lib/marketplace/api";
import { adminCoupons, cleanCode, COUPON_RE, endCoupon, saveCoupon, type AdminCoupon } from "@/lib/marketplace/coupons";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export default function CouponsTab() {
  const [maxPct, setMaxPct] = useState(50);
  const [rows, setRows] = useState<AdminCoupon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pct, setPct] = useState("20");
  const [ends, setEnds] = useState(inDays(30));
  const [uses, setUses] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setRows(await adminCoupons()); } catch (e) { setError(marketErrorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { getSettings().then((s) => setMaxPct(s.coupon_max_pct), () => undefined); }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const k = cleanCode(code);
    const p = Number(pct);
    const u = uses.trim() ? Number(uses) : null;
    if (!COUPON_RE.test(k)) { setFormErr("The code is 4 to 20 letters or numbers."); return; }
    if (!Number.isInteger(p) || p < 1 || p > maxPct) { setFormErr(`The discount is 1 to ${maxPct}% (Settings → largest coupon).`); return; }
    if (u != null && (!Number.isInteger(u) || u < 1)) { setFormErr("Uses: a whole number, or leave it empty for no limit."); return; }
    setBusy(true);
    try {
      await saveCoupon({ code: k, pct: p, startsAt: null, endsAt: new Date(`${ends}T23:59:59+05:30`).toISOString(), maxUses: u, note });
      toast({ title: `${k} made`, description: "Photographers see it on their Sell page and can accept it." });
      setCode(""); setNote(""); setUses("");
      await load();
    } catch (err) {
      setFormErr(marketErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async (c: AdminCoupon) => {
    try { await endCoupon(c.id); toast({ title: `${c.code} ended` }); await load(); } catch (e) { setError(marketErrorText(e)); }
  };

  return (
    <div className="space-y-4">
      <Panel className="p-4" as="section">
        <form onSubmit={(e) => void create(e)} className="space-y-3" noValidate>
          <h2 className="font-semibold">Suggest a coupon</h2>
          <p className="text-sm text-muted-foreground">It works only on photos of photographers who accept it. The discount comes out of their share; 50mm's commission stays on the shown price.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mp-cp-code">Code</Label>
              <Input id="mp-cp-code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))} placeholder="DIWALI20" className="font-mono" maxLength={20} autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mp-cp-pct">Discount % (largest {maxPct}%)</Label>
              <Input id="mp-cp-pct" type="number" inputMode="numeric" min={1} max={maxPct} value={pct} onChange={(e) => setPct(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mp-cp-end">Last day</Label>
              <Input id="mp-cp-end" type="date" min={inDays(0)} max={inDays(365)} value={ends} onChange={(e) => setEnds(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mp-cp-uses">Uses in total (empty = no limit)</Label>
              <Input id="mp-cp-uses" type="number" inputMode="numeric" min={1} value={uses} onChange={(e) => setUses(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mp-cp-note">Note for photographers (optional)</Label>
            <Input id="mp-cp-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Festival offer, shown on the shop banner" />
          </div>
          {formErr && <Alert variant="destructive"><AlertDescription>{formErr}</AlertDescription></Alert>}
          <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Make coupon</Button>
        </form>
      </Panel>

      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Coupons</h2>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh coupons"><RefreshCw /></Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No coupons yet.</p>}
      {rows?.map((c) => {
        const open = !c.ended_at && new Date(c.ends_at).getTime() > Date.now();
        return (
          <Panel key={c.id} className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
            <div className="min-w-0 space-y-0.5">
              <p><strong className="font-mono">{c.code}</strong> · {c.pct}% off · {day(c.starts_at)} – {day(c.ends_at)}</p>
              <p className="text-xs text-muted-foreground">
                Accepted by {c.accepted} · declined by {c.declined} · used {c.uses}{c.max_uses ? ` of ${c.max_uses}` : ""} times
              </p>
              {c.note && <p className="text-xs text-muted-foreground">{c.note}</p>}
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={open ? "default" : "secondary"}>{open ? "Open" : c.ended_at ? "Ended" : "Finished"}</Badge>
              {open && <Button size="sm" variant="outline" onClick={() => void stop(c)}>End now</Button>}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
