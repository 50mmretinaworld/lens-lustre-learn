/**
 * Photo page — the coupon box (Owner, 29 Dec 2026; SQL 20261229_8220). The codes that work on this photo stand below the box
 * all the time; a click on the box opens the list with the benefit of each code and Apply. Only codes the database would
 * accept are listed (mp_shop_coupons), and it checks the code again when it is applied and when the order is made.
 */
import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Tag, X } from "lucide-react";
import { SignInLink } from "@/components/marketplace/SignIn";
import { cleanCode, shopCoupons } from "@/lib/marketplace/coupons";
import { formatMinor, type Currency } from "@/lib/marketplace/money";

const until = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

interface Props {
  photoId: string;
  currency: Currency;
  /** What the buyer pays without a coupon, in the smallest unit (this photo and the added ones). */
  shown: number;
  /** The price of this photo, as shown. */
  each: string;
  /** What is paid with this discount, and how many photos it takes until Razorpay takes the sum (1 = it works now). */
  withPct: (pct: number) => { due: number; need: number };
  /** The coupon in use. */
  used: { code: string; pct: number } | null;
  busy: boolean;
  error: string | null;
  /** A visitor sees the codes; pressing one asks to sign in. */
  guest?: boolean;
  onApply: (code: string) => void;
  onRemove: () => void;
  onTyped: () => void;
}

export function CouponBox({ photoId, currency, shown, each, withPct, used, busy, error, guest = false, onApply, onRemove, onTyped }: Props) {
  const [code, setCode] = useState(""), [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useQuery({ queryKey: ["marketplace", "coupons", photoId, currency], queryFn: () => shopCoupons(photoId, currency), staleTime: 60_000, retry: false }).data ?? [];
  const money = (minor: number) => formatMinor(minor, currency);
  const brief = (pct: number) => { const w = withPct(pct); return w.need > 1 ? `${pct}% off on ${w.need} photos` : `Save ${money(shown - w.due)}`; };
  const top = list.length > 1 ? list.find((c) => withPct(c.pct).need === 1)?.code : undefined;

  if (used) {
    return (
      <div className="cok" data-mp-coupon-on="">
        <span className="min-w-0"><b className="ccode">{used.code}</b><small>{used.pct}% off. You save {money(shown - withPct(used.pct).due)}.</small></span>
        <button type="button" className="cx" aria-label="Remove coupon" onClick={() => { setCode(""); onRemove(); }}><X size={18} aria-hidden /></button>
      </div>
    );
  }
  if (guest && !list.length) return null;

  const tickets = list.length > 0 && (
    <div className="cunder">
      <span id={`${id}-t`}>Available for this photo</span>
      <div className="tix" role="group" aria-labelledby={`${id}-t`}>
        {list.slice(0, 6).map((c) => {
          const inside = <><b className="ccode">{c.code}</b><small>{brief(c.pct)}</small></>;
          return guest ? <SignInLink key={c.code} aria-label={`Sign in to use ${c.code}: ${brief(c.pct).replace("Save", "save")}`}>{inside}</SignInLink>
            : <button key={c.code} type="button" disabled={busy} aria-label={`Use ${c.code}: ${brief(c.pct).replace("Save", "save")}`} onClick={() => { setOpen(false); onApply(c.code); }}>{inside}</button>;
        })}
      </div>
    </div>
  );
  if (guest) return tickets;

  return (
    <div className="cbox">
      <label htmlFor={id}><Tag size={18} aria-hidden />Coupon</label>
      <div className="crel" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}>
        <form onSubmit={(e) => { e.preventDefault(); setOpen(false); onApply(code); }}>
          <input id={id} value={code} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder={list.length ? "Choose or type a code" : "Type a code"}
            aria-describedby={error ? `${id}-e` : undefined} aria-invalid={error ? true : undefined}
            onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => { setCode(cleanCode(e.target.value)); onTyped(); }} />
          <button type="submit" className="capply" disabled={busy || !code}>{busy && <Loader2 size={18} className="animate-spin" aria-hidden />}Apply</button>
        </form>
        {open && list.length > 0 && (
          <ul className="cdrop" aria-label="Coupons for this photo">
            {list.map((c) => { const w = withPct(c.pct); return (
              <li key={c.code}>
                <span className="min-w-0"><b className="ccode">{c.code}</b>{c.code === top && <em>Best price</em>}
                  <small>{w.need > 1 ? <><strong>{c.pct}% off when you buy {w.need} photos.</strong> Each photo stays {each}.</>
                    : <><strong>Pay {money(w.due)}, save {money(shown - w.due)}.</strong> {c.offer && `${c.offer}. `}Until {until(c.ends_at)}.</>}</small></span>
                <button type="button" className="capply" disabled={busy} aria-label={`Apply ${c.code}`} onClick={() => { setOpen(false); onApply(c.code); }}>Apply</button>
              </li>
            ); })}
          </ul>
        )}
      </div>
      {error && <p id={`${id}-e`} role="alert" className="cerr">{error}</p>}
      {tickets}
    </div>
  );
}
