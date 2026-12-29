/**
 * Admin → Marketplace: the bar of the draft (drawing s-shop-page, items 28 29 45 72 75). "3 changes not published",
 * See them (each change old → new, its page, its own Undo), Throw away changes (with a confirm; also a draft kept from an
 * earlier visit), Publish later (a day and a time in India; the job engine publishes it), Undo and Publish. Empty boxes
 * that must not be empty stop Publish by name. On a phone the count, Undo and Publish stay at the bottom of the screen.
 */
import "@/styles/mp-H.css";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, Undo2 } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { DateBox } from "@/components/ui/date-box";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { toast } from "@/hooks/core/use-toast";
import { REQUIRED, isEmptyAt, valueText } from "@/lib/marketplace/pageChanges";
import { useDraft } from "./draft";
import { Box, Btn, Labeled, Text } from "./fields";

const planWords = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "31 Dec 2026, 00:00" in India time. */
export const planText = (iso: string) => planWords.format(new Date(iso));
/** A day in India as "2026-12-29", `plus` days from today. The plan reaches 60 days ahead. */
const indiaDay = (plus = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + plus * 86_400_000));
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** The "Publish later" box: a day and a time in India, Plan it; with a plan, its time and Cancel the plan. */
function PublishLater() {
  const d = useDraft();
  const [day, setDay] = useState(() => indiaDay(1));
  const [time, setTime] = useState("00:00");
  const [busy, setBusy] = useState(false);
  const when = `${day}T${time}:00+05:30`;
  const past = new Date(when).getTime() < Date.now() + 60_000;
  const go = async (at: string | null) => {
    setBusy(true);
    try {
      if (await d.plan(at)) toast({ title: at ? "Planned" : "Plan cancelled", description: at ? `The page changes by itself on ${planText(at)}, India time.` : "Nothing changes by itself now." });
    } finally { setBusy(false); }
  };
  return (
    <Box title="Publish later">
      {d.planAt ? (
        <>
          <p className="planned" role="status">Planned for {planText(d.planAt)}, India time.</p>
          <Btn tone="bad" disabled={busy} onClick={() => void go(null)}>Cancel the plan</Btn>
        </>
      ) : (
        <>
          <Labeled label="Day">{(id) => <DateBox id={id} type="date" required min={indiaDay()} max={indiaDay(60)} value={day} onChange={(e) => setDay(e.target.value)} />}</Labeled>
          <Labeled label="Time in India" hint={past ? <span className="er">Choose a time later than now.</span> : undefined}>
            {(id) => <DateBox id={id} type="time" required step={300} value={time} aria-invalid={past || undefined} onChange={(e) => setTime(e.target.value)} />}
          </Labeled>
          <div><Btn tone="go" disabled={busy || past || !d.changes} onClick={() => void go(new Date(when).toISOString())}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Plan it</Btn></div>
        </>
      )}
      <small>The page changes by itself at that minute. You can cancel until then.</small>
    </Box>
  );
}

/** "What will change": every change, old → new, the page that holds it, and its own Undo. */
function ChangeList({ onGo }: { onGo: (to: string) => void }) {
  const d = useDraft();
  return (
    <Box title="What will change">
      {!d.list.length ? <p className="hint">Nothing waits for Publish.</p> : (
        <ul className="rows chg">{d.list.map((c) => (
          <li key={c.path}>
            <div className="gr">
              <b>{c.what}</b>
              <small><s>{valueText(c.was)}</s> → {valueText(c.now)}</small>
              <button type="button" className="lk" onClick={() => onGo(c.to)}>{c.page}</button>
            </div>
            <Btn aria-label={`Undo: ${c.what}`} onClick={() => d.undoChange(c.path)}>Undo</Btn>
          </li>
        ))}</ul>
      )}
    </Box>
  );
}

/** The boxes that must not be empty, shown while one of them is empty. */
export function RequiredWords() {
  const { doc } = useDraft();
  if (!REQUIRED.some((r) => isEmptyAt(doc, r.path))) return null;
  return <Box title="Words that must not be empty">{REQUIRED.map((r) => <Text key={r.path} k={r.path} label={r.name} max={r.path === "seo.title" ? 120 : r.path === "hero.title" ? 50 : 24} />)}</Box>;
}

export function PublishBar() {
  const d = useDraft();
  const navigate = useNavigate();
  const [open, setOpen] = useState<{ list: boolean; later: boolean }>({ list: false, later: false });
  const [busy, setBusy] = useState(false);
  const { confirm, dialogProps } = useConfirmAction();
  const n = d.changes;
  const flip = (k: "list" | "later") => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const publish = async () => { setBusy(true); try { await d.publish(); } finally { setBusy(false); } };
  const count = d.saving ? "Keeping your draft…" : n ? `${many(n, "change", "changes")} not published` : "Everything is published";
  const throwAway = () => confirm({
    title: `Throw away ${many(n, "change", "changes")}?`,
    description: d.planAt ? "The page goes back to what people see now, and the planned publish is cancelled. This cannot be undone." : "The page goes back to what people see now. This cannot be undone.",
    confirmLabel: "Throw away", variant: "destructive", onConfirm: () => d.throwAway(),
  });
  const needs = REQUIRED.some((r) => isEmptyAt(d.doc, r.path));

  return (
    <>
      <div className="mpa pubb" role="region" aria-label="Publish">
        <div className="pc">
          <b aria-live="polite">{count}</b>
          {n > 0 && <Btn aria-expanded={open.list} onClick={() => flip("list")}>See them</Btn>}
          {d.planAt && <span className="plan">Publishes by itself on {planText(d.planAt)}, India time</span>}
        </div>
        <div className="pa">
          <Btn tone="bad" disabled={!n || busy} onClick={throwAway}>Throw away changes</Btn>
          <Btn aria-expanded={open.later} disabled={!n && !d.planAt} onClick={() => flip("later")}>Publish later</Btn>
        </div>
        <div className="pf">
          <button type="button" className="pn" aria-expanded={open.list} disabled={!n} onClick={() => flip("list")}>{d.saving ? "Keeping…" : many(n, "change", "changes")}</button>
          <Btn disabled={!d.canUndo || busy} onClick={d.undo}><Undo2 size={18} aria-hidden />Undo</Btn>
          <Btn tone="go" disabled={!n || busy} onClick={() => void publish()}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Publish</Btn>
        </div>
      </div>
      {(open.list || open.later || needs) && (
        <div className="mpa pubg">
          {open.list && <ChangeList onGo={(to) => navigate(to)} />}
          {open.later && <PublishLater />}
          <RequiredWords />
        </div>
      )}
      <ConfirmDialog {...dialogProps} />
    </>
  );
}
