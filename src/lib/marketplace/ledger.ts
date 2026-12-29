/**
 * Photo sales in the two money lists of the site: the photographer's Wallet and Admin → Transactions.
 *
 * The database writes a wallet line only when a sale leaves its hold (mp_release_run). Until then a paid sale lives in
 * mp_orders alone, so both lists were silent for weeks (Owner, 29 Dec 2026: "no transaction is showing"). These helpers
 * give the lists what the orders already know. Held money is never added to a balance.
 */
import type { Currency } from "./money";
import type { OrderStatus, Sale } from "./orders";
import type { OrderSums } from "./adminMoney";

type State = { status: OrderStatus; hold_until: string | null };

/** "27 Feb 2027" */
export const fullDay = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** What a paid order is doing now, in words. A sale past its day waits for the next run, or for a report about it. */
export function saleState(o: State, now = Date.now()): { words: string; kind: "held" | "sent" | "back" } {
  if (o.status === "refunded") return { words: "Given back to the buyer", kind: "back" };
  if (o.status === "released") return { words: "In Wallet", kind: "sent" };
  return { words: o.hold_until && Date.parse(o.hold_until) > now ? `Held until ${fullDay(o.hold_until)}` : "Held, checked before it is sent", kind: "held" };
}

/** Sales the Wallet has no line for: held ones, and ones given back before they were sent. */
export const salesNotInWallet = (sales: Sale[]): Sale[] =>
  sales.filter((s) => s.status === "paid" || (s.status === "refunded" && !s.released_at));

/** "Childhood, Standard licence" */
export const saleWords = (o: { title: string; licence: string }) => `${o.title}, ${o.licence === "standard" ? "Standard" : "Extended"} licence`;

type Money = Pick<OrderSums, "paid" | "fee" | "commission" | "photographer">;
type Paid = { status: OrderStatus; currency: Currency; paid_minor: number; fee_minor: number; commission_minor: number; photographer_minor: number };

/** Four sums for the payments shown, rupees and dollars apart. Money given back is not counted. */
export function paymentSums(rows: Paid[]): Record<keyof Money, Partial<Record<Currency, number>>> {
  const out: Record<keyof Money, Partial<Record<Currency, number>>> = { paid: {}, fee: {}, commission: {}, photographer: {} };
  for (const r of rows) {
    if (r.status !== "paid" && r.status !== "released") continue;
    const add = (k: keyof Money, v: number) => { out[k][r.currency] = (out[k][r.currency] ?? 0) + v; };
    add("paid", r.paid_minor); add("fee", r.fee_minor); add("commission", r.commission_minor); add("photographer", r.photographer_minor);
  }
  return out;
}
