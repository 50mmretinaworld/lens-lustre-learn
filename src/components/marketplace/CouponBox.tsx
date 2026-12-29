/**
 * Photo page — the coupon box (Owner, 29 Dec 2026; SQL 20261229_8220). The codes that work on this photo stand below the box
 * all the time; a click on the box opens the list with the benefit of each code and Apply. Only codes the database would
 * accept are listed (mp_shop_coupons), and it checks the code again when it is applied and when the order is made.
 */
import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Tag, X } from "lucide-react";
import { SignInLink } from "@/components/marketplace/SignIn";
import { cleanCode, couponSaves, shopCoupons, type Quote, type ShopCoupon } from "@/lib/marketplace/coupons";
import { formatMinor, type Currency } from "@/lib/marketplace/money";

const until = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

interface Props {
  photoId: string;
  currency: Currency;
  /** The chosen licence's price in the smallest unit. */
  shown: number;
  quote: Quote | null;
  busy: boolean;
  error: string | null;
  /** A visitor sees the codes; pressing one asks to sign in. */
  guest?: boolean;
  onApply: (code: string) => void;
  onRemove: () => void;
  onTyped: () => void;
}

export function CouponBox({ photoId, currency, shown, quote, busy, error, guest = false, onApply, onRemove, onTyped }: Props) {
  const [code, setCode] = useState(""), [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useQuery({ queryKey: ["marketplace", "coupons", photoId, currency], queryFn: () => shopCoupons(photoId, currency), staleTime: 60_000, retry: false }).data ?? [];
  const saves = (c: ShopCoupon) => formatMinor(couponSaves(shown, c.pct), currency);

  if (quote) {
    return (
      <div className="cok" data-mp-coupon-on="">
        <span className="min-w-0"><b className="ccode">{quote.code}</b><small>{quote.pct}% off. You save {formatMinor(quote.shown_minor - quote.due_minor, currency)}.</small></span>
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
          const inside = <><b className="ccode">{c.code}</b><small>Save {saves(c)}</small></>;
          return guest ? <SignInLink key={c.code} aria-label={`Sign in to use ${c.code}: save ${saves(c)}`}>{inside}</SignInLink>
            : <button key={c.code} type="button" disabled={busy} aria-label={`Use ${c.code}: save ${saves(c)}`} onClick={() => { setOpen(false); onApply(c.code); }}>{inside}</button>;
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
            {list.map((c, i) => (
              <li key={c.code}>
                <span className="min-w-0"><b className="ccode">{c.code}</b>{i === 0 && list.length > 1 && <em>Best price</em>}
                  <small>{c.offer && `${c.offer}. `}{c.pct}% off, <strong>save {saves(c)}</strong>. Until {until(c.ends_at)}.</small></span>
                <button type="button" className="capply" disabled={busy} aria-label={`Apply ${c.code}`} onClick={() => { setOpen(false); onApply(c.code); }}>Apply</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p id={`${id}-e`} role="alert" className="cerr">{error}</p>}
      {tickets}
    </div>
  );
}
