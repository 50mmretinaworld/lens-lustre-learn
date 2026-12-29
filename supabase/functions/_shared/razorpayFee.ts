/**
 * Razorpay answer shape + the fee rule for the Photo Marketplace (step 4, SQL 20261224_8040).
 * No imports on purpose: the app's tests check this money rule directly (src/lib/marketplace/__tests__).
 */

/** The fields of Razorpay answers we read (order, payment, payment list, error). Everything is optional: never trust a shape. */
export interface RzpBody {
  id?: string;
  order_id?: string;
  status?: string;
  amount?: number;
  currency?: string;
  method?: string;
  international?: boolean;
  fee?: number | null;
  tax?: number | null;
  base_amount?: number;
  base_currency?: string;
  amount_refunded?: number;
  /** Our own notes on a payment or refund (mp-refund writes notes.mp_order = the order id, SQL 20261229_8270). */
  notes?: Record<string, string | undefined>;
  payment_id?: string;
  items?: RzpBody[];
  error?: { description?: string };
}

/**
 * The fee and the GST inside it, in the smallest unit of the ORDER's currency.
 * Razorpay reports fee / tax in the settlement currency (₹). For a $ payment it also reports base_amount (the ₹
 * value of that payment), so the fee is turned into cents by that payment's own ratio — never by a guessed rate.
 * null = Razorpay has not reported the fee yet (ask again shortly).
 */
export function feeInOrderCurrency(p: RzpBody | null): { fee: number; tax: number } | null {
  if (p == null || p.fee == null || p.tax == null) return null;
  const fee = Number(p.fee);
  const tax = Number(p.tax);
  if (!Number.isFinite(fee) || !Number.isFinite(tax) || fee < 0 || tax < 0) return null;
  const cur = String(p.currency ?? "").toUpperCase();
  const base = Number(p.base_amount);
  if (cur !== "INR" && Number.isFinite(base) && base > 0 && String(p.base_currency ?? "INR").toUpperCase() === "INR") {
    const amount = Number(p.amount);
    return { fee: Math.round((fee * amount) / base), tax: Math.round((tax * amount) / base) };
  }
  return { fee, tax };
}
