/** Photo sales in the photographer's Wallet: the money on the way, and one line for each sale the balance does not hold yet. */
import { ArrowDownLeft, Clock } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import { formatMinor } from "@/lib/marketplace/money";
import { fullDay, saleState, saleWords } from "@/lib/marketplace/ledger";
import { moneyStrip, moneyText } from "@/lib/marketplace/sellPage";
import type { Sale } from "@/lib/marketplace/orders";

/** "On the way: ₹0.88": under the balance, never inside it. */
export function OnTheWay({ sales }: { sales: Sale[] }) {
  const held = sales.filter((s) => s.status === "paid");
  if (!held.length) return null;
  // the next day money comes in: a sale past its day waits for a check, so it does not decide the date
  const ahead = held.filter((s) => Date.parse(s.hold_until) > Date.now());
  const next = moneyStrip(ahead).next;
  const day = next && fullDay(next.day + "T12:00:00");
  const all = ahead.length === held.length && new Set(ahead.map((s) => fullDay(s.hold_until))).size === 1;
  return (
    <div className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2">
      <p className="flex items-center gap-2 text-sm font-semibold"><Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> On the way: {moneyText(moneyStrip(held).held)}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        From {held.length} photo {held.length === 1 ? "sale" : "sales"}.{" "}
        {!next ? "It comes into your Wallet after our check."
          : all ? `It comes into your Wallet on ${day}.`
            : `${moneyText(next.amount)} comes into your Wallet on ${day}, the rest later.`}
      </p>
    </div>
  );
}

const TAG = { held: "border-yellow-500/40 text-yellow-700 dark:text-yellow-400 bg-yellow-500/5", sent: "border-primary/40 text-primary bg-primary/5", back: "border-destructive/40 text-destructive bg-destructive/5" };

export function SaleLine({ sale, picture }: { sale: Sale; picture?: string | null }) {
  const st = saleState(sale), part = formatMinor(sale.photographer_minor, sale.currency);
  return (
    <div className="flex items-center gap-2 px-4 py-3 hover:bg-muted/30 transition-colors sm:gap-3">
      {picture ? <OptimizedImage src={picture} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover sm:w-12" />
        : <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0"><ArrowDownLeft className="h-4 w-4 text-primary" aria-hidden /></div>}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">Marketplace Sale</p>
        <p className="text-xs text-muted-foreground break-words">{saleWords(sale)}</p>
        <p className="text-[11px] font-bold text-foreground break-words sm:text-xs">{sale.licence_no}</p>
        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          <p className="text-xs text-muted-foreground">
            {new Date(sale.paid_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          </p>
          <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${TAG[st.kind]}`}>{st.kind === "held" && <Clock className="h-3 w-3" aria-hidden />}{st.words}</span>
        </div>
      </div>
      <p className={`shrink-0 text-right text-sm font-semibold tabular-nums ${st.kind === "back" ? "text-muted-foreground line-through" : "text-primary"}`}>+{part}</p>
    </div>
  );
}
