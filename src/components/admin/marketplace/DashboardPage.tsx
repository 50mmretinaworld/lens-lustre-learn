/**
 * Admin → Marketplace → Dashboard (drawing "Admin: Dashboard", Owner approved 29 Dec 2026, items 21 25 58 76;
 * SQL 20261229_8280). On top one search box for photos, photographers, orders and coupons; five tiles that open their
 * lists; "Waiting for you" is read from admin_work_counts, the same count the menu and the bell show.
 */
import "@/styles/mp-G.css";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Image as ImageIcon, LayoutGrid, Loader2, Lock, Megaphone, Tag as TagIcon, TicketPercent, type LucideIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useAdminWork } from "@/hooks/admin/useAdminWork";
import { shopWork, tabOf, waitingWords, workSummary } from "@/lib/admin/workDesk";
import { indiaToday } from "@/lib/marketplace/adminMoney";
import { dashboard, type Dashboard } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { cn } from "@/lib/utils";
import { Box, Hint, Picture } from "./fields";
import { FindBox } from "./FindBox";
import SalesBox from "./SalesBox";

/** "₹2,196", "$12", "₹2,196 + $12"; `zero` when there is nothing. */
const both = (inr: number, usd: number, zero = "") => [inr ? formatMinor(inr, "inr") : "", usd ? formatMinor(usd, "usd") : ""].filter(Boolean).join(" + ") || zero;
const dayWord = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

export function FindAll() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const to = (where: string) => { setQ(""); navigate(where); };
  return (
    <div className="mpg-find">
      <FindBox value={q} onType={setQ} kinds label="Find a photo, photographer, order or coupon" placeholder="#photo number, name, order, payment id or coupon"
        onPhoto={(p) => to(`/admin/mp_photos?edit=${encodeURIComponent(p.id)}`)}
        onPerson={(p) => to(`/admin/mp_people?person=${encodeURIComponent(p.id)}`)}
        onOrder={(o) => to(`/admin/mp_orders?q=${encodeURIComponent(o.id)}&dates=all`)}
        onCoupon={(c) => to(`/admin/mp_coupons?code=${encodeURIComponent(c.code)}`)} />
    </div>
  );
}

export function Tiles({ t }: { t: NonNullable<Dashboard["tiles"]> }) {
  const navigate = useNavigate();
  const today = indiaToday();
  const tiles: { n: ReactNode; words: string; small: string; to: string; bad?: boolean }[] = [
    { n: t.today, words: t.today === 1 ? "order today" : "orders today", small: both(t.today_inr, t.today_usd), to: `/admin/mp_orders?from=${today}&to=${today}&tab=paid` },
    { n: both(t.held_inr, t.held_usd, "₹0"), words: "held for photographers", small: t.next ? `next release ${dayWord(t.next)}` : "", to: "/admin/mp_orders?dates=all&tab=paid&held=1" },
    { n: t.refunds, words: t.refunds === 1 ? "refund to answer" : "refunds to answer", small: "", to: "/admin/mp_orders" },
    { n: t.failed, words: t.failed === 1 ? "upload failed" : "uploads failed", small: "", to: "/admin/mp_photos?state=other" },
    { n: t.late, words: t.late === 1 ? "report late" : "reports late", small: t.late ? "over 24 hours" : "", to: "/admin/mp_copies", bad: t.late > 0 },
  ];
  return (
    <div className="mpg-tl">
      {tiles.map((x) => (
        <button key={x.words} type="button" className={cn(x.bad && "er")} onClick={() => navigate(x.to)}><strong>{x.n}</strong>{x.words}<small>{x.small}</small></button>
      ))}
    </div>
  );
}

export function WaitingBox() {
  const navigate = useNavigate();
  const { items, loading, error } = useAdminWork();
  const rows = shopWork(items);
  return (
    <Box title="Waiting for you">
      {loading ? <Loader2 className="animate-spin" aria-label="Loading" /> : error ? <Hint>{error.message}</Hint> : (
        <>
          {rows.map((i) => (
            <button key={i.key} type="button" className="todo" onClick={() => navigate(`/admin/${tabOf(i)}`)}><strong>{i.n}</strong><span>{waitingWords(i)}</span><ChevronRight size={20} aria-hidden /></button>
          ))}
          {rows.length === 0 ? <Hint>Nothing is waiting.</Hint> : <small>{togetherWords(rows.reduce((a, i) => a + i.n, 0), workSummary(items).total)}</small>}
        </>
      )}
    </Box>
  );
}
/** The bell counts all work of the site; when that is more than the shop's own, the line says both numbers. */
export const togetherWords = (shop: number, all: number) =>
  shop === all ? `Together ${shop}, the same number as in the menu and on the bell.` : `Together ${shop}, the same number as in the menu. The bell shows ${all}: the work of the whole site.`;

export function HomePage({ go }: { go: (page: string, tab?: string) => void }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { dashboard().then(setD, (e) => setErr(marketErrorText(e))); }, []);
  if (err) return <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>;
  if (!d) return <Loader2 className="animate-spin" aria-label="Loading" />;
  const quick: [LucideIcon, string, string, string?][] = [
    [ImageIcon, "Change the top photo", "page", "top"], [Megaphone, "Write a notice", "page", "notice"], [TagIcon, "Change the topics", "search"],
    [LayoutGrid, "Make a collection", "colls"], [TicketPercent, "Make a coupon", "coupons"], [Lock, "Open or close the shop", "who"],
  ];
  return (
    <>
      <FindAll />
      {d.tiles && <Tiles t={d.tiles} />}
      <div className="g2">
        <WaitingBox />
        <SalesBox />
      </div>
      <Box title="Quick changes"><div className="quick">{quick.map(([Icon, t, p, tab]) => <button key={t} type="button" onClick={() => go(p, tab)}><Icon size={22} aria-hidden />{t}</button>)}</div></Box>
      <Box title="Best sellers">
        {d.best.length ? <div className="best">{d.best.map((p) => <button key={p.id} type="button" onClick={() => go(`photos?edit=${encodeURIComponent(p.id)}`)}><Picture value={p.preview_key} /><b>{p.title}</b><small>{p.sold} sold</small></button>)}</div> : <Hint>No photo has been sold yet.</Hint>}
      </Box>
    </>
  );
}
