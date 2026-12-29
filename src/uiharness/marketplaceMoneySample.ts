/**
 * UI harness — Admin → Marketplace unit F (SQL 20261229_8270): Orders, Coupons, money by month, earlier settings and the
 * Sales box, answered as the SQL would. Synthetic names only. Only while the marketplace sample is on
 * (scene screen-admin-marketplace?mp=mp_orders | mp_coupons | mp_money | marketplace).
 */
import { marketplaceSampleOn, sampleMarketSettings } from "./marketplaceSample";

const on = <T>(f: (b: Record<string, unknown>) => T, off: unknown) => (b: Record<string, unknown>) => (marketplaceSampleOn() ? f(b) : off);
const pic = (n: number) => `market/preview/00000000-0000-4000-8000-0000000000d${n}.webp`;
const at = (daysAgo: number, h = 12, m = 34) => new Date(Date.UTC(2026, 11, 29 - daysAgo, h, m)).toISOString();
const day = (daysAgo: number) => at(daysAgo).slice(0, 10);

const base = {
  channel: "web", gateway: "razorpay", tax_minor: null, discount_pct: 0, coupon_code: null, commission_pct: 20, downloads: 0, hold_until: null, released_at: null,
  wallet_usd: null, usd_rate: null, refunded_at: null, refund_note: null, gateway_order_id: null, gateway_payment_id: null, buyer_id: "00000000-0000-4000-8000-0000000000b1",
  buyer_name: "Mira Paul", seller_id: "00000000-0000-4000-8000-0000000000a1", seller_name: "Asha Rao", voided: false, mailed_at: null, refund: null,
  paid_minor: null, fee_minor: null, commission_minor: null, photographer_minor: null, licence_no: null, paid_at: null,
};
const ORDERS = [
  { ...base, id: "8c1f27aa-5d1e-4c2a-9f10-27aa00000001", created_at: at(1, 12, 34), status: "paid", title: "Childhood", photo_id: "00000000-0000-4000-8000-0000000000d1", preview_key: pic(1),
    licence: "extended", currency: "inr", shown_minor: 9900, due_minor: 9900, paid_minor: 9900, fee_minor: 234, commission_minor: 1980, photographer_minor: 7686,
    licence_no: "50MM-2026-000042-4F2A", downloads: 2, paid_at: at(1, 12, 35), hold_until: at(-58), gateway_order_id: "order_Q27aBcDeFgHiJk", gateway_payment_id: "pay_Q27hd8xYz12345" },
  { ...base, id: "9d2e41b0-0000-4000-8000-000000000002", created_at: at(2, 9), status: "created", title: "Desert Dunes", photo_id: "00000000-0000-4000-8000-0000000000d7", preview_key: pic(7),
    licence: "extended", currency: "usd", shown_minor: 1000, due_minor: 1000, buyer_name: "Farid Khan", buyer_id: "00000000-0000-4000-8000-0000000000b2" },
  { ...base, id: "ab12c3d4-0000-4000-8000-000000000003", created_at: at(5, 15), status: "expired", title: "Tea hills", photo_id: "00000000-0000-4000-8000-0000000000d4", preview_key: pic(4),
    licence: "standard", currency: "inr", shown_minor: 34900, due_minor: 34900, buyer_name: "Ravi Sen", buyer_id: "00000000-0000-4000-8000-0000000000b3" },
  { ...base, id: "c0ffee12-0000-4000-8000-000000000004", created_at: at(9, 8), status: "released", title: "Kingfisher dive", photo_id: "00000000-0000-4000-8000-0000000000d5", preview_key: pic(5),
    licence: "standard", currency: "inr", shown_minor: 99900, due_minor: 79920, discount_pct: 20, coupon_code: "SPRING20", paid_minor: 79920, fee_minor: 1886, commission_minor: 19980,
    photographer_minor: 58054, licence_no: "50MM-2026-000031-K7PQ", downloads: 1, paid_at: at(9, 8), hold_until: at(2), released_at: at(2), wallet_usd: 6.95, usd_rate: 83.5,
    gateway_order_id: "order_Q19aBcDeFgHiJk", gateway_payment_id: "pay_Q19Lm3nOp45678" },
];
const SUMS = [
  { currency: "inr", n: 31, paid: 1248000, fee: 29500, commission: 249600, photographer: 968900 },
];

const SETTINGS = sampleMarketSettings;

export const MARKET_MONEY_RPCS: Record<string, (b: Record<string, unknown>) => unknown> = {
  admin_mp_orders_list: on((b) => {
    const tab = String(b._tab ?? "all");
    const q = String(b._q ?? "").toLowerCase();
    const rows = ORDERS.filter((o) => (tab === "all" || (tab === "paid" ? ["paid", "released"].includes(o.status) : o.status === tab))
      && (!q || [o.id, o.title, o.buyer_name, o.gateway_payment_id ?? "", o.licence_no ?? ""].join(" ").toLowerCase().includes(q.replace("-", ""))));
    return { total: rows.length, counts: { all: 4, paid: 2, created: 1, expired: 7, refunded: 0 }, sums: SUMS, rows };
  }, { total: 0, counts: { all: 0, paid: 0, created: 0, expired: 0, refunded: 0 }, sums: [], rows: [] }),
  admin_mp_sales: on((b) => {
    const from = new Date(`${String(b._from)}T00:00:00Z`), to = new Date(`${String(b._to)}T00:00:00Z`);
    const len = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    const shape = [20, 35, 15, 60, 42, 70, 30, 88, 55, 40, 95, 62];
    const days = Array.from({ length: len }, (_, i) => {
      const d = new Date(from.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      const n = Math.round(shape[i % shape.length] / 20);
      return { day: d, n, inr: n * 39900, usd: 0 };
    });
    return { days, now: { n: 31, inr: 1248000, usd: 0 }, before: { n: 26, inr: 1010000, usd: 0 } };
  }, { days: [], now: { n: 0, inr: 0, usd: 0 }, before: { n: 0, inr: 0, usd: 0 } }),
  admin_mp_coupons: on(() => [
    { id: "00000000-0000-4000-8000-0000000000c1", code: "SPRING20", pct: 20, starts_at: at(30), ends_at: at(-22), max_uses: null, note: null, ended_at: null, created_at: at(30), accepted: 6, declined: 1, uses: 14, offer: "Spring offer", listed: true },
    { id: "00000000-0000-4000-8000-0000000000c2", code: "HOLI20", pct: 20, starts_at: at(-63), ends_at: at(-81), max_uses: 100, note: null, ended_at: null, created_at: at(1), accepted: 2, declined: 0, uses: 0, offer: null, listed: true },
    ...[1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-0000000000e${i}`, code: `OLD${i}0`, pct: 10, starts_at: at(90 + i), ends_at: at(60 + i), max_uses: null, note: null, ended_at: null, created_at: at(90 + i), accepted: 1, declined: 0, uses: i, offer: null, listed: true })),
  ], []),
  admin_mp_coupon_totals: on(() => [{ coupon_id: "00000000-0000-4000-8000-0000000000c1", uses: 14, off_inr: 118000, off_usd: 0 }], []),
  admin_mp_coupon_orders: on(() => [
    { id: "o1", paid_at: at(3), title: "Childhood", photo_id: null, preview_key: pic(1), currency: "inr", shown_minor: 9900, paid_minor: 7920, off_minor: 1980, buyer_id: "00000000-0000-4000-8000-0000000000b1", buyer_name: "Mira Paul" },
    { id: "o2", paid_at: at(6), title: "Kingfisher dive", photo_id: null, preview_key: pic(5), currency: "inr", shown_minor: 99900, paid_minor: 79920, off_minor: 19980, buyer_id: "00000000-0000-4000-8000-0000000000b2", buyer_name: "Farid Khan" },
  ], []),
  admin_mp_coupon_save: () => "00000000-0000-4000-8000-0000000000c9",
  admin_mp_money_months: on(() => [
    { month: day(0).slice(0, 8) + "01", currency: "inr", n: 31, paid: 1248000, fee: 29500, commission: 249600, photographer: 968900, refunded: 0, held: 968900, to_wallets: 0, wallet_usd: 0 },
    { month: "2026-11-01", currency: "inr", n: 20, paid: 821000, fee: 19400, commission: 164200, photographer: 637200, refunded: 49900, held: 0, to_wallets: 637200, wallet_usd: 76.31 },
    { month: "2026-11-01", currency: "usd", n: 1, paid: 1000, fee: 40, commission: 200, photographer: 760, refunded: 0, held: 0, to_wallets: 760, wallet_usd: 7.6 },
    { month: "2026-10-01", currency: "inr", n: 9, paid: 396000, fee: 9300, commission: 79200, photographer: 307500, refunded: 0, held: 0, to_wallets: 307500, wallet_usd: 36.83 },
  ], []),
  admin_mp_settings_history: on(() => [
    { saved_at: SETTINGS.updated_at, saved_by: "00000000-0000-4000-8000-0000000000a9", saved_by_name: "Site Admin", settings: SETTINGS },
    { saved_at: at(5, 10), saved_by: "00000000-0000-4000-8000-0000000000a9", saved_by_name: "Site Admin", settings: { ...SETTINGS, commission_pct: 15, commission_pct_usd: 15 } },
  ], []),
};
