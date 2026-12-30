/**
 * My purchases, the part "Cart" (Owner, 29 Dec 2026; SQL 20261229_8240): choose photos, change a licence, use a coupon, pay once
 * for all of them. A photo that is not on sale any more stays in the list, marked, and is never charged. Website only.
 */
import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ImageOff, Loader2 } from "lucide-react";
import MemberName from "@/components/MemberName";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/api";
import { basketQuote, CART_MOST, cartChange, cartDrop, droppedFrom, itemMinor, photosWord, useCart, useCartStore, type BasketItem, type CartItem } from "@/lib/marketplace/cart";
import { RAZORPAY_LEAST } from "@/lib/marketplace/coupons";
import { CURRENCIES, CURRENCY_SIGN, CURRENCY_WORDS, currenciesOf, formatMinor, type Currency, type Licence } from "@/lib/marketplace/money";
import { photoNo, previewUrl } from "@/lib/marketplace/photos";
import { defaultCurrency, noSave, photoShopPath } from "@/lib/marketplace/shop";
import { buyMany } from "@/lib/marketplace/webBuy";

interface Props { onPaid: (r: { sold: number; back: number; cur: Currency }) => void; onBought: () => void }
type Paying = "no" | "starting" | "confirming" | "waiting";

const WHY: Record<Exclude<CartItem["state"], "ok">, string> = {
  gone: "Not on sale any more. You are not charged for it.",
  sold_out: "Sold out. You are not charged for it.",
  owned: "You have this licence already. You are not charged for it.",
  own: "This is your own photo. You are not charged for it.",
};

export default function CartTab({ onPaid, onBought }: Props) {
  const { user } = useAuth();
  const { page, may } = useShop();
  const cart = useCart();
  const store = useCartStore();
  const list = useMemo(() => cart.data ?? [], [cart.data]);
  const [cur, setCur] = useState<Currency | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState<Paying>("no");

  const curs = CURRENCIES.filter((c) => list.some((i) => i.state === "ok" && currenciesOf(i).includes(c)));
  const c: Currency = cur && curs.includes(cur) ? cur : defaultCurrency([...curs]);
  const can = (i: CartItem) => i.state === "ok" && itemMinor(i, c) !== null;
  const chosen = list.filter((i) => can(i) && i.chosen);
  const items: BasketItem[] = chosen.map((i) => ({ photo: i.photo_id, licence: i.licence }));
  const sum = chosen.reduce((a, i) => a + (itemMinor(i, c) ?? 0), 0);

  const ask = useQuery({
    queryKey: ["marketplace", "cart", "basket", user?.id, c, code, items], queryFn: () => basketQuote(items, c, code), enabled: items.length > 0,
    placeholderData: keepPreviousData, staleTime: 30_000, retry: false,
  });
  const q = items.length ? ask.data : undefined;
  const fresh = !!q && !ask.isPlaceholderData && !ask.isError;
  const best = q?.coupons[0];
  const used = code && q ? q.shown - q.due : 0;
  const due = sum - (code ? used : 0);
  const low = !!code && fresh && c === "inr" && items.length > 0 && due < RAZORPAY_LEAST;

  // the coupon ended or fits none of the chosen photos any more: say so and show the plain price
  useEffect(() => {
    if (ask.isError && code) { setCode(null); setErr(marketErrorText(ask.error)); }
  }, [ask.isError, ask.error, code]);
  // the database knows better than the list on the screen (sold out, taken down, bought in another window)
  const stale = fresh && (q.lines.some((l) => l.problem) || q.shown !== sum);
  const { refresh } = store;
  useEffect(() => { if (stale) void refresh(); }, [stale, refresh]);

  const change = (photos: string[], patch: { licence?: Licence; chosen?: boolean }) => {
    setErr(null);
    store.setList((x) => x.map((i) => (photos.includes(i.photo_id) ? { ...i, ...patch } : i)));
    cartChange(photos, patch).then(() => { if (patch.licence) void refresh(); }, (e) => { setErr(marketErrorText(e)); void refresh(); });
  };
  const drop = (id: string) => {
    setErr(null);
    store.setList((x) => x.filter((i) => i.photo_id !== id));
    store.setIds((x) => x.filter((i) => i !== id));
    cartDrop([id]).catch((e) => { setErr(marketErrorText(e)); void refresh(); });
  };
  const buy = () => {
    if (!user || !q) return;
    setErr(null); setPaying("starting");
    buyMany(items, c, code, q.due, { email: user.email ?? undefined }, () => setPaying("confirming")).then((r) => {
      if (r.kind === "paid") { void refresh(); onPaid({ sold: r.sold, back: r.back, cur: c }); return; }
      setPaying(r.kind === "waiting" ? "waiting" : "no");
    }).catch((e) => { setErr(marketErrorText(e)); setPaying("no"); void refresh(); });
  };

  if (cart.isPending) return <p className="py-10 text-center" role="status">Loading</p>;
  if (cart.isError) return <Alert variant="destructive"><AlertDescription>{marketErrorText(cart.error)}</AlertDescription></Alert>;

  const open = list.filter(can);
  const busy = paying === "starting" || paying === "confirming";
  const row = (i: CartItem) => {
    const src = previewUrl(i.preview_key), price = itemMinor(i, c), was = droppedFrom(i, c), ok = can(i);
    const pic = <span className="cpic" {...noSave}>{src ? <OptimizedImage src={src} alt="" className="h-full w-full object-cover" /> : <ImageOff size={20} aria-hidden />}</span>;
    return (
      <li key={i.photo_id} className={ok ? "ci" : "ci gone"}>
        <label className="ctick"><input type="checkbox" checked={ok && i.chosen} disabled={!ok || busy} aria-label={`Buy ${i.title}`} onChange={(e) => change([i.photo_id], { chosen: e.target.checked })} /></label>
        {i.state === "gone" ? pic : <Link to={photoShopPath(i.photo_id)} aria-label={i.title}>{pic}</Link>}
        <span className="cwho">
          <b>{i.title}</b>
          <small><MemberName userId={i.seller_id} name={i.seller_name} />, {photoNo(i.photo_id)}</small>
          {i.state !== "ok" ? <small>{WHY[i.state]}</small> : price === null ? <small>Not sold in {CURRENCY_SIGN[c]}. You are not charged for it.</small>
            : was !== null && <small className="down">Price dropped</small>}
          {(i.state === "ok" || i.state === "owned") && (
            <select aria-label={`Licence for ${i.title}`} value={i.licence} disabled={busy} onChange={(e) => change([i.photo_id], { licence: e.target.value as Licence })}>
              <option value="standard">{page.lic.std.name}</option>
              <option value="extended">{page.lic.ext.name}</option>
            </select>
          )}
        </span>
        <span className="pr">
          {ok && price !== null && <span>{was !== null && <s>{formatMinor(was, c)}</s>}{formatMinor(price, c)}</span>}
          <button type="button" disabled={busy} aria-label={`Remove ${i.title}`} onClick={() => drop(i.photo_id)}>Remove</button>
        </span>
      </li>
    );
  };

  return (
    <div className="cart">
      <div className="min-w-0">
        <div className="call">
          <label><input type="checkbox" checked={open.length > 0 && open.every((i) => i.chosen)} disabled={!open.length || busy}
            onChange={(e) => change(open.map((i) => i.photo_id), { chosen: e.target.checked })} />Choose all</label>
          <span className="num">{list.length} of {CART_MOST} photos</span>
        </div>
        {list.length ? <ul>{list.map(row)}</ul> : <p className="cnone">Your cart is empty.</p>}
      </div>
      <section className="csum" aria-label="To pay">
        {curs.length > 1 && (
          <div className="cur" role="group" aria-label="Pay in">
            {curs.map((x) => <button key={x} type="button" aria-pressed={c === x} className={c === x ? "now" : undefined} disabled={busy} onClick={() => setCur(x)}>{CURRENCY_WORDS[x]}</button>)}
          </div>
        )}
        <h2>{photosWord(chosen.length)} chosen</h2>
        <div className="sumr"><span>Price</span><span>{formatMinor(sum, c)}</span></div>
        {code ? (
          <div className="sumr"><span><span className="ccode">{code}</span> <button type="button" disabled={busy} onClick={() => setCode(null)}>Remove</button></span><span>-{formatMinor(used, c)}</span></div>
        ) : best && (
          <div className="tix"><button type="button" disabled={busy} onClick={() => { setErr(null); setCode(best.code); }}><b className="ccode">{best.code}</b><small>Save {formatMinor(best.save, c)} on this cart</small></button></div>
        )}
        <div className="sumr tot"><span>You pay</span><span>{formatMinor(due, c)}</span></div>
        {low && <p className="cerr" role="status">Choose one more photo to use this coupon. Every photo keeps its price.</p>}
        {may.buy ? (
          <button type="button" className="bb" disabled={!chosen.length || low || busy || !fresh || stale || paying === "waiting"} onClick={buy}>
            {busy && <Loader2 className="animate-spin" size={18} aria-hidden />}
            {paying === "confirming" ? "Confirming your payment…" : `Buy ${photosWord(chosen.length)}${chosen.length ? ` · ${formatMinor(due, c)}` : ""}`}
          </button>
        ) : <p className="cnone">Buying is closed right now.</p>}
        {paying === "waiting" && <p className="cnone" role="status">Your payment is still being confirmed. The photos appear in <button type="button" className="underline" onClick={onBought}>Bought</button> within a few minutes. You are never charged twice.</p>}
        {(err || (ask.isError && !code)) && <p className="cerr" role="alert">{err ?? marketErrorText(ask.error)}</p>}
      </section>
    </div>
  );
}
