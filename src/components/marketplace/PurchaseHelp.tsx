/**
 * "Help with this purchase" (Owner, 29 Dec 2026, correction 37; SQL 20261229_8330): what is wrong, a few words, and it
 * goes to our team, who see it in Admin → Orders with the order beside it and answer by e-mail.
 */
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import { askHelp, ASK_WORDS, type AskKind, type Purchase } from "@/lib/marketplace/orders";
import { cn } from "@/lib/utils";

const KINDS: AskKind[] = ["download", "file", "refund"];

export function PurchaseHelp({ p, onClose, onSent }: { p: Purchase; onClose: () => void; onSent: () => void }) {
  const left = KINDS.filter((k) => !p.asks?.[k]);
  const [kind, setKind] = useState<AskKind | null>(left[0] ?? null);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useId();
  const send = async () => {
    if (!kind) return;
    setBusy(true);
    setErr(null);
    try {
      await askHelp(p.id, kind, words);
      toast({ title: "Sent to our team", description: "We answer by e-mail." });
      onSent();
    } catch (e) {
      setErr(marketErrorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "max-h-[90vh] overflow-y-auto sm:max-w-lg")} aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Help with this purchase</DialogTitle></DialogHeader>
        <div className="mps mpl-help">
        <p className="mpl-of">{p.title}, licence {p.licence_no}</p>
        <div className="mpl-ch" role="group" aria-label="What is wrong">
          {KINDS.map((k) => <button key={k} type="button" aria-pressed={kind === k} disabled={!!p.asks?.[k]} onClick={() => setKind(k)}>{ASK_WORDS[k]}</button>)}
        </div>
        {left.length < KINDS.length && <small>{left.length ? "What you sent before is with our team already." : "Our team has your requests. We answer by e-mail."}</small>}
        {left.length > 0 && (
          <>
            <label htmlFor={box}>Tell us more</label>
            <textarea id={box} rows={4} maxLength={1000} value={words} onChange={(e) => setWords(e.target.value)} />
            {err && <p className="cerr" role="alert">{err}</p>}
            <button type="button" className="bb" disabled={busy || !kind} onClick={() => void send()}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Send to the team</button>
          </>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
