/**
 * Admin → Marketplace → Prices and money: commission, largest coupon, hold days, upload limits, both price lists (added and
 * removed one by one), agreement version, "Remove GPS" (20261225_8090), with a live "who gets what" example drawn by the
 * same rule as the database (lib/marketplace/money).
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Chip, Panel } from "@/components/ui/page-kit";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/core/use-toast";
import { AGREEMENT_VERSION } from "@/lib/marketplace/agreement";
import { getSettings, marketErrorText, updateSettings, type MarketSettings, type SettingsPatch } from "@/lib/marketplace/api";
import { CURRENCIES, CURRENCY_SIGN, exampleRows, formatMinor, RAZORPAY_EXAMPLE_PCT, type Currency } from "@/lib/marketplace/money";
import { Adder, Chips } from "./fields";
import PreviewStarter from "./PreviewStarter";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A price list kept as text ("99, 149"), shown as chips that are added and removed one by one, lowest first. */
function PriceList({ label, sign, text, onText, decimals }: { label: string; sign: string; text: string; onText: (t: string) => void; decimals: boolean }) {
  const list = text.split(/[,\s]+/).filter(Boolean);
  const write = (l: string[]) => onText([...l].sort((a, b) => Number(a) - Number(b)).join(", "));
  return (
    <div className="f sm:col-span-2" role="group" aria-label={label}>
      <span className="lb">{label}</span>
      <Chips items={list.map((x) => sign + (decimals ? x : Number(x).toLocaleString("en-IN")))} onRemove={(i) => write(list.filter((_, j) => j !== i))} />
      <Adder label={`A new ${sign} price`} inputMode="decimal" onAdd={(v) => {
        const n = Number(v.replace(/[^0-9.]/g, ""));
        if (!(n > 0) || (!decimals && !Number.isInteger(n)) || Math.round(n * 100) !== Math.round(n * 1000) / 10) return decimals ? "A price with at most 2 decimals." : "Whole rupees, please.";
        const t = n % 1 ? n.toFixed(2) : String(n);
        if (list.some((x) => Number(x) === n)) return "This price is there already.";
        write([...list, t]);
      }} />
    </div>
  );
}

type TextKey = "commission_pct" | "commission_pct_usd" | "coupon_max_pct" | "hold_days" | "max_original_mb" | "max_photos_per_seller" | "price_steps" | "price_steps_usd" | "agreement_version";
type Form = Record<TextKey, string> & { remove_gps: boolean };
/** $ list shown in dollars ("0.99, 5, 600"), stored in cents. */
const dollarsText = (cents: number[]) => cents.map((c) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100))).join(", ");
const toForm = (s: MarketSettings): Form => ({
  commission_pct: String(s.commission_pct), commission_pct_usd: String(s.commission_pct_usd),
  coupon_max_pct: String(s.coupon_max_pct), hold_days: String(s.hold_days), max_original_mb: String(s.max_original_mb),
  max_photos_per_seller: String(s.max_photos_per_seller), price_steps: s.price_steps.join(", "),
  price_steps_usd: dollarsText(s.price_steps_usd), agreement_version: s.agreement_version, remove_gps: s.remove_gps,
});
const FIELDS: Array<{ key: Exclude<TextKey, "price_steps" | "price_steps_usd" | "agreement_version">; label: string; hint: string; step?: string }> = [
  { key: "commission_pct", label: "50mm commission % on ₹ sales", hint: "Of the ₹ price shown to the buyer. 0 to 50.", step: "0.01" },
  { key: "commission_pct_usd", label: "50mm commission % on $ sales", hint: "Of the $ price shown to the buyer. 0 to 50.", step: "0.01" },
  { key: "coupon_max_pct", label: "Largest coupon %", hint: "Coupons above this are refused. 0 to 90." },
  { key: "hold_days", label: "Hold days", hint: "The photographer's share stays pending this long (refund window). 0 to 60." },
  { key: "max_original_mb", label: "Largest photo file (MB)", hint: "Per uploaded original. 1 to 100." },
  { key: "max_photos_per_seller", label: "Photos per photographer", hint: "Keeps the free 10 GB storage safe. 1 to 1000." },
];

export function MoneyPage() {
  const [saved, setSaved] = useState<MarketSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [example, setExample] = useState(100);
  const [exCur, setExCur] = useState<Currency>("inr");

  useEffect(() => {
    getSettings().then((s) => { setSaved(s); setForm(toForm(s)); }, (e) => setErr(marketErrorText(e)));
  }, []);

  const rows = useMemo(() => {
    if (!form) return [];
    const n = (v: string) => Number(v);
    return exampleRows(example, n(exCur === "inr" ? form.commission_pct : form.commission_pct_usd), n(form.coupon_max_pct));
  }, [form, example, exCur]);
  const examples: Record<Currency, number[]> = { inr: [99, 100, 199, 499], usd: [1, 5, 10, 600] };

  if (!form || !saved) {
    return err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>
      : <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  const patch = (): SettingsPatch | string => {
    const p: SettingsPatch = {};
    const old = toForm(saved);
    for (const f of FIELDS) {
      if (form[f.key].trim() === old[f.key]) continue;
      const v = Number(form[f.key]);
      if (form[f.key].trim() === "" || !Number.isFinite(v)) return `${f.label}: write a number.`;
      p[f.key] = v;
    }
    if (form.price_steps.trim() !== old.price_steps) {
      const steps = form.price_steps.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!steps.length || steps.some((s) => !Number.isInteger(s))) return "Price list: whole rupees separated by commas, e.g. 99, 149, 199.";
      p.price_steps = steps;
    }
    if (form.price_steps_usd.trim() !== old.price_steps_usd) {
      const dollars = form.price_steps_usd.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!dollars.length || dollars.some((d) => !Number.isFinite(d) || Math.round(d * 100) !== Math.round(d * 1000) / 10)) {
        return "$ price list: dollars separated by commas, at most 2 decimals, e.g. 0.99, 5, 600.";
      }
      p.price_steps_usd = dollars.map((d) => Math.round(d * 100));
    }
    if (form.agreement_version.trim() !== old.agreement_version) p.agreement_version = form.agreement_version.trim();
    if (form.remove_gps !== old.remove_gps) p.remove_gps = form.remove_gps;
    return p;
  };

  const save = async () => {
    setErr(null);
    const p = patch();
    if (typeof p === "string") { setErr(p); return; }
    if (!Object.keys(p).length) { toast({ title: "Nothing changed" }); return; }
    setBusy(true);
    try {
      const s = await updateSettings(p);
      setSaved(s); setForm(toForm(s));
      toast({ title: "Marketplace settings saved", description: "New sales use them. Past sales keep the numbers they were sold with." });
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const set = (k: TextKey) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="space-y-5">
      <Panel className="grid gap-4 p-4 sm:grid-cols-2" as="section">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`mp-${f.key}`}>{f.label}</Label>
            <Input id={`mp-${f.key}`} type="number" inputMode="decimal" step={f.step ?? "1"} value={form[f.key]} onChange={set(f.key)} className="w-36" />
            <p className="text-xs text-muted-foreground">{f.hint}</p>
          </div>
        ))}
        <PriceList label="₹ price list" sign="₹" decimals={false} text={form.price_steps} onText={(t) => setForm({ ...form, price_steps: t })} />
        <div className="space-y-1.5 sm:col-span-2">
          <PriceList label="$ price list" sign="$" decimals text={form.price_steps_usd} onText={(t) => setForm({ ...form, price_steps_usd: t })} />
          <p className="text-xs text-muted-foreground">Photographers pick their Standard and Extended prices from these lists: a ₹ price, a $ price, or both (separate prices, not a conversion). Lowest first.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mp-ver">Seller agreement version</Label>
          <Input id="mp-ver" value={form.agreement_version} onChange={set("agreement_version")} className="w-40 font-mono" />
          <p className="text-xs text-muted-foreground">
            The website's text is version <span className="font-mono">{AGREEMENT_VERSION}</span>. Change this only together with a new agreement text, or nobody can apply.
          </p>
        </div>
        <div className="flex items-start gap-3 sm:col-span-2">
          <Switch id="mp-remove-gps" checked={form.remove_gps} onCheckedChange={(on) => setForm({ ...form, remove_gps: on })} aria-describedby="mp-remove-gps-hint" />
          <div className="space-y-1">
            <Label htmlFor="mp-remove-gps">Remove GPS location from the buyer's file</Label>
            <p id="mp-remove-gps-hint" className="text-xs text-muted-foreground">Camera details stay; only the place where the photo was taken is removed.</p>
          </div>
        </div>
      </Panel>

      <Panel className="space-y-3 p-4" as="section">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Who gets what</h2>
          <span className="text-sm text-muted-foreground">for a photo shown at</span>
          {CURRENCIES.flatMap((c) => examples[c].map((v) => (
            <Chip key={`${c}${v}`} on={exCur === c && example === v} onClick={() => { setExCur(c); setExample(v); }}>{CURRENCY_SIGN[c]}{v}</Chip>
          )))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-1.5 pr-3 font-normal">Sale</th><th className="pr-3 font-normal">Buyer pays</th><th className="pr-3 font-normal">Fee</th><th className="pr-3 font-normal">50mm</th><th className="font-normal">Photographer</th></tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {rows.map((r) => (
                <tr key={r.label}>
                  <td className="py-1.5 pr-3">{r.label}</td>
                  <td className="pr-3">{formatMinor(r.paidPaise, exCur)}</td>
                  <td className="pr-3">{formatMinor(r.feePaise, exCur)}</td>
                  <td className="pr-3">{r.split ? formatMinor(r.split.commissionPaise, exCur) : "—"}</td>
                  <td className="font-semibold">{r.split ? formatMinor(r.split.photographerPaise, exCur) : <span className="text-destructive">refused: below {CURRENCY_SIGN[exCur]}0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          Website fee here is Razorpay's usual {RAZORPAY_EXAMPLE_PCT}% (2% + 18% GST). Real sales use the exact fee Razorpay reports for each payment. The numbers follow the boxes above before you save.
        </p>
      </Panel>

      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save settings</Button>
        <Button variant="ghost" onClick={() => { setForm(toForm(saved)); setErr(null); }} disabled={busy}>Undo changes</Button>
        <span className="text-sm text-muted-foreground">Last saved {stamp(saved.updated_at)}</span>
      </div>
      <PreviewStarter />
    </div>
  );
}
