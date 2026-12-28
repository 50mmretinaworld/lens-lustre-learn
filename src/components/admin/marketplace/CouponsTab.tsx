/**
 * Admin → Marketplace → Coupons (Photo Marketplace step 5, SQL 20261224_8050; new look approved by the Owner, 28 Dec 2026).
 * Offer a coupon to photographers (code, %, last day, use limit, note). They then say yes or no on their
 * "Sell your photos" page; it works only on photos of those who said yes. A coupon's % never changes (photographers
 * accepted THAT %): end it and make another. admin_mp_coupon_save checks every field again.
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { getSettings, marketErrorText } from "@/lib/marketplace/api";
import { adminCoupons, cleanCode, COUPON_RE, endCoupon, saveCoupon, type AdminCoupon } from "@/lib/marketplace/coupons";
import { Box, Btn, Hint, Labeled, Tag } from "./fields";

const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** How many photographers said yes and no: counts, not names. */
const answers = (c: AdminCoupon) => `${c.accepted} ${c.accepted === 1 ? "photographer" : "photographers"} said yes, ${c.declined} said no`;
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

export default function CouponsTab() {
  const [maxPct, setMaxPct] = useState(50);
  const [rows, setRows] = useState<AdminCoupon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pct, setPct] = useState("20");
  const [ends, setEnds] = useState(inDays(30));
  const [uses, setUses] = useState("");
  const [note, setNote] = useState("");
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
      await saveCoupon({ code: k, pct: p, startsAt: null, endsAt: new Date(`${ends}T23:59:59+05:30`).toISOString(), maxUses: u, note });
      toast({ title: `${k} offered`, description: "Photographers see it on their Sell page and can say yes." });
      setCode(""); setNote(""); setUses("");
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
            <Labeled label="Last day">{(id) => <input id={id} type="date" min={inDays(0)} max={inDays(365)} value={ends} onChange={(e) => setEnds(e.target.value)} />}</Labeled>
            <Labeled label="Uses in total">{(id) => <input id={id} type="number" inputMode="numeric" min={1} value={uses} onChange={(e) => setUses(e.target.value)} placeholder="No limit" />}</Labeled>
            <Labeled label="Note for photographers (optional)">
              {(id) => <input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Festival offer, shown on the shop banner" />}
            </Labeled>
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
                <li key={c.id}>
                  <div className="gr">
                    <b>{c.code}, {c.pct}%</b>
                    <small>Until {day(c.ends_at)}. {c.max_uses ? `Used ${c.uses} of ${c.max_uses} uses` : `Used ${c.uses}, no limit`}</small>
                    <small>{answers(c)}</small>
                    {c.note && <small>{c.note}</small>}
                  </div>
                  <Tag tone={open ? "ok" : undefined}>{open ? "Running" : c.ended_at ? "Ended" : "Finished"}</Tag>
                  {open && <Btn disabled={ending === c.id} aria-label={`End ${c.code} now`} onClick={() => void stop(c)}>End now</Btn>}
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
