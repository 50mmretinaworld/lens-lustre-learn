/**
 * Admin → Marketplace → Coupons (Photo Marketplace step 5, SQL 20261224_8050; new look approved by the Owner, 28 Dec 2026).
 * Offer a coupon to photographers (code, %, last day, use limit, note). They then say yes or no on their
 * "Sell your photos" page; it works only on photos of those who said yes. A coupon's % never changes (photographers
 * accepted THAT %): end it and make another. admin_mp_coupon_save checks every field again.
 * Buyers see the code on the photo page with the benefit line (SQL 20261229_8220), unless "Show this code to buyers" is off.
 */
import { useCallback, useEffect, useState } from "react";
import { Copy, Loader2, Pencil } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { getSettings, marketErrorText } from "@/lib/marketplace/api";
import { adminCoupons, cleanCode, COUPON_RE, endCoupon, saveCoupon, setCoupon, type AdminCoupon } from "@/lib/marketplace/coupons";
import { Box, Btn, Hint, IconBtn, Labeled, SwitchInput, Tag } from "./fields";
import { DateBox } from "@/components/ui/date-box";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** How many photographers said yes and no: counts, not names. */
const answers = (c: AdminCoupon) => `${c.accepted} ${c.accepted === 1 ? "photographer" : "photographers"} said yes, ${c.declined} said no`;
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

/** The last day as it is written in the date box, and back to the last second of that day in India. */
const dayBox = (s: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(s));
const dayEnd = (d: string) => new Date(`${d}T23:59:59+05:30`).toISOString();

function ShowToBuyers({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <label className="tick"><SwitchInput checked={on} onChange={(e) => onChange(e.target.checked)} /><span>Show this code to buyers<small>Off: only somebody you give the code to can use it.</small></span></label>;
}

/** What may change while it runs: benefit line, shown or not, last day, uses. */
function EditCoupon({ c, onDone, onCancel }: { c: AdminCoupon; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ offer: c.offer ?? "", listed: c.listed, ends: dayBox(c.ends_at), uses: c.max_uses ? String(c.max_uses) : "" });
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = f.uses.trim() ? Number(f.uses) : null;
    if (u !== null && (!Number.isInteger(u) || u < 1)) { setErr("Uses: a whole number, or leave it empty for no limit."); return; }
    if (!f.ends) { setErr("Choose the last day."); return; }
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
        <Labeled label="Last day">{(id) => <DateBox id={id} type="date" required min={inDays(0)} max={inDays(700)} value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} />}</Labeled>
        <Labeled label="Uses in total">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={f.uses} placeholder="No limit" onChange={(e) => setF({ ...f, uses: e.target.value })} />}</Labeled>
      </div>
      <ShowToBuyers on={f.listed} onChange={(listed) => setF({ ...f, listed })} />
      {err && <Bad>{err}</Bad>}
      <div className="flex gap-2"><button className="b go" disabled={busy}>{busy && <Loader2 className="animate-spin" size={18} aria-hidden />}Save</button><Btn onClick={onCancel}>Cancel</Btn></div>
    </form>
  );
}

export default function CouponsTab() {
  const [maxPct, setMaxPct] = useState(50);
  const [rows, setRows] = useState<AdminCoupon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pct, setPct] = useState("20");
  const [ends, setEnds] = useState(inDays(30));
  const [uses, setUses] = useState("");
  const [note, setNote] = useState("");
  const [offer, setOffer] = useState(""), [listed, setListed] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setRows(await adminCoupons()); setError(null); } catch (e) { setError(marketErrorText(e)); setRows((r) => r ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { getSettings().then((s) => setMaxPct(s.coupon_max_pct), () => undefined); }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const k = cleanCode(code);
    const p = Number(pct);
    const u = uses.trim() ? Number(uses) : null;
    if (!COUPON_RE.test(k)) { setFormErr("The code is 4 to 20 letters or numbers."); return; }
    if (!Number.isInteger(p) || p < 1 || p > maxPct) { setFormErr(`The discount is 1 to ${maxPct}%. Change the largest in Prices and money.`); return; }
    if (!ends) { setFormErr("Choose the last day."); return; }
    if (u != null && (!Number.isInteger(u) || u < 1)) { setFormErr("Uses: a whole number, or leave it empty for no limit."); return; }
    setBusy(true);
    try {
      const id = await saveCoupon({ code: k, pct: p, startsAt: null, endsAt: dayEnd(ends), maxUses: u, note });
      if (offer.trim() || !listed) await setCoupon(id, { offer: offer.trim(), listed });
      toast({ title: `${k} offered`, description: "Photographers see it on their Sell page and can say yes." });
      setCode(""); setNote(""); setUses(""); setOffer(""); setListed(true);
      await load();
    } catch (err) {
      setFormErr(marketErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async (c: AdminCoupon) => {
    setEnding(c.id); setError(null);
    try { await endCoupon(c.id); toast({ title: `${c.code} ended` }); await load(); } catch (e) { setError(marketErrorText(e)); } finally { setEnding(null); }
  };

  return (
    <>
      <div className="g2">
        <Box title="New coupon">
          <form onSubmit={(e) => void create(e)} className="stackf" noValidate>
            <Labeled label="Code">{(id) => <input id={id} value={code} onChange={(e) => setCode(cleanCode(e.target.value))} placeholder="SPRING15" maxLength={20} autoComplete="off" />}</Labeled>
            <Labeled label="Discount %" hint={`Largest allowed: ${maxPct}%.`}>
              {(id) => <input id={id} type="number" inputMode="numeric" min={1} max={maxPct} value={pct} onChange={(e) => setPct(e.target.value)} placeholder="15" />}
            </Labeled>
            <Labeled label="Benefit line for buyers (optional)" hint="Shown beside the code on the photo page.">{(id) => <input id={id} value={offer} onChange={(e) => setOffer(e.target.value)} maxLength={80} placeholder="Festival offer" />}</Labeled>
            <Labeled label="Last day">{(id) => <DateBox id={id} type="date" required min={inDays(0)} max={inDays(365)} value={ends} onChange={(e) => setEnds(e.target.value)} />}</Labeled>
            <Labeled label="Uses in total">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={uses} onChange={(e) => setUses(e.target.value)} placeholder="No limit" />}</Labeled>
            <Labeled label="Note for photographers (optional)">
              {(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Festival offer, shown on the shop banner" />}
            </Labeled>
            <ShowToBuyers on={listed} onChange={setListed} />
            {formErr && <Bad>{formErr}</Bad>}
            <button type="submit" className="b go" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}Offer it to photographers</button>
          </form>
        </Box>
        <Box title="Coupons">
          {error && <Bad>{error}</Bad>}
          {!rows && <Loader2 className="animate-spin" aria-label="Loading coupons" />}
          {rows?.length === 0 && <Hint>No coupons yet.</Hint>}
          {rows && rows.length > 0 && (
            <ul className="rows">{rows.map((c) => {
              const open = !c.ended_at && new Date(c.ends_at).getTime() > Date.now();
              return (
                <li key={c.id} className={editing === c.id ? "wrap" : undefined}>
                  <div className="gr">
                    <b>{c.code}, {c.pct}%</b>
                    <small>Until {day(c.ends_at)}. {c.max_uses ? `Used ${c.uses} of ${c.max_uses} uses` : `Used ${c.uses}, no limit`}</small>
                    <small>{answers(c)}</small>
                    {c.offer && <small>Buyers read: {c.offer}</small>}
                    {open && !c.listed && <small>Not shown to buyers</small>}
                    {c.note && <small>Note: {c.note}</small>}
                  </div>
                  <Tag tone={open ? "ok" : undefined}>{open ? "Running" : c.ended_at ? "Ended" : "Finished"}</Tag>
                  <IconBtn label={`Copy ${c.code}`} onClick={() => void navigator.clipboard.writeText(c.code).then(() => toast({ title: `${c.code} copied` }), () => undefined)}><Copy size={18} aria-hidden /></IconBtn>
                  {open && editing !== c.id && <IconBtn label={`Change ${c.code}`} onClick={() => setEditing(c.id)}><Pencil size={18} aria-hidden /></IconBtn>}
                  {open && <Btn disabled={ending === c.id} aria-label={`End ${c.code} now`} onClick={() => void stop(c)}>End now</Btn>}
                  {editing === c.id && <EditCoupon c={c} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); void load(); }} />}
                </li>
              );
            })}</ul>
          )}
        </Box>
      </div>
      <Hint>A coupon works only on photos of photographers who said yes. The discount comes out of their part; our commission stays on the shown price.</Hint>
    </>
  );
}
