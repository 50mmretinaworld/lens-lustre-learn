/** Admin → Marketplace: Dashboard, Collections (order), Orders (find, send again, past sales) and History. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Image as ImageIcon, LayoutGrid, Loader2, Lock, Megaphone, Tag as TagIcon, TicketPercent, type LucideIcon } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { toast } from "@/hooks/core/use-toast";
import { dashboard, orderCollections, pageVersion, pastSales, removePastSale, type Dashboard, type PastSale } from "@/lib/marketplace/adminPage";
import { adminAudit, AUDIT_WORDS, marketErrorText, type AuditRow } from "@/lib/marketplace/api";
import { adminCollections, type AdminCollection } from "@/lib/marketplace/collections";
import { formatMinor } from "@/lib/marketplace/money";
import CollectionsTab from "./CollectionsTab";
import { useDraft } from "./draft";
import { Box, Btn, Hint, moved, Picture, Tag, UpDown } from "./fields";
import OrdersTab from "./OrdersTab";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayWord = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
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
  const most = Math.max(1, ...d.days.map((x) => Number(x.n)));
  const total = (k: "n" | "inr" | "usd") => d.days.reduce((a, x) => a + Number(x[k]), 0);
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
        <Box title="Sales, last 14 days">
          <div className="big"><span><b>{formatMinor(total("inr"), "inr")}</b><small>in rupees</small></span><span><b>{formatMinor(total("usd"), "usd")}</b><small>in dollars</small></span><span><b>{total("n")}</b><small>licences sold</small></span></div>
          <div className="bars" role="img" aria-label={`Licences sold each day: ${d.days.map((x) => `${dayWord(x.day)} ${x.n}`).join(", ")}`}>
            {d.days.map((x) => <i key={x.day} style={{ height: `${Math.max(2, (Number(x.n) / most) * 100)}%` }} title={`${dayWord(x.day)}: ${x.n}`} />)}
          </div>
          <div className="ends"><span>{dayWord(d.days[0].day)}</span><span>{dayWord(d.days[d.days.length - 1].day)}</span></div>
        </Box>
      </div>
      <Box title="Quick changes"><div className="quick">{quick.map(([Icon, t, p, tab]) => <button key={t} type="button" onClick={() => go(p, tab)}><Icon size={22} aria-hidden />{t}</button>)}</div></Box>
      <Box title="Best sellers">
        {d.best.length ? <div className="best">{d.best.map((p) => <button key={p.id} type="button" onClick={() => go("photos")}><Picture value={p.preview_key} /><b>{p.title}</b><small>{p.sold} sold</small></button>)}</div> : <Hint>No photo has been sold yet.</Hint>}
      </Box>
    </>
  );
}

// ── Collections ──
export function CollectionsPage() {
  const [rows, setRows] = useState<AdminCollection[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => adminCollections().then(setRows, (e) => setErr(marketErrorText(e))), []);
  useEffect(() => { void load(); }, [load]);
  const move = async (from: number, to: number) => {
    const before = rows!, next = moved(before, from, to);
    setRows(next); setErr(null);
    try { await orderCollections(next.map((c) => c.id)); } catch (e) { setRows(before); setErr(marketErrorText(e)); }
  };
  return (
    <>
      {err && <Bad>{err}</Bad>}
      {rows && rows.length > 1 && (
        <Box title="Order on the shop page">
          <ul className="rows">{rows.map((c, i) => (
            <li key={c.id} className={c.shown ? undefined : "off"}><UpDown i={i} n={rows.length} name={c.name} onMove={(to) => void move(i, to)} />
              <span className="cov"><Picture value={c.photos[0]?.preview_key} /></span><div className="gr"><b>{c.name}</b><small>{c.photos.length === 1 ? "1 photo" : `${c.photos.length} photos`}{c.shown ? "" : ", hidden"}</small></div></li>
          ))}</ul>
          <Hint>This works at once.</Hint>
        </Box>
      )}
      <CollectionsTab onChanged={() => void load()} />
    </>
  );
}

// ── Orders ──
export function OrdersPage() {
  const [q, setQ] = useState("");
  const [past, setPast] = useState<PastSale[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { confirm, dialogProps } = useConfirmAction();
  const load = useCallback(() => pastSales().then(setPast, (e) => setErr(marketErrorText(e))), []);
  useEffect(() => { void load(); }, [load]);
  const w = q.trim().toLowerCase();
  const list = past?.filter((x) => !w || [x.title, x.buyer, x.bill_no].join(" ").toLowerCase().includes(w));
  const remove = async (x: PastSale) => { try { await removePastSale(x.id); toast({ title: "Past sale removed" }); await load(); } catch (e) { setErr(marketErrorText(e)); } };
  return (
    <>
      <div className="tools"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Licence number, buyer or photo" aria-label="Find an order" /></div>
      <OrdersTab query={w} />
      <Hint>Photographer's part = paid, less the payment fee, less our commission on the shown price.</Hint>
      <Box title="Past sales, made outside the site">
        {err && <Bad>{err}</Bad>}
        {list?.length === 0 && <Hint>None. Add one in Photos, Edit, “Add a past sale”.</Hint>}
        <ul className="rows">{list?.map((x) => (
          <li key={x.id}><span className="cov"><Picture value={x.preview_key} /></span>
            <div className="gr"><b>{x.title}</b><small>{x.buyer}, {dayWord(x.sold_on)}, bill {x.bill_no}</small></div><b>{formatMinor(Number(x.amount_minor), x.currency)}</b>
            {x.removed ? <Tag tone="bad">Removed</Tag> : <Btn onClick={() => confirm({ title: "Remove this past sale?", description: `${x.title}, bill ${x.bill_no}. It stays in the list as removed.`, confirmLabel: "Remove", onConfirm: () => remove(x) })}>Remove</Btn>}</li>
        ))}</ul>
      </Box>
      <ConfirmDialog {...dialogProps} />
    </>
  );
}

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
