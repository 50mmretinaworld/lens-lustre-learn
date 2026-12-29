/**
 * Admin → Marketplace → Prices and money: "Money by month" (item 34) and "Settings before now" (item 69), drawing
 * "Admin: Prices and money"; SQL 20261229_8270 (admin_mp_money_months, admin_mp_settings_history).
 * ₹ and $ stay apart: a cell shows ₹ first and $ beside it in months that have $ sales.
 */
import "@/styles/mp-F.css";
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { moneyMonths, monthsCsv, settingsHistory, type MoneyMonth, type SavedSettings } from "@/lib/marketplace/adminMoney";
import { marketErrorText, updateSettings, type MarketSettings, type SettingsPatch } from "@/lib/marketplace/api";
import { downloadCsv } from "@/lib/marketplace/csv";
import { formatMinor, type Currency } from "@/lib/marketplace/money";
import { Box, Btn, Hint, Tag } from "./fields";

type Key = "paid" | "fee" | "commission" | "photographer" | "refunded" | "held" | "to_wallets";
/** The drawn columns after Month: Paid, Ours, Photographers (money amounts, not names). */
const COLS: Key[] = ["paid", "commission", "photographer"];
const monthWord = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** The rows of one month: ₹ and $ as they came. */
function byMonth(rows: MoneyMonth[]): [string, Partial<Record<Currency, MoneyMonth>>][] {
  const m = new Map<string, Partial<Record<Currency, MoneyMonth>>>();
  for (const r of rows) m.set(r.month, { ...(m.get(r.month) ?? {}), [r.currency]: r });
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}
function both(x: Partial<Record<Currency, MoneyMonth>>, k: Key): string {
  const w = [formatMinor(x.inr?.[k] ?? 0, "inr")];
  if (x.usd?.[k]) w.push(formatMinor(x.usd[k], "usd"));   // dollars beside the rupees only when there are any
  return w.join(" · ");
}

export function MoneyByMonth() {
  const [rows, setRows] = useState<MoneyMonth[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { moneyMonths(24).then(setRows, (e) => { setErr(marketErrorText(e)); setRows([]); }); }, []);
  const months = rows ? byMonth(rows) : [];
  return (
    <Box title="Money by month">
      {!rows ? <Loader2 className="animate-spin" aria-label="Loading" /> : err ? <Hint>{err}</Hint> : !months.length ? <Hint>No sales yet.</Hint> : (
        <div className="mpf-tw">
          <table className="mpf-mt">
            <thead><tr><th>Month</th><th>Paid</th><th>Ours</th><th>Photographers</th></tr></thead>
            {months.map(([m, x]) => (
              <tbody key={m}>
                <tr><td>{monthWord(m)}</td>{COLS.map((k) => <td key={k}>{both(x, k)}</td>)}</tr>
                <tr className="mpf-more"><td colSpan={4}>
                  <small>Payment fee {both(x, "fee")}. Money given back {both(x, "refunded")}. Held {both(x, "held")}. Sent to Wallets {both(x, "to_wallets")}
                    {(x.inr?.wallet_usd || x.usd?.wallet_usd) ? ` (${formatMinor(Math.round(((x.inr?.wallet_usd ?? 0) + (x.usd?.wallet_usd ?? 0)) * 100), "usd")} in Wallets)` : ""}.</small>
                </td></tr>
              </tbody>
            ))}
          </table>
        </div>
      )}
      <Btn className="b mpf-start" disabled={!rows?.length} onClick={() => void downloadCsv("50mm-money-by-month.csv", monthsCsv(rows ?? [])).catch((e) => toast({ title: marketErrorText(e), variant: "destructive" }))}>Download</Btn>
    </Box>
  );
}

/** What "Put this back" restores: the settings this page saves. */
const BACK_KEYS = ["commission_pct", "commission_pct_usd", "coupon_max_pct", "hold_days", "max_original_mb", "max_photos_per_seller", "price_steps", "price_steps_usd", "remove_gps"] as const;
export function backPatch(old: Record<string, unknown>, now: MarketSettings): SettingsPatch {
  const p: Record<string, unknown> = {};
  for (const k of BACK_KEYS) {
    const v = old[k];
    if (v === undefined || v === null) continue;
    const value = Array.isArray(v) ? v.map(Number) : typeof now[k] === "boolean" ? v === true : Number(v);
    if (JSON.stringify(value) !== JSON.stringify(now[k])) p[k] = value;
  }
  return p as SettingsPatch;
}
/** "Commission 20%, held 60 days" ("20% on ₹, 25% on $" when they differ). */
export function settingsWords(s: Record<string, unknown>): string {
  const inr = Number(s.commission_pct), usd = Number(s.commission_pct_usd ?? s.commission_pct);
  return `Commission ${inr === usd ? `${inr}%` : `${inr}% on ₹, ${usd}% on $`}, held ${Number(s.hold_days)} days`;
}
const OTHER = { price_steps: "other ₹ prices", price_steps_usd: "other $ prices", coupon_max_pct: "largest coupon", max_original_mb: "largest file", max_photos_per_seller: "photos for each photographer", remove_gps: "GPS switch" } as const;
/** What else is not as now, so two rows with the same commission can be told apart: ". Also: other ₹ prices, largest coupon 40%". */
export function otherWords(old: Record<string, unknown>, now: MarketSettings): string {
  const p = backPatch(old, now) as Record<string, unknown>;
  const w = (Object.keys(OTHER) as (keyof typeof OTHER)[]).filter((k) => k in p).map((k) => {
    const v = p[k];
    return Array.isArray(v) ? OTHER[k] : typeof v === "boolean" ? `${OTHER[k]} ${v ? "on" : "off"}` : `${OTHER[k]} ${v}${k === "coupon_max_pct" ? "%" : k === "max_original_mb" ? " MB" : ""}`;
  });
  return w.length ? `. Also: ${w.join(", ")}` : "";
}

export function SettingsBefore({ saved, onBack }: { saved: MarketSettings; onBack: (s: MarketSettings) => void }) {
  const [rows, setRows] = useState<SavedSettings[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => settingsHistory(30).then(setRows, (e) => { setErr(marketErrorText(e)); setRows([]); }), []);
  // a save on this page makes a new "Now"
  useEffect(() => { void load(); }, [load, saved.updated_at]);
  const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const back = async (r: SavedSettings) => {
    const p = backPatch(r.settings, saved);
    if (!Object.keys(p).length) { toast({ title: "These settings are in use already" }); return; }
    setBusy(r.saved_at); setErr(null);
    try {
      onBack(await updateSettings(p));
      toast({ title: "Put back", description: "New sales use these settings. Past sales keep the numbers they were sold with." });
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  };
  const by = (r: SavedSettings) => r.saved_by ? <MemberName userId={r.saved_by} name={r.saved_by_name ?? "Deleted account"} /> : <>50mm Retina World</>;
  return (
    <Box title="Settings before now">
      {err && <Hint>{err}</Hint>}
      {!rows ? <Loader2 className="animate-spin" aria-label="Loading" /> : (
        <ul className="rows mpf-set">{rows.map((r, i) => (
          <li key={r.saved_at}>
            <div className="gr"><b>{settingsWords(r.settings)}</b><small>{i === 0 ? "Now. " : ""}Saved by {by(r)}, {day(r.saved_at)}{i > 0 && otherWords(r.settings, saved)}</small></div>
            {i === 0 ? <Tag tone="ok">In use</Tag> : <Btn disabled={busy !== null} onClick={() => void back(r)}>{busy === r.saved_at && <Loader2 className="animate-spin" size={18} aria-hidden />}Put this back</Btn>}
          </li>
        ))}</ul>
      )}
    </Box>
  );
}
