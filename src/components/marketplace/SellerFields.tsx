/**
 * The fields of a photo for sale, ONE copy for every place that asks for them: the upload form (one photo or many),
 * the edit box, and the "Change price" box for many photos (Sell your photos, SellerPhotos / SellerAddMany / SellerBatch).
 */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { CURRENCIES, CURRENCY_SIGN, currenciesOf, formatPrice, licencePrice, type Currency, type PricePairs } from "@/lib/marketplace/money";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import { answerPrice, type MyPhoto, type PhotoDetails } from "@/lib/marketplace/photos";

export const EMPTY: PhotoDetails = {
  title: "", description: "", tags: [], price_std: null, price_ext: null, price_std_usd: null, price_ext_usd: null,
  model_release: false, property_release: false,
};

/** The two price lists: ₹ in whole rupees, $ in cents (Admin → Marketplace → Settings). */
export type Steps = Record<Currency, number[]>;
export const stepsOf = (s: MarketSettings): Steps => ({ inr: s.price_steps, usd: s.price_steps_usd });
const KEYS: Record<Currency, { std: "price_std" | "price_std_usd"; ext: "price_ext" | "price_ext_usd" }> = {
  inr: { std: "price_std", ext: "price_ext" },
  usd: { std: "price_std_usd", ext: "price_ext_usd" },
};
const NONE = "none";

/** ₹ and $, Standard and Extended, each picked from its list. `compact`: the narrow column of "Price of all 4". */
export function PriceRows({ d, set, steps, idPrefix, compact = false }: {
  d: PricePairs; set: (p: Partial<PricePairs>) => void; steps: Steps; idPrefix: string; compact?: boolean;
}) {
  const priceSelect = (cur: Currency, id: string, value: number | null, onChange: (v: number | null) => void, min = 0) => (
    <Select value={value != null ? String(value) : NONE} onValueChange={(v) => onChange(v === NONE ? null : Number(v))}>
      <SelectTrigger id={id} className={compact ? "w-full" : "w-44"}><SelectValue /></SelectTrigger>
      <SelectContent className={MP_THEME}>
        <SelectItem value={NONE}>Not sold in {CURRENCY_SIGN[cur]}</SelectItem>
        {steps[cur].filter((s) => s > min).map((s) => <SelectItem key={s} value={String(s)}>{formatPrice(s, cur)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  const priceRow = (cur: Currency) => {
    const k = KEYS[cur];
    const std = d[k.std];
    const ext = d[k.ext];
    return (
      <fieldset key={cur} className="space-y-1.5">
        <legend className={compact ? "text-xs text-muted-foreground" : "text-sm font-medium"}>Price in {CURRENCY_SIGN[cur]} {cur === "usd" ? "(US dollars)" : "(rupees)"}</legend>
        <div className={compact ? "grid grid-cols-2 gap-2" : "flex flex-wrap gap-4"}>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${idPrefix}-${cur}-std`} className="text-xs text-muted-foreground">Standard licence</Label>
            {priceSelect(cur, `${idPrefix}-${cur}-std`, std, (v) => set({ [k.std]: v, [k.ext]: v != null && ext != null && ext > v ? ext : null }))}
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${idPrefix}-${cur}-ext`} className="text-xs text-muted-foreground">Extended licence</Label>
            {priceSelect(cur, `${idPrefix}-${cur}-ext`, ext, (v) => set({ [k.ext]: v }), std ?? 0)}
          </div>
        </div>
      </fieldset>
    );
  };
  return <div className={compact ? "space-y-3" : "space-y-4"}>{CURRENCIES.map(priceRow)}</div>;
}

export const PRICE_HELP = "Set a ₹ price, a $ price, or both. They are separate prices, not a conversion: buyers pay in the currency you set, and choose when you set both. Standard covers everyday use such as websites, social media and small print runs. Extended also covers products for sale and large print runs. Pick each price from the list.";

/** Title, description, tags, ₹ and $ prices, releases — shared by the upload form and the edit dialog.
 *  `priceNote`: a line under the prices (Edit: "A new price works at once."). */
export function DetailsFields({ d, set, steps, idPrefix, priceNote }: {
  d: PhotoDetails & { tagText: string }; set: (p: Partial<PhotoDetails & { tagText: string }>) => void; steps: Steps; idPrefix: string; priceNote?: string;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-title`}>Title</Label>
        <Input id={`${idPrefix}-title`} value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-desc`}>Description (optional)</Label>
        <Textarea id={`${idPrefix}-desc`} value={d.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} rows={3}
          placeholder="For example: where and when you took it." />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-tags`}>Tags (optional, separated by commas)</Label>
        <Input id={`${idPrefix}-tags`} value={d.tagText} onChange={(e) => set({ tagText: e.target.value })} placeholder="For example: street, kolkata" />
      </div>
      <PriceRows d={d} set={set} steps={steps} idPrefix={idPrefix} />
      {priceNote && <p className="text-sm text-muted-foreground">{priceNote}</p>}
      <p className="text-xs text-muted-foreground">{PRICE_HELP}</p>
      <div className="space-y-2">
        <div className="flex items-start gap-2">
          <Checkbox id={`${idPrefix}-model`} checked={d.model_release} onCheckedChange={(v) => set({ model_release: v === true })} className="mt-0.5" />
          <Label htmlFor={`${idPrefix}-model`} className="text-sm font-normal leading-snug">People can be recognised in this photo and I have their signed permission (model release).</Label>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox id={`${idPrefix}-prop`} checked={d.property_release} onCheckedChange={(v) => set({ property_release: v === true })} className="mt-0.5" />
          <Label htmlFor={`${idPrefix}-prop`} className="text-sm font-normal leading-snug">Private property or artwork is the main subject and I have the owner's signed permission (property release).</Label>
        </div>
      </div>
    </div>
  );
}

/** The shop's categories that can be chosen (Admin → Marketplace → Categories), and a chosen one that was switched off. */
export function useCategories(value = "") {
  return useShop().page.cats.filter((c) => c.on || c.id === value);
}

/** The category. Required when the shop has categories (item 57): `error` shows "A category is needed." in red. */
export function CategoryField({ id, value, onChange, label = "Category", error, wide = false }: {
  id: string; value: string; onChange: (v: string) => void; label?: string; error?: string | null; wide?: boolean;
}) {
  const cats = useCategories(value);
  if (!cats.length) return null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined}
          className={cn(wide ? "w-full" : "w-full sm:w-64", error && "mpm-bad-field")}><SelectValue placeholder="Choose one" /></SelectTrigger>
        <SelectContent className={MP_THEME}>{cats.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
      </Select>
      {error && <p id={`${id}-err`} className="mpm-bad-text text-sm">{error}</p>}
    </div>
  );
}

export const CATEGORY_NEEDED = "A category is needed.";

export function checkDetails(d: PhotoDetails): string | null {
  if (d.title.trim().length < 2) return "Give the photo a title (2 to 120 characters).";
  return checkPrices(d);
}

/** The price rules of the database (mp_check_details), said before anything is sent. */
export function checkPrices(d: PricePairs): string | null {
  for (const cur of CURRENCIES) {
    const std = licencePrice(d, cur, "standard");
    const ext = licencePrice(d, cur, "extended");
    if ((std == null) !== (ext == null)) return `Choose both ${CURRENCY_SIGN[cur]} prices, or set both to "Not sold in ${CURRENCY_SIGN[cur]}".`;
    if (std != null && ext != null && ext <= std) return "The Extended price must be higher than the Standard price.";
  }
  if (!currenciesOf(d).length) return "Give a ₹ price, a $ price, or both.";
  return null;
}

/** Our team asks for another price. Nothing changes until the photographer says yes. */
export function PriceQuestion({ ask, onDone }: { ask: NonNullable<MyPhoto["price_ask"]>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const answer = async (yes: boolean) => {
    setBusy(true);
    try { await answerPrice(ask.id, yes); toast({ title: yes ? "The new price is set" : "Your price stays" }); onDone(); }
    catch (e) { toast({ title: "Not saved", description: marketErrorText(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-primary/50 bg-primary/5 p-3 text-sm">
      <p className="font-semibold">We ask for another price</p>
      {currenciesOf(ask).map((cur) => (
        <p key={cur} className="tabular-nums">Standard {formatPrice(licencePrice(ask, cur, "standard")!, cur)}, Extended {formatPrice(licencePrice(ask, cur, "extended")!, cur)}</p>
      ))}
      {ask.note && <p className="text-muted-foreground">“{ask.note}”</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void answer(true)}>Yes, change it</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer(false)}>No, keep my price</Button>
      </div>
    </div>
  );
}
