/**
 * Admin → Marketplace → Prices and money (design approved 28 Dec): our commission on ₹ and $ sales, largest coupon,
 * hold days, a live "who gets what" example drawn by the same rule as the database (lib/marketplace/money), both price
 * lists (added and removed one by one), upload limits and "Remove GPS" (20261225_8090). All of it is mp_settings and is
 * saved with "Save settings". The agreement version is the same table but lives on the Licences page
 * (AgreementVersionBox below, with its own Save).
 */
import { useEffect, useId, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { AGREEMENT_VERSION } from "@/lib/marketplace/agreement";
import { getSettings, marketErrorText, updateSettings, type MarketSettings, type SettingsPatch } from "@/lib/marketplace/api";
import { CURRENCY_SIGN, exampleRows, formatMinor, formatPrice, RAZORPAY_EXAMPLE_PCT, type Currency } from "@/lib/marketplace/money";
import { Adder, Box, Btn, Chips, Hint, SwitchInput } from "./fields";
import PreviewStarter from "./PreviewStarter";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A price list kept as text ("99, 149"; $ in dollars), shown as chips that are added and removed one by one, lowest first. */
function PriceList({ cur, text, onText }: { cur: Currency; text: string; onText: (t: string) => void }) {
  const sign = CURRENCY_SIGN[cur], decimals = cur === "usd";
  const list = text.split(/[,\s]+/).filter(Boolean);
  const write = (l: string[]) => onText([...l].sort((a, b) => Number(a) - Number(b)).join(", "));
  // ₹ list prices are whole rupees, $ list prices are cents (formatPrice takes each as stored).
  const label = (x: string) => formatPrice(decimals ? Math.round(Number(x) * 100) : Number(x), cur);
  return (
    <Box title={`${sign} price list`}>
      <Chips items={list.map(label)} onRemove={(i) => write(list.filter((_, j) => j !== i))} />
      <Adder label={`A new ${sign} price`} inputMode="decimal" onAdd={(v) => {
        const n = Number(v.replace(/[^0-9.]/g, ""));
        if (!(n > 0) || (!decimals && !Number.isInteger(n)) || Math.round(n * 100) !== Math.round(n * 1000) / 10) return decimals ? "A price with at most 2 decimals." : "Whole rupees, please.";
        const t = n % 1 ? n.toFixed(2) : String(n);
        if (list.some((x) => Number(x) === n)) return "This price is there already.";
        write([...list, t]);
      }} />
    </Box>
  );
}

type NumKey = "commission_pct" | "commission_pct_usd" | "coupon_max_pct" | "hold_days" | "max_original_mb" | "max_photos_per_seller";
type Form = Record<NumKey | "price_steps" | "price_steps_usd", string> & { remove_gps: boolean };
/** $ list shown in dollars ("0.99, 5, 600"), stored in cents. */
const dollarsText = (cents: number[]) => cents.map((c) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100))).join(", ");
const toForm = (s: MarketSettings): Form => ({
  commission_pct: String(s.commission_pct), commission_pct_usd: String(s.commission_pct_usd),
  coupon_max_pct: String(s.coupon_max_pct), hold_days: String(s.hold_days), max_original_mb: String(s.max_original_mb),
  max_photos_per_seller: String(s.max_photos_per_seller), price_steps: s.price_steps.join(", "),
  price_steps_usd: dollarsText(s.price_steps_usd), remove_gps: s.remove_gps,
});
/** [label as drawn, name in an error, help, unit, step] */
const NUMS: Record<NumKey, [string, string, string, string, string?]> = {
  commission_pct: ["On ₹ sales", "Commission on ₹ sales", "0 to 50", "%", "0.01"],
  commission_pct_usd: ["On $ sales", "Commission on $ sales", "0 to 50", "%", "0.01"],
  coupon_max_pct: ["Largest coupon", "Largest coupon", "0 to 90", "%"],
  hold_days: ["Days before a photographer is paid", "Days before a photographer is paid", "The refund window. 0 to 60.", "days"],
  max_photos_per_seller: ["Photos for each photographer", "Photos for each photographer", "Keeps the free storage safe. 1 to 1000.", ""],
  max_original_mb: ["Largest file", "Largest file", "1 to 100", "MB"],
};

function Num({ k, form, onChange }: { k: NumKey; form: Form; onChange: (v: string) => void }) {
  const id = useId();
  const [label, , hint, unit, step] = NUMS[k];
  return (
    <div className="f num">
      <label htmlFor={id}>{label}</label>
      <span><input id={id} type="number" inputMode="decimal" min={0} step={step ?? "1"} value={form[k]} onChange={(e) => onChange(e.target.value)} />{unit && <i>{unit}</i>}</span>
      <small>{hint}</small>
    </div>
  );
}

/** "Who gets what" for one shown ₹ price, by the money rule (exampleRows → moneySplit), with the commission being edited. */
function Split({ form }: { form: Form }) {
  const id = useId();
  const [price, setPrice] = useState("499");
  const pct = Number(form.commission_pct), coupon = Number(form.coupon_max_pct);
  const n = Number(price);
  const rows = useMemo(() => (n > 0 && Number.isFinite(pct) && Number.isFinite(coupon) ? exampleRows(n, pct, coupon) : []), [n, pct, coupon]);
  const [web, withCoupon] = rows;
  const m = (minor: number) => formatMinor(minor, "inr");
  return (
    <Box title="Who gets what">
      <div className="f num">
        <label htmlFor={id}>Photo price</label>
        <span>
          <i>₹</i>
          <input id={id} type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} />
        </span>
      </div>
      <div id="split">
        {web?.split ? (
          ([["Photographer", web.split.photographerPaise, "a"], ["50mm Retina World", web.split.commissionPaise, "b"], ["Payment fee", web.feePaise, "c"]] as const).map(([t, x, k]) => (
            <div key={k} className={`sp ${k}`}><span>{t}</span><b>{m(x)}</b><i style={{ width: `${Math.max(0, (x / web.shownPaise) * 100)}%` }} /></div>
          ))
        ) : web ? <Hint>Refused: the photographer's part would go below ₹0.</Hint> : null}
      </div>
      {withCoupon && (
        <small>
          With the largest coupon ({coupon}%), the buyer pays {m(withCoupon.paidPaise)} and the photographer gets {withCoupon.split ? m(withCoupon.split.photographerPaise) : "nothing: the sale is refused"}.
          {" "}The fee here is Razorpay's usual {RAZORPAY_EXAMPLE_PCT}%. Real sales use the exact fee of each payment.
        </small>
      )}
    </Box>
  );
}

export function MoneyPage() {
  const [saved, setSaved] = useState<MarketSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const gpsId = useId();

  useEffect(() => {
    getSettings().then((s) => { setSaved(s); setForm(toForm(s)); }, (e) => setErr(marketErrorText(e)));
  }, []);

  if (!form || !saved) {
    return err ? <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert> : <Loader2 className="animate-spin" aria-label="Loading" />;
  }

  const patch = (): SettingsPatch | string => {
    const p: SettingsPatch = {};
    const old = toForm(saved);
    for (const k of Object.keys(NUMS) as NumKey[]) {
      if (form[k].trim() === old[k]) continue;
      const v = Number(form[k]);
      if (form[k].trim() === "" || !Number.isFinite(v)) return `${NUMS[k][1]}: write a number.`;
      p[k] = v;
    }
    if (form.price_steps.trim() !== old.price_steps) {
      const steps = form.price_steps.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!steps.length || steps.some((s) => !Number.isInteger(s))) return "₹ price list: keep at least one price, in whole rupees.";
      p.price_steps = steps;
    }
    if (form.price_steps_usd.trim() !== old.price_steps_usd) {
      const dollars = form.price_steps_usd.split(/[,\s]+/).filter(Boolean).map(Number);
      if (!dollars.length || dollars.some((d) => !Number.isFinite(d) || Math.round(d * 100) !== Math.round(d * 1000) / 10)) {
        return "$ price list: keep at least one price, with at most 2 decimals.";
      }
      p.price_steps_usd = dollars.map((d) => Math.round(d * 100));
    }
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

  const set = (k: keyof Form) => (v: string | boolean) => setForm({ ...form, [k]: v });
  return (
    <>
      <div className="g2">
        <Box title="Our commission">
          {(["commission_pct", "commission_pct_usd", "coupon_max_pct", "hold_days"] as const).map((k) => <Num key={k} k={k} form={form} onChange={set(k)} />)}
        </Box>
        <Split form={form} />
      </div>
      <PriceList cur="inr" text={form.price_steps} onText={set("price_steps")} />
      <PriceList cur="usd" text={form.price_steps_usd} onText={set("price_steps_usd")} />
      <Box title="Uploads">
        <div className="pair"><Num k="max_photos_per_seller" form={form} onChange={set("max_photos_per_seller")} /><Num k="max_original_mb" form={form} onChange={set("max_original_mb")} /></div>
        <div className="sw">
          <div><label htmlFor={gpsId}>Remove the GPS place from the buyer's file</label><small>Camera details stay.</small></div>
          <SwitchInput id={gpsId} checked={form.remove_gps} onChange={(e) => set("remove_gps")(e.target.checked)} />
        </div>
      </Box>
      <Hint>Photographers choose from these lists. Only they can change the price of their photo. ₹ and $ prices are separate, not a conversion.</Hint>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Btn tone="go" onClick={() => void save()} disabled={busy}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Save settings</Btn>
        <Btn onClick={() => { setForm(toForm(saved)); setErr(null); }} disabled={busy}>Undo changes</Btn>
        <small>Last saved {stamp(saved.updated_at)}</small>
      </div>
      <PreviewStarter />
    </>
  );
}

/** Licences page: the photographers' agreement version (mp_settings.agreement_version). Saved at once, not with Publish. */
export function AgreementVersionBox() {
  const id = useId();
  const [saved, setSaved] = useState<string | null>(null);
  const [v, setV] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { getSettings().then((s) => { setSaved(s.agreement_version); setV(s.agreement_version); }, (e) => setErr(marketErrorText(e))); }, []);
  const save = async () => {
    const t = v.trim();
    if (!t) { setErr("Write the version."); return; }
    setBusy(true); setErr(null);
    try {
      const s = await updateSettings({ agreement_version: t });
      setSaved(s.agreement_version); setV(s.agreement_version);
      toast({ title: "Agreement version saved" });
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box title="Version" action={<Btn tone="go" disabled={busy || saved === null || v.trim() === saved} onClick={() => void save()}>Save the version</Btn>}>
      {saved === null && !err ? <Loader2 className="animate-spin" aria-label="Loading" /> : (
        <div className="f">
          <label htmlFor={id}>Version of the photographers' agreement</label>
          <input id={id} value={v} maxLength={20} onChange={(e) => setV(e.target.value)} />
          <small>Past sales keep the text they were sold with. Ask the lawyer before new licence text goes live.</small>
          <small>The website's agreement text is version {AGREEMENT_VERSION}. Change this only together with a new agreement text, or nobody can apply. This box saves at once, not with Publish.</small>
        </div>
      )}
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
    </Box>
  );
}
