/** Admin → Marketplace: Collections and History. */
import "@/styles/mp-J.css";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import CollectionsTab from "./CollectionsTab";
import { HistoryList } from "./HistoryList";
import { PageVersions } from "./PageVersions";

// ── Collections: one list (order, cover, name, count, Edit, on/off) and the box to make or edit one ──
export function CollectionsPage() {
  return <CollectionsTab />;
}

// ── History: what was done, and beside it the versions of the shop page ──
export function HistoryPage() {
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <div className="mpj-two">
        <HistoryList />
        <PageVersions onError={setErr} />
      </div>
    </>
  );
}
