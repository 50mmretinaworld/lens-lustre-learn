/** Admin → Marketplace: Dashboard, Collections (order), Orders (its own file, OrdersTab) and History. */
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Image as ImageIcon, LayoutGrid, Loader2, Lock, Megaphone, Tag as TagIcon, TicketPercent, type LucideIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { dashboard, pageVersion, type Dashboard } from "@/lib/marketplace/adminPage";
import { adminAudit, AUDIT_WORDS, marketErrorText, type AuditRow } from "@/lib/marketplace/api";
import CollectionsTab from "./CollectionsTab";
import { useDraft } from "./draft";
import { Box, Btn, Hint, Picture } from "./fields";
import SalesBox from "./SalesBox";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const Wait = () => <Loader2 className="animate-spin" aria-label="Loading" />;
const Bad = ({ children }: { children: ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

// ── Dashboard ──
export function HomePage({ go }: { go: (page: string, tab?: string) => void }) {
  const [d, setD] = useState<Dashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { dashboard().then(setD, (e) => setErr(marketErrorText(e))); }, []);
  if (err) return <Bad>{err}</Bad>;
  if (!d) return <Wait />;
  const todo = (page: string, n: number, title: string, note: string) => (
    <button type="button" className="todo" onClick={() => go(page)}><strong>{n}</strong><span>{title}<small>{note}</small></span><ChevronRight size={20} aria-hidden /></button>
  );
  const quick: [LucideIcon, string, string, string?][] = [
    [ImageIcon, "Change the top photo", "page", "top"], [Megaphone, "Write a notice", "page", "notice"], [TagIcon, "Change the topics", "search"],
    [LayoutGrid, "Make a collection", "colls"], [TicketPercent, "Make a coupon", "coupons"], [Lock, "Open or close the shop", "who"],
  ];
  return (
    <>
      <div className="g2">
        <Box title="Waiting for you">
          {todo("photos", d.photos, "photos to check", d.photos_oldest ? `Oldest came in ${stamp(d.photos_oldest)}` : "Nothing is waiting")}
          {todo("people", d.sellers, "photographers to check", "ID and bank name")}
          {todo("copies", d.copies + d.reports, "copies and reports", "Each needs a decision")}
        </Box>
        <SalesBox />
      </div>
      <Box title="Quick changes"><div className="quick">{quick.map(([Icon, t, p, tab]) => <button key={t} type="button" onClick={() => go(p, tab)}><Icon size={22} aria-hidden />{t}</button>)}</div></Box>
      <Box title="Best sellers">
        {d.best.length ? <div className="best">{d.best.map((p) => <button key={p.id} type="button" onClick={() => go(`photos?edit=${encodeURIComponent(p.id)}`)}><Picture value={p.preview_key} /><b>{p.title}</b><small>{p.sold} sold</small></button>)}</div> : <Hint>No photo has been sold yet.</Hint>}
      </Box>
    </>
  );
}

// ── Collections: one list (order, cover, name, count, Edit, on/off) and the box to make or edit one ──
export function CollectionsPage() {
  return <CollectionsTab />;
}

// ── Orders: its own file (search, days, totals, pages, one order, money back) ──
export { OrdersPage } from "./OrdersTab";

// ── History ──
export function HistoryPage() {
  const d = useDraft();
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { adminAudit(200).then(setRows, (e) => { setErr(marketErrorText(e)); setRows([]); }); }, []);
  const back = async (id: number) => {
    try { d.load(await pageVersion(id)); toast({ title: "Put back", description: "Publish it to show it to people." }); } catch (e) { setErr(marketErrorText(e)); }
  };
  return (
    <>
      {err && <Bad>{err}</Bad>}
      <Box title="Versions of the shop page">
        {!d.versions.length && <Hint>The page has not been published from here yet.</Hint>}
        <ul className="rows">{d.versions.map((v, i) => (
          <li key={v.id}><div className="gr"><b>{stamp(v.at)}{i === 0 ? ", shown now" : ""}</b><small>{v.by ?? "50mm Retina World"}{v.note ? `, ${v.note}` : ""}</small></div>{i > 0 && <Btn onClick={() => void back(v.id)}>Put this back</Btn>}</li>
        ))}</ul>
      </Box>
      <Box title="What was done">
        {!rows ? <Wait /> : !rows.length ? <Hint>Nothing yet.</Hint> : (
          <ul className="rows">{rows.map((r) => (
            <li key={r.id}><div className="gr"><span><MemberName userId={r.actor} name={r.actor_name ?? "System"} className="font-medium" /> {AUDIT_WORDS[r.action] ?? r.action}
              {r.target_name && r.target_user !== r.actor && <> <MemberName userId={r.target_user} name={r.target_name} className="font-medium" /></>}</span>
              <small>{stamp(r.at)}{typeof r.detail?.note === "string" && r.detail.note ? ` · “${r.detail.note}”` : ""}</small></div></li>
          ))}</ul>
        )}
      </Box>
    </>
  );
}
