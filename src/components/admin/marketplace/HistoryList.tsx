/**
 * Admin → Marketplace → History, "What was done" (Owner, 29 Dec 2026, item 30; SQL 20261229_8310): search, action, month,
 * the photo with its picture, number and link, and the list as a file.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ImageOff, Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { shortOrderNo } from "@/lib/marketplace/adminMoney";
import { marketErrorText } from "@/lib/marketplace/api";
import { downloadCsv, toCsv } from "@/lib/marketplace/csv";
import {
  ACTION_GROUPS, actionLabel, history, historyAll, itemLink, itemText, monthsSince, monthWord, plainSentence, sentence, type HistoryAsk, type HistoryRow,
} from "@/lib/marketplace/history";
import { photoNo } from "@/lib/marketplace/photos";
import { Box, Btn, Hint, Picture } from "./fields";

const stamp = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata",
  ...(new Date(s).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

function Line({ r }: { r: HistoryRow }) {
  const link = itemLink(r);
  const hasPhoto = r.photo_id != null || r.photo_title != null;
  return (
    <li>
      {hasPhoto && <span className="cov">{r.preview_key ? <Picture value={r.preview_key} /> : <ImageOff size={20} aria-hidden />}</span>}
      <div className="gr">
        <span>
          {r.actor || r.actor_name ? <MemberName userId={r.actor} name={r.actor_name ?? "Deleted account"} className="font-medium" /> : "The system"}{" "}
          {sentence(r).map((p, i) => ("text" in p ? <span key={i}>{p.text}</span>
            : "item" in p ? (link ? <Link key={i} to={link} className="underline">{p.item}</Link> : <b key={i}>{p.item}</b>)
              : <MemberName key={i} userId={r.target_user} name={r.target_name ?? "a deleted account"} className="font-medium" />))}
        </span>
        <small>{stamp(r.at)}{r.order_id && `, order ${shortOrderNo(r.order_id)}`}{r.note && ` · “${r.note}”`}</small>
      </div>
    </li>
  );
}

export function HistoryList() {
  const [q, setQ] = useState("");
  const [ask, setAsk] = useState<HistoryAsk>(() => ({ q: "", action: null, month: monthsSince(null)[0] }));
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"more" | "file" | null>(null);
  const turn = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setAsk((a) => (a.q === q.trim() ? a : { ...a, q: q.trim() })), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const mine = ++turn.current;
    setErr(null); setMore(false); // "Show more" belongs to the list of the old search until the new one is here
    history(ask).then(
      (p) => { if (mine === turn.current) { setRows(p.rows); setMore(p.more); setFirst(p.first); } },
      (e) => { if (mine === turn.current) { setRows([]); setMore(false); setErr(marketErrorText(e)); } },
    );
  }, [ask]);

  const next = useCallback(async () => {
    if (!rows?.length) return;
    const mine = turn.current;
    setBusy("more");
    try {
      const p = await history(ask, rows[rows.length - 1].id);
      if (mine === turn.current) { setRows((l) => [...(l ?? []), ...p.rows]); setMore(p.more); }
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  }, [ask, rows]);

  const file = async () => {
    setBusy("file");
    try {
      const all = await historyAll(ask);
      const text = toCsv(["When", "Who", "@name", "Action", "What was done", "Photo", "Photo number", "Order", "Licence number", "Other person", "Other @name", "Note"],
        all.map((r) => [stamp(r.at), r.actor_name ?? "The system", r.actor_handle ?? "", actionLabel(r.action), plainSentence(r), r.photo_title ?? itemText(r) ?? "",
          r.photo_id ? photoNo(r.photo_id) : "", r.order_id ? shortOrderNo(r.order_id) : "", r.licence_no ?? "", r.target_name ?? "", r.target_handle ?? "", r.note ?? ""]));
      await downloadCsv(`marketplace-history${ask.month ? `-${ask.month}` : ""}.csv`, text);
    } catch (e) { toast({ title: marketErrorText(e), variant: "destructive" }); } finally { setBusy(null); }
  };

  return (
    <Box title="What was done">
      <div className="mpj-find">
        <input type="search" className="mpj-q" value={q} maxLength={120} placeholder="Photo, order or person" aria-label="Search what was done" onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Action" value={ask.action ?? ""} onChange={(e) => setAsk((a) => ({ ...a, action: e.target.value || null }))}>
          <option value="">All actions</option>
          {ACTION_GROUPS.map((g) => <optgroup key={g.group} label={g.group}>{g.actions.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</optgroup>)}
        </select>
        <select aria-label="Month" value={ask.month ?? ""} onChange={(e) => setAsk((a) => ({ ...a, month: e.target.value || null }))}>
          <option value="">All months</option>
          {monthsSince(first).map((k) => <option key={k} value={k}>{monthWord(k)}</option>)}
        </select>
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {!rows ? <Loader2 className="animate-spin" aria-label="Loading" /> : !rows.length ? !err && (
        <div className="mpj-row"><Hint>Nothing found{ask.month && ` in ${monthWord(ask.month)}`}.</Hint>{ask.month && <Btn onClick={() => setAsk((a) => ({ ...a, month: null }))}>Look in all months</Btn>}</div>
      ) : <ul className="rows">{rows.map((r) => <Line key={r.id} r={r} />)}</ul>}
      <div className="mpj-row">
        {more && <Btn onClick={() => void next()} disabled={busy !== null}>{busy === "more" && <Loader2 size={18} className="animate-spin" aria-hidden />}Show more</Btn>}
        <Btn onClick={() => void file()} disabled={busy !== null || !rows?.length}>{busy === "file" && <Loader2 size={18} className="animate-spin" aria-hidden />}Download the list</Btn>
      </div>
    </Box>
  );
}
