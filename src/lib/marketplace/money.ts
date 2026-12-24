/**
 * Photo Marketplace — the Owner's money rule (24 Dec 2026), the SAME arithmetic as the database's
 * mp_money_split() (20261224_8000). The database is the one that counts real money; this copy only draws the
 * "what each side gets" examples on the Admin and seller screens.
 *
 *   commission   = commission% × SHOWN price            (50mm's share is always counted on the shown price)
 *   received     = paid − payment fee                    (Razorpay on the website, Apple / Google in the apps)
 *   photographer = received − commission                 (a coupon therefore comes only out of the photographer's share)
 *
 * Everything is in paise (whole numbers), so nothing drifts by a paisa.
 */

export interface MoneySplit {
  commissionPaise: number;
  receivedPaise: number;
  photographerPaise: number;
}

export class MoneyError extends Error {
  constructor(readonly code: "bad_input" | "paid_over_shown" | "fee_over_paid" | "below_zero", message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

const isWhole = (n: number) => Number.isSafeInteger(n);

export function moneySplit(shownPaise: number, paidPaise: number, feePaise: number, commissionPct: number): MoneySplit {
  if (!isWhole(shownPaise) || !isWhole(paidPaise) || !isWhole(feePaise) || !Number.isFinite(commissionPct)
      || shownPaise <= 0 || paidPaise <= 0 || feePaise < 0 || commissionPct < 0 || commissionPct > 50) {
    throw new MoneyError("bad_input", "bad input");
  }
  if (paidPaise > shownPaise) throw new MoneyError("paid_over_shown", "paid is more than the shown price");
  if (feePaise > paidPaise) throw new MoneyError("fee_over_paid", "fee is more than the amount paid");
  // commission% has at most 2 decimals (numeric(5,2)): work in hundredths of a percent to stay whole.
  const commissionPaise = Math.round((shownPaise * Math.round(commissionPct * 100)) / 10_000);
  const receivedPaise = paidPaise - feePaise;
  const photographerPaise = receivedPaise - commissionPaise;
  if (photographerPaise < 0) throw new MoneyError("below_zero", "the photographer share would be below zero");
  return { commissionPaise, receivedPaise, photographerPaise };
}

/** ₹88 · ₹87.64 · ₹1,499 (Indian grouping). */
export function formatRupees(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const r = rupees.toLocaleString("en-IN");
  return `${neg ? "−" : ""}₹${p ? `${r}.${String(p).padStart(2, "0")}` : r}`;
}

/** $6 · $6.50 · $1,200 (from cents). */
export function formatDollars(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const d = Math.floor(abs / 100);
  const c = abs % 100;
  const s = d.toLocaleString("en-US");
  return `${neg ? "−" : ""}$${c ? `${s}.${String(c).padStart(2, "0")}` : s}`;
}

/**
 * Two currencies (Owner 24 Dec, SQL 20261224_8030): every photo has a ₹ price and a $ price set SEPARATELY by the
 * photographer — never a conversion. Either may be missing (never both). ₹ list prices are whole rupees, $ list
 * prices are cents; money amounts (orders, shares) are always in the smallest unit (paise / cents).
 */
export type Currency = "inr" | "usd";
export const CURRENCIES: readonly Currency[] = ["inr", "usd"];
export const CURRENCY_WORDS: Record<Currency, string> = { inr: "₹ Rupees", usd: "$ US dollars" };
export const CURRENCY_SIGN: Record<Currency, string> = { inr: "₹", usd: "$" };

/** An amount in the smallest unit: paise for ₹, cents for $. */
export function formatMinor(minor: number, cur: Currency): string {
  return cur === "inr" ? formatRupees(minor) : formatDollars(minor);
}

/** A LIST price as stored: ₹ in whole rupees, $ in cents. */
export function formatPrice(value: number, cur: Currency): string {
  return cur === "inr" ? formatRupees(value * 100) : formatDollars(value);
}

/** A list price → the smallest unit (₹199 → 19900 paise; $ is already in cents). */
export const priceToMinor = (value: number, cur: Currency): number => (cur === "inr" ? value * 100 : value);

export interface PricePairs {
  price_std: number | null;
  price_ext: number | null;
  price_std_usd: number | null;
  price_ext_usd: number | null;
}
export type Licence = "standard" | "extended";

/** Which currencies a photo is sold in, ₹ first. */
export function currenciesOf(p: PricePairs): Currency[] {
  const out: Currency[] = [];
  if (p.price_std != null && p.price_ext != null) out.push("inr");
  if (p.price_std_usd != null && p.price_ext_usd != null) out.push("usd");
  return out;
}

/** The list price of one licence in one currency, or null when the photo is not sold in it. */
export function licencePrice(p: PricePairs, cur: Currency, licence: Licence): number | null {
  if (cur === "inr") return licence === "standard" ? p.price_std : p.price_ext;
  return licence === "standard" ? p.price_std_usd : p.price_ext_usd;
}

/** "₹199 · $2" — the Standard price in every currency the photo is sold in. */
export function fromPrices(p: PricePairs): string {
  return currenciesOf(p).map((c) => formatPrice(licencePrice(p, c, "standard")!, c)).join(" · ");
}

/** Database numbers arrive as numbers or strings; null stays null. */
export const numOrNull = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

/** Razorpay's usual charge: 2% plus 18% GST on that fee = 2.36% of what the buyer pays (examples only;
 *  real sales use the fee Razorpay reports for that payment). */
export const RAZORPAY_EXAMPLE_PCT = 2.36;

export interface ExampleRow {
  label: string;
  shownPaise: number;
  paidPaise: number;
  feePaise: number;
  split: MoneySplit | null;   // null = refused (share would go below zero)
}

/** The Admin → Settings example table for one shown price, with the settings being edited. */
export function exampleRows(shownRupees: number, commissionPct: number, storeFeePct: number, couponPct: number): ExampleRow[] {
  const shown = Math.round(shownRupees * 100);
  const coupon = Math.round(shown * (100 - couponPct) / 100);
  const rows: Array<[string, number, number]> = [
    ["Website", shown, Math.round(shown * RAZORPAY_EXAMPLE_PCT / 100)],
    [`Website + ${couponPct}% coupon`, coupon, Math.round(coupon * RAZORPAY_EXAMPLE_PCT / 100)],
    ["Android / iPhone app", shown, Math.round(shown * storeFeePct / 100)],
    [`App + ${couponPct}% coupon`, coupon, Math.round(coupon * storeFeePct / 100)],
  ];
  return rows.map(([label, paid, fee]) => {
    let split: MoneySplit | null = null;
    try { split = moneySplit(shown, paid, fee, commissionPct); } catch { split = null; }
    return { label, shownPaise: shown, paidPaise: paid, feePaise: fee, split };
  });
}
