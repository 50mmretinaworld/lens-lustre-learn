/** Admin → Marketplace: Collections (order), Orders (its own file, OrdersTab) and History. */
import "@/styles/mp-J.css";
import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { pageVersion } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import CollectionsTab from "./CollectionsTab";
import { useDraft } from "./draft";
import { Box, Btn, Hint } from "./fields";
import { HistoryList } from "./HistoryList";

const stamp = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const Bad = ({ children }: { children: ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

// ── Collections: one list (order, cover, name, count, Edit, on/off) and the box to make or edit one ──
export function CollectionsPage() {
  return <CollectionsTab />;
}

// ── Orders: its own file (search, days, totals, pages, one order, money back) ──
export { OrdersPage } from "./OrdersTab";

// ── History ──
export function HistoryPage() {
  const d = useDraft();
  const [err, setErr] = useState<string | null>(null);
  const back = async (id: number) => {
    try { d.load(await pageVersion(id)); toast({ title: "Put back", description: "Publish it to show it to people." }); } catch (e) { setErr(marketErrorText(e)); }
  };
  return (
    <div className="mpj-two">
      <HistoryList />
      <Box title="Versions of the shop page">
        {err && <Bad>{err}</Bad>}
        {!d.versions.length && <Hint>The page has not been published from here yet.</Hint>}
        <ul className="rows">{d.versions.map((v, i) => (
          <li key={v.id}><div className="gr"><b>{stamp(v.at)}{i === 0 ? ", shown now" : ""}</b><small>{v.by ?? "50mm Retina World"}{v.note ? `, ${v.note}` : ""}</small></div>{i > 0 && <Btn onClick={() => void back(v.id)}>Put this back</Btn>}</li>
        ))}</ul>
      </Box>
    </div>
  );
}
