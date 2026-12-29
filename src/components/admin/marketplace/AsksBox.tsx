/**
 * Admin → Marketplace → Orders: what buyers ask about a purchase (Owner, 29 Dec 2026, corrections 37 and 50; SQL
 * 20261229_8330). Each request stands with its order; the answer goes to the buyer by e-mail. "More downloads" is given
 * with one press. "Money back" is done in the order itself ("Give the money back"), then answered here.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { answerAsk, orderAsks, shortOrderNo, type OrderAsk } from "@/lib/marketplace/adminMoney";
import { marketErrorText } from "@/lib/marketplace/api";
import { formatMinor } from "@/lib/marketplace/money";
import { ASK_WORDS } from "@/lib/marketplace/orders";
import { Box, Btn, Picture } from "./fields";

const MORE = 5;
const when = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function Ask({ a, onOpen, onDone }: { a: OrderAsk; onOpen: () => void; onDone: () => void }) {
  const [write, setWrite] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (more: number) => {
    setBusy(true);
    try {
      const mailed = await answerAsk(a.id, text, more);
      toast({ title: more ? `${more} more downloads given` : "Answered", description: mailed ? "The buyer gets it by e-mail." : "This buyer has no e-mail address." });
      onDone();
    } catch (e) {
      toast({ title: marketErrorText(e), variant: "destructive" });
      setBusy(false);
    }
  };
  return (
    <li className="mpl-ask">
      <span className="mpf-pic"><Picture value={a.preview_key} /></span>
      <span className="gr">
        <b>{ASK_WORDS[a.kind]}</b>
        <small>{a.buyer_id ? <MemberName userId={a.buyer_id} name={a.buyer_name ?? "Deleted account"} /> : "Deleted account"}, {when(a.created_at)}</small>
        {a.words && <span className="mpl-say">{a.words}</span>}
        <small>{a.title}, {a.licence === "standard" ? "Standard" : "Extended"}. Order {shortOrderNo(a.order_id)}, {formatMinor(a.paid_minor, a.currency)}. Downloaded {a.downloads} of {a.download_limit}</small>
        {write && <textarea rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} aria-label="Your answer" placeholder="Your answer goes to the buyer by e-mail" autoFocus />}
        <span className="wr">
          {a.kind === "more" && a.order_status !== "refunded" && <Btn tone="go" onClick={() => void send(MORE)} disabled={busy}>Give {MORE} more downloads</Btn>}
          {write ? <Btn tone={a.kind === "more" ? undefined : "go"} onClick={() => void send(0)} disabled={busy || !text.trim()}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Send the answer</Btn>
            : <Btn onClick={() => setWrite(true)} disabled={busy}>Answer</Btn>}
          <Btn onClick={onOpen}>Open the order</Btn>
        </span>
      </span>
    </li>
  );
}

/** Nothing is drawn while nobody asks. `refresh` = read again when it changes. */
export function AsksBox({ onOpen, refresh }: { onOpen: (orderId: string) => void; refresh?: unknown }) {
  const [rows, setRows] = useState<OrderAsk[]>([]);
  const load = useCallback(() => orderAsks().then(setRows, () => undefined), []);
  useEffect(() => { void load(); }, [load, refresh]);
  if (!rows.length) return null;
  return (
    <Box title={`Buyers ask for help (${rows.length})`}>
      <ul className="rows">{rows.map((a) => <Ask key={a.id} a={a} onOpen={() => onOpen(a.order_id)} onDone={() => void load()} />)}</ul>
    </Box>
  );
}
