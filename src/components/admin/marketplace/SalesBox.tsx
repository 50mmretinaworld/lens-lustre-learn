/**
 * Admin → Marketplace → Dashboard: the Sales box (drawing "Admin: Dashboard", item 59; SQL 20261229_8270 admin_mp_sales).
 * 7 / 30 / 90 days or This month; the money (₹ first, $ beside it when there are any) and the licences sold, compared with
 * the same number of days just before. A day's bar opens Orders for that day. Its own file: the rest of the Dashboard
 * is built elsewhere.
 */
import "@/styles/mp-F.css";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { compareWords, periodDays, sales, type Sales, type SalesPeriod } from "@/lib/marketplace/adminMoney";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { Box, Hint, Tabs } from "./fields";

const PERIODS: [SalesPeriod, string][] = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["month", "This month"]];
const dayWord = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export default function SalesBox() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<SalesPeriod>("30");
  const [d, setD] = useState<Sales | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    const { from, to } = periodDays(period);
    setErr(null);
    sales(from, to).then((x) => { if (on) setD(x); }, (e) => { if (on) setErr(marketErrorText(e)); });
    return () => { on = false; };
  }, [period]);

  const most = Math.max(1, ...(d?.days ?? []).map((x) => x.n));
  const money = d ? [formatMinor(d.now.inr, "inr"), ...(d.now.usd ? [formatMinor(d.now.usd, "usd")] : [])].join(" · ") : "";
  const cmp = d ? compareWords(d.now.n, d.before.n) : null;
  const dayMoney = (x: Sales["days"][number]) => [x.inr ? formatMinor(x.inr, "inr") : "", x.usd ? formatMinor(x.usd, "usd") : ""].filter(Boolean).join(" and ");
  return (
    <Box title="Sales" action={<Tabs<SalesPeriod> label="Sales period" value={period} onPick={setPeriod} options={PERIODS} />}>
      <div className="mpf mpf-sales">
        {err ? <Hint>{err}</Hint> : !d ? <Loader2 className="animate-spin" aria-label="Loading sales" /> : (
          <>
            <div className="mpf-big"><b>{money}</b> {d.now.n} {d.now.n === 1 ? "licence" : "licences"}{cmp && <span className={cmp.tone ? `tag ${cmp.tone}` : "tag"}>{cmp.text}</span>}</div>
            <div className="mpf-bars">
              {d.days.map((x) => (
                <button key={x.day} type="button" title={`${dayWord(x.day)}: ${x.n}`} aria-label={`${dayWord(x.day)}: ${x.n} ${x.n === 1 ? "licence" : "licences"}${x.n ? `, ${dayMoney(x)}` : ""}. Open its orders`}
                  onClick={() => navigate(`/admin/mp_orders?from=${x.day}&to=${x.day}`)}>
                  <i style={{ height: `${Math.max(2, (x.n / most) * 100)}%` }} />
                </button>
              ))}
            </div>
            <small>Press a day to open its orders.</small>
          </>
        )}
      </div>
    </Box>
  );
}
