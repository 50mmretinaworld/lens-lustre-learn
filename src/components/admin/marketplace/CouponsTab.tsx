/**
 * Admin → Marketplace → Coupons (Photo Marketplace step 5, SQL 20261224_8050; new look approved by the Owner, 28 Dec 2026;
 * drawing "Admin: Coupons" of 29 Dec, items 33 67 68, SQL 20261229_8270).
 * Offer a coupon to photographers (code, %, first day, last day, use limit, note). They then say yes or no on their
 * "Sell your photos" page; it works only on photos of those who said yes, from its first day. A coupon's % never
 * changes (photographers accepted THAT %): "Copy as new" makes another. admin_mp_coupon_save checks every field again.
 * Buyers see the code on the photo page with the benefit line (SQL 20261229_8220), unless "Show this code to buyers" is off.
 * "Used N times" opens the orders that used it and the money each one was given; ended coupons wait behind "Show them".
 */
import "@/styles/mp-F.css";
import "@/styles/mp-G.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DateBox } from "@/components/ui/date-box";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { couponOrders, couponTotals, type CouponMoney, type CouponOrder } from "@/lib/marketplace/adminMoney";
import { getSettings, marketErrorText } from "@/lib/marketplace/api";
import { adminCoupons, cleanCode, COUPON_RE, endCoupon, saveCoupon, setCoupon, type AdminCoupon } from "@/lib/marketplace/coupons";
import { formatMinor } from "@/lib/marketplace/money";
import { Box, Btn, Hint, IconBtn, Labeled, Picture, SwitchInput, Tag } from "./fields";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const short = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
/** A day in India as written in a date box ("2026-12-29"), n days from today. */
const inDays = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * 86_400_000));
/** How many photographers said yes and no: counts, not names. */
const answers = (c: AdminCoupon) => `${c.accepted} ${c.accepted === 1 ? "photographer" : "photographers"} said yes, ${c.declined} said no`;
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

/** The last day as it is written in the date box, and back to the last second of that day in India. */
const dayBox = (s: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(s));
const dayEnd = (d: string) => new Date(`${d}T23:59:59+05:30`).toISOString();
const dayStart = (d: string) => new Date(`${d}T00:00:00+05:30`).toISOString();

/** Checked while the days are chosen (item 68): words at once, never after "Offer". Answers [first day, last day] errors. */
export function dayErrors(first: string, last: string, today = inDays(0)): [string | null, string | null] {
  const a = first && first < today ? "Choose a day from today." : null;
  const b = !last ? "Choose the last day." : last < today ? "Choose a day from today." : first && last < first ? "Last day is before the first day." : null;
  return [a, b];
}

function ShowToBuyers({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <label className="tick"><SwitchInput checked={on} onChange={(e) => onChange(e.target.checked)} /><span>Show this code to buyers<small>Off: only somebody you give the code to can use it.</small></span></label>;
}

/** A date box with its words under it; red words when the day cannot be taken. */
function DayBox({ label, value, onChange, error, min }: { label: React.ReactNode; value: string; onChange: (v: string) => void; error: string | null; min: string }) {
  return (
    <Labeled label={label as string} hint={error ? <span className="mpf-er" role="alert">{error}</span> : undefined}>
      {(id) => <DateBox id={id} type="date" min={min} max={inDays(700)} value={value} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value)} />}
    </Labeled>
  );
}

/** What may change while it runs: benefit line, shown or not, last day, uses. */
function EditCoupon({ c, onDone, onCancel }: { c: AdminCoupon; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ offer: c.offer ?? "", listed: c.listed, ends: dayBox(c.ends_at), uses: c.max_uses ? String(c.max_uses) : "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [, endErr] = dayErrors("", f.ends);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = f.uses.trim() ? Number(f.uses) : null;
    if (u !== null && (!Number.isInteger(u) || u < 1)) { setErr("Uses: a whole number, or leave it empty for no limit."); return; }
    if (endErr) return;
    setBusy(true); setErr(null);
    try {
      await setCoupon(c.id, { offer: f.offer.trim(), listed: f.listed, max_uses: u, ...(f.ends !== dayBox(c.ends_at) ? { ends_at: dayEnd(f.ends) } : {}) });
      toast({ title: `${c.code} saved` });
      onDone();
    } catch (x) { setErr(marketErrorText(x)); } finally { setBusy(false); }
  };
  return (
    <form className="stackf edc" noValidate onSubmit={(e) => void save(e)} aria-label={`Change ${c.code}`}>
      <Labeled label="Benefit line for buyers">{(id) => <input id={id} value={f.offer} maxLength={80} placeholder="Festival offer" onChange={(e) => setF({ ...f, offer: e.target.value })} />}</Labeled>
      <div className="pair">
        <DayBox label="Last day" value={f.ends} min={inDays(0)} error={endErr} onChange={(ends) => setF({ ...f, ends })} />
        <Labeled label="Uses in total">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={f.uses} placeholder="No limit" onChange={(e) => setF({ ...f, uses: e.target.value })} />}</Labeled>
      </div>
      <ShowToBuyers on={f.listed} onChange={(listed) => setF({ ...f, listed })} />
      {err && <Bad>{err}</Bad>}
      <div className="flex gap-2"><button className="b go" disabled={busy || !!endErr}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Save</button><Btn onClick={onCancel}>Cancel</Btn></div>
    </form>
  );
}

/** The orders that used a coupon, and what each buyer was given. */
function UsedBy({ c }: { c: AdminCoupon }) {
  const [rows, setRows] = useState<CouponOrder[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { couponOrders(c.id).then(setRows, (e) => setErr(marketErrorText(e))); }, [c.id]);
  return (
    <div className="mpf-ins" aria-label={`Orders that used ${c.code}`}>
      {err ? <Hint>{err}</Hint> : !rows ? <Loader2 className="animate-spin" aria-label="Loading" /> : !rows.length ? <Hint>No order used it yet.</Hint> : (
        <ul className="rows">{rows.map((o) => (
          <li key={o.id} className="mpf-row">
            <span className="mpf-pic"><Picture value={o.preview_key} /></span>
            <div className="gr">{o.title}, {o.buyer_id ? <MemberName userId={o.buyer_id} name={o.buyer_name ?? "Deleted account"} /> : "Deleted account"}<small>{short(o.paid_at)}</small></div>
            <b>{formatMinor(o.off_minor, o.currency)} off</b>
          </li>
        ))}</ul>
      )}
    </div>
  );
}

/** "₹1,180 given away" (and the $ beside it when there are any). */
function givenAway(m: CouponMoney | undefined): string {
  if (!m || (!m.off_inr && !m.off_usd)) return "";
  return `, ${[m.off_inr || !m.off_usd ? formatMinor(m.off_inr, "inr") : "", m.off_usd ? formatMinor(m.off_usd, "usd") : ""].filter(Boolean).join(" and ")} given away`;
}

interface Draft { code: string; pct: string; first: string; ends: string; uses: string; note: string; offer: string; listed: boolean }
const EMPTY = (): Draft => ({ code: "", pct: "20", first: inDays(0), ends: inDays(30), uses: "", note: "", offer: "", listed: true });

export default function CouponsTab() {
  const [maxPct, setMaxPct] = useState(50);
  const [rows, setRows] = useState<AdminCoupon[] | null>(null);
  const [money, setMoney] = useState<Map<string, CouponMoney>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);
  const [looking, setLooking] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  // ?code=SPRING20 (the search box of the Dashboard) shows that coupon, also when it has ended
  const [params, setParams] = useSearchParams();
  const askedCode = params.get("code");
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!askedCode || !rows) return;
    const c = rows.find((x) => x.code === askedCode);
    if (c) { if (isOver(c)) setShowEnded(true); setFlash(c.id); }
    setParams((p) => { p.delete("code"); return p; }, { replace: true });
  }, [askedCode, rows, setParams]);
  useEffect(() => { if (flash) document.getElementById(`cp-${flash}`)?.scrollIntoView?.({ block: "center" }); }, [flash, showEnded]);

  const load = useCallback(async () => {
    try { setRows(await adminCoupons()); setError(null); } catch (e) { setError(marketErrorText(e)); setRows((r) => r ?? []); }
    couponTotals().then(setMoney, () => undefined);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { getSettings().then((s) => setMaxPct(s.coupon_max_pct), () => undefined); }, []);

  const [firstErr, lastErr] = dayErrors(f.first, f.ends);
  const set = (k: keyof Draft) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const k = cleanCode(f.code);
    const p = Number(f.pct);
    const u = f.uses.trim() ? Number(f.uses) : null;
    if (!COUPON_RE.test(k)) { setFormErr("The code is 4 to 20 letters or numbers."); return; }
    if (!Number.isInteger(p) || p < 1 || p > maxPct) { setFormErr(`The discount is 1 to ${maxPct}%. Change the largest in Prices and money.`); return; }
    if (firstErr || lastErr) return;
    if (u != null && (!Number.isInteger(u) || u < 1)) { setFormErr("Uses: a whole number, or leave it empty for no limit."); return; }
    setBusy(true);
    try {
      // today = from now; a later day = from the start of that day in India
      const id = await saveCoupon({ code: k, pct: p, startsAt: f.first && f.first > inDays(0) ? dayStart(f.first) : null, endsAt: dayEnd(f.ends), maxUses: u, note: f.note });
      if (f.offer.trim() || !f.listed) await setCoupon(id, { offer: f.offer.trim(), listed: f.listed });
      toast({ title: `${k} offered`, description: "Photographers see it on their Sell page and can say yes." });
      setF(EMPTY());
      await load();
    } catch (err) {
      setFormErr(marketErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  /** "Copy as new": the same %, words and limit in New coupon; a new code and new days are chosen there. */
  const copyAsNew = (c: AdminCoupon) => {
    setF({ ...EMPTY(), pct: String(c.pct), uses: c.max_uses ? String(c.max_uses) : "", note: c.note ?? "", offer: c.offer ?? "", listed: c.listed });
    setFormErr(null);
    codeRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    codeRef.current?.focus();
    toast({ title: `${c.code} copied into New coupon`, description: "Give it a new code and its days." });
  };

  const stop = async (c: AdminCoupon) => {
    setEnding(c.id); setError(null);
    try { await endCoupon(c.id); toast({ title: `${c.code} ended` }); await load(); } catch (e) { setError(marketErrorText(e)); } finally { setEnding(null); }
  };

  const now = Date.now();
  const isOver = (c: AdminCoupon) => c.ended_at != null || new Date(c.ends_at).getTime() <= now;
  const ended = rows?.filter(isOver) ?? [];
  const shown = rows?.filter((c) => showEnded || !isOver(c)) ?? [];

  return (
    <>
      <div className="g2">
        <Box title="New coupon">
          <form onSubmit={(e) => void create(e)} className="stackf" noValidate>
            <div className="pair">
              <Labeled label="Code">{(id) => <input id={id} ref={codeRef} value={f.code} onChange={(e) => set("code")(cleanCode(e.target.value))} placeholder="SPRING15" maxLength={20} autoComplete="off" />}</Labeled>
              <Labeled label="Discount %" hint={`Largest allowed: ${maxPct}%.`}>
                {(id) => <input id={id} type="number" inputMode="numeric" min={1} max={maxPct} value={f.pct} onChange={(e) => set("pct")(e.target.value)} placeholder="15" />}
              </Labeled>
            </div>
            <div className="pair">
              <DayBox label="First day" value={f.first} min={inDays(0)} error={firstErr} onChange={set("first")} />
              <DayBox label="Last day" value={f.ends} min={f.first > inDays(0) ? f.first : inDays(0)} error={lastErr} onChange={set("ends")} />
            </div>
            <Labeled label="Benefit line for buyers (optional)" hint="Shown beside the code on the photo page.">{(id) => <input id={id} value={f.offer} onChange={(e) => set("offer")(e.target.value)} maxLength={80} placeholder="Festival offer" />}</Labeled>
            <Labeled label="Uses in total">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={f.uses} onChange={(e) => set("uses")(e.target.value)} placeholder="No limit" />}</Labeled>
            <Labeled label="Note for photographers (optional)">
              {(id) => <input id={id} value={f.note} onChange={(e) => set("note")(e.target.value)} maxLength={300} placeholder="Festival offer, shown on the shop banner" />}
            </Labeled>
            <ShowToBuyers on={f.listed} onChange={set("listed")} />
            {formErr && <Bad>{formErr}</Bad>}
            <button type="submit" className="b go" disabled={busy || !!firstErr || !!lastErr}>{busy && <Loader2 className="animate-spin" aria-hidden />}Offer it to photographers</button>
          </form>
        </Box>
        <Box title="Coupons">
          {error && <Bad>{error}</Bad>}
          {!rows && <Loader2 className="animate-spin" aria-label="Loading coupons" />}
          {rows?.length === 0 && <Hint>No coupons yet.</Hint>}
          {shown.length > 0 && (
            <ul className="rows mpf-cps">{shown.map((c) => {
              const over = isOver(c);
              const later = !over && new Date(c.starts_at).getTime() > now + 120_000; // a computer clock a little behind ours is not "later"
              const used = `Used ${c.uses}${c.max_uses ? ` of ${c.max_uses}` : ""} ${c.uses === 1 && !c.max_uses ? "time" : "times"}`;
              return (
                <li key={c.id} id={`cp-${c.id}`} className={flash === c.id ? "wrap mpg-at" : "wrap"}>
                  <div className="gr">
                    <b>{c.code}, {c.pct}%</b>
                    <small>{later ? `From ${short(c.starts_at)}. ` : ""}Until {day(c.ends_at)}. <button type="button" className="mpf-u" aria-expanded={looking === c.id} onClick={() => setLooking(looking === c.id ? null : c.id)}>{used}</button>{givenAway(money.get(c.id))}</small>
                    <small>{answers(c)}</small>
                    {c.offer && <small>Buyers read: {c.offer}</small>}
                    {!over && !c.listed && <small>Not shown to buyers</small>}
                    {c.note && <small>Note: {c.note}</small>}
                  </div>
                  <Tag tone={!over && !later ? "ok" : undefined}>{over ? (c.ended_at ? "Ended" : "Finished") : later ? `Starts ${short(c.starts_at)}` : "Running"}</Tag>
                  <IconBtn label={`Copy ${c.code}`} onClick={() => void navigator.clipboard.writeText(c.code).then(() => toast({ title: `${c.code} copied` }), () => undefined)}><Copy size={18} aria-hidden /></IconBtn>
                  <div className="mpf-acts">
                    {!over && editing !== c.id && <Btn aria-label={`Change last day and uses of ${c.code}`} onClick={() => setEditing(c.id)}>Change last day and uses</Btn>}
                    <Btn aria-label={`Copy ${c.code} as new`} onClick={() => copyAsNew(c)}>Copy as new</Btn>
                    {!over && <Btn disabled={ending === c.id} aria-label={`End ${c.code} now`} onClick={() => void stop(c)}>End now</Btn>}
                  </div>
                  {looking === c.id && <UsedBy c={c} />}
                  {editing === c.id && <EditCoupon c={c} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); void load(); }} />}
                </li>
              );
            })}</ul>
          )}
          {!showEnded && ended.length > 0 && (
            <small>{ended.length} ended {ended.length === 1 ? "coupon is" : "coupons are"} hidden. <button type="button" className="mpf-u" onClick={() => setShowEnded(true)}>Show them</button></small>
          )}
        </Box>
      </div>
      <Hint>A coupon works only on photos of photographers who said yes. The discount comes out of their part; our commission stays on the shown price.</Hint>
    </>
  );
}
