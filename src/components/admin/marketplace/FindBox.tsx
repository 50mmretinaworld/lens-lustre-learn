/**
 * Admin → Marketplace: one search box that answers while an admin types (Owner, 29 Dec 2026; SQL 20261229_8220). "#27" brings
 * every photo whose number starts so, with a small picture, whatever tab it is in; words find titles and photographers.
 * A page passes only the kinds of answers it can open.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ImageOff, Loader2, Search, X } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import PresenceAvatar from "@/components/PresenceAvatar";
import { shortOrderNo, shortPayId } from "@/lib/marketplace/adminMoney";
import { formatMinor, fromPrices } from "@/lib/marketplace/money";
import { adminFind, photoNo, previewUrl, STATUS_WORDS, type AdminFound } from "@/lib/marketplace/photos";
import { Tag } from "./fields";

const NONE: AdminFound = { photos: [], people: [], orders: [], coupons: [] };

/** The text with the typed part marked. */
export function Marked({ text, part }: { text: string; part: string }) {
  const i = part ? text.toLowerCase().indexOf(part.toLowerCase()) : -1;
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + part.length)}</mark>{text.slice(i + part.length)}</>;
}

interface Props {
  value: string;
  onType: (v: string) => void;
  label: string;
  placeholder: string;
  onPhoto?: (p: AdminFound["photos"][number]) => void;
  onPerson?: (p: AdminFound["people"][number]) => void;
  onOrder?: (o: AdminFound["orders"][number]) => void;
  onCoupon?: (c: AdminFound["coupons"][number]) => void;
  /** The box finds everything (Dashboard): each line says what it is (Photo, Photographer, Order, Coupon). */
  kinds?: boolean;
  /** Enter without a chosen line. */
  onEnter?: () => void;
}

export function FindBox({ value, onType, label, placeholder, onPhoto, onPerson, onOrder, onCoupon, kinds, onEnter }: Props) {
  const [found, setFound] = useState<{ q: string; r: AdminFound } | null>(null);
  const [focus, setFocus] = useState(false), [at, setAt] = useState(-1), [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const w = value.trim(), num = w.startsWith("#"), bare = w.replace(/^#/, "");
  const enough = num ? bare.length > 0 : w.length > 1;

  useEffect(() => {
    if (!enough) { setFound(null); setBusy(false); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      adminFind(w).then((r) => { if (live) setFound({ q: w, r }); }, () => { if (live) setFound({ q: w, r: NONE }); }).finally(() => { if (live) setBusy(false); });
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [w, enough]);

  const r = found?.r ?? NONE;
  const lines: { key: string; go: () => void; body: ReactNode }[] = [
    ...(onPhoto ? r.photos : []).map((p) => {
      const src = previewUrl(p.preview_key);
      return {
        key: p.id, go: () => onPhoto!(p), body: (
          <>
            {src ? <OptimizedImage src={src} alt="" /> : <i><ImageOff size={20} aria-hidden /></i>}
            {kinds ? <span><b><Marked text={p.title} part={num ? "" : w} /></b><small><Marked text={p.seller_name ?? "—"} part={num ? "" : w} />, {fromPrices(p)}, <Marked text={photoNo(p.id)} part={bare} /></small></span>
              : <span><b><Marked text={p.title} part={num ? "" : w} /></b><small><Marked text={p.seller_name ?? "—"} part={num ? "" : w} />, {fromPrices(p)}</small><small className="no"><Marked text={photoNo(p.id)} part={bare} /></small></span>}
            {kinds ? <Tag>Photo</Tag> : <Tag tone={p.status === "live" ? "ok" : undefined}>{STATUS_WORDS[p.status]}</Tag>}
          </>
        ),
      };
    }),
    ...(onPerson ? r.people : []).map((p) => ({
      key: `u${p.id}`, go: () => onPerson!(p), body: (
        <>
          <PresenceAvatar src={p.avatar} name={p.name} userId={p.id} size={44} showDot={false} showRing={false} />
          <span><b><Marked text={p.name ?? "—"} part={w} /></b>{kinds && p.live !== undefined ? <small>{p.live} {p.live === 1 ? "photo" : "photos"} on sale</small> : p.handle && <small>@{p.handle}</small>}</span>
          <Tag>{kinds ? "Photographer" : "All photos"}</Tag>
        </>
      ),
    })),
    ...(onOrder ? r.orders : []).map((o) => ({
      key: `o${o.id}`, go: () => onOrder!(o), body: (
        <>
          <em className="mpg-ic" aria-hidden>₹</em>
          <span><b>Order <Marked text={shortOrderNo(o.id)} part={bare} />{o.minor != null && o.currency ? `, ${formatMinor(o.minor, o.currency)}` : ""}</b>
            <small>{o.pay ? <><Marked text={shortPayId(o.pay)} part={w} />, bought by </> : `${o.title}, not paid, `}{o.buyer_id ? <MemberName userId={o.buyer_id} name={o.buyer_name ?? "Deleted account"} /> : "Deleted account"}</small></span>
          <Tag>Order</Tag>
        </>
      ),
    })),
    ...(onCoupon ? r.coupons : []).map((c) => ({
      key: `c${c.id}`, go: () => onCoupon!(c), body: (
        <>
          <em className="mpg-ic" aria-hidden>%</em>
          <span><b><Marked text={c.code} part={w} /></b><small>{c.pct}% off, {c.used !== undefined ? `used ${c.used} ${c.used === 1 ? "time" : "times"}` : c.open ? "open" : "ended"}</small></span>
          <Tag>Coupon</Tag>
        </>
      ),
    })),
  ];
  const open = focus && enough && found !== null;
  const pick = (i: number) => { setFocus(false); setAt(-1); lines[i]?.go(); };

  return (
    <div className="fbox">
      <Search className="lens" size={20} aria-hidden />
      <input ref={input} type="text" enterKeyHint="search" value={value} maxLength={80} aria-label={label} placeholder={placeholder} autoComplete="off" spellCheck={false}
        role="combobox" aria-expanded={open} aria-controls={list} aria-autocomplete="list" aria-activedescendant={open && at >= 0 ? `${list}-${at}` : undefined}
        onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        onChange={(e) => { onType(e.target.value); setAt(-1); setFocus(true); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); if (open && at >= 0) pick(at); else { setFocus(false); onEnter?.(); } return; }
          if (!open || !lines.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => (i + 1) % lines.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i <= 0 ? lines.length - 1 : i - 1)); }
          if (e.key === "Escape") setFocus(false);
        }} />
      {busy ? <Loader2 className="end animate-spin" size={18} aria-hidden /> : value && (
        <button type="button" className="end" aria-label="Clear search" onClick={() => { onType(""); input.current?.focus(); }}><X size={18} aria-hidden /></button>
      )}
      {open && (
        <div id={list} role="listbox" aria-label="Found" className="hits">
          {lines.map((x, i) => (
            <div key={x.key} id={`${list}-${i}`} role="option" aria-selected={at === i} className={at === i ? "now" : undefined} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>{x.body}</div>
          ))}
          {!lines.length && <p>{kinds ? "Nothing found. Try a number, a name, a payment id or a coupon." : num ? "No photo has this number." : "Nothing has these words in its title or name."}</p>}
        </div>
      )}
    </div>
  );
}
