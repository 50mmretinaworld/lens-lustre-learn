/**
 * Admin → Marketplace → Search: "What people search" (unit I, drawing "Admin: Search and Categories", item 62).
 * 7 days / 30 days / All time: the most searched words with how often, the trend against the same time before and the
 * sales paid after the search (SQL 20261229_8300), a bar each; then the words that found nothing, with "Make a topic"
 * (the word joins the quick topics of the draft). Only words are kept, never who searched.
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { marketErrorText } from "@/lib/marketplace/api";
import { searchReport, trendWords, type SearchPeriod, type SearchReport } from "@/lib/marketplace/adminPage";
import { useDraft } from "./draft";
import { Box, Btn, Hint, Tabs } from "./fields";
import "@/styles/mp-I.css";

const PERIODS = [["7", "7 days"], ["30", "30 days"], ["all", "All time"]] as const;
type P = (typeof PERIODS)[number][0];
const times = (n: number) => (n === 1 ? "1 search" : `${n.toLocaleString("en-IN")} searches`);
const sales = (n: number) => (n === 1 ? "1 sale" : `${n.toLocaleString("en-IN")} sales`);

/** "84 searches, up 30%, 6 sales" (no trend for all time; neither trend nor sales on a database before 8300). */
function searchLine(t: SearchReport["top"][number]): string {
  return [times(t.times), t.before === null ? null : trendWords(t.times, t.before), t.sales === null ? null : sales(t.sales)].filter(Boolean).join(", ");
}

export function SearchReportBox() {
  const d = useDraft();
  const [p, setP] = useState<P>("30");
  const [r, setR] = useState<SearchReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setR(null); setErr(null);
    const days: SearchPeriod = p === "all" ? null : (Number(p) as 7 | 30);
    searchReport(days).then((x) => { if (on) setR(x); }, (e) => { if (on) { setErr(marketErrorText(e)); setR({ since: null, top: [], nothing: [] }); } });
    return () => { on = false; };
  }, [p]);
  const topics = d.doc.search.topics;
  const most = Math.max(1, ...(r?.top ?? []).map((t) => t.times));
  const makeTopic = (w: string) => { if (topics.length < 40 && !topics.some((x) => x.toLowerCase() === w.toLowerCase())) d.set("search.topics", [...topics, w]); };
  return (
    <Box title="What people search">
      <Tabs label="Time" value={p} onPick={(v) => setP(v)} options={PERIODS} />
      {!r && <Loader2 className="animate-spin" aria-label="Loading the searched words" />}
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      {r?.old && <Hint>The last 30 days. Trend and sales show after the database update.</Hint>}
      {r && (
        <ul className="rows mpi-words">
          {r.top.map((t) => (
            <li key={t.word}><div className="gr"><b>{t.word}</b><small>{searchLine(t)}</small>
              <span className="mpi-meter" aria-hidden><i style={{ width: `${Math.round((t.times / most) * 100)}%` }} /></span></div></li>
          ))}
        </ul>
      )}
      {r && !r.top.length && <Hint>Nothing searched in this time.</Hint>}
      {r && (
        <>
          <b className="mpi-sub">Found nothing</b>
          <ul className="rows">
            {r.nothing.map((m) => {
              const isTopic = topics.some((x) => x.toLowerCase() === m.word.toLowerCase());
              return (
                <li key={m.word}><div className="gr"><b>{m.word}</b><small>{times(m.times)}</small></div>
                  <Btn disabled={isTopic || topics.length >= 40} onClick={() => makeTopic(m.word)}>{isTopic ? "A topic now" : "Make a topic"}</Btn></li>
              );
            })}
          </ul>
          {!r.nothing.length && <Hint>Every search found photos.</Hint>}
        </>
      )}
    </Box>
  );
}
