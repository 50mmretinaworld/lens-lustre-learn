/**
 * Admin → Marketplace → Photographers (designs approved 28 and 29 Dec 2026): ONE search over Waiting, Approved, Turned
 * down and Suspended (PeopleFind), one row per photographer. Applications → Approve (shows the Wallet bank name beside
 * the legal name, needs "ID and bank checked") / Turn down (reason) / Suspend (reason) / Take back; each approved
 * photographer's own terms: commission, photo limit, cover picture, first on the shop page. The counts open Photos and
 * Orders for that photographer; two accounts with the same legal name or PAN ending are flagged.
 */
import "@/styles/mp-E.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Image as ImageIcon, Loader2, Star } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { memberPath } from "@/lib/urlHelpers";
import { setSeller, type SellerTerms } from "@/lib/marketplace/adminPage";
import {
  adminDecide, adminListSellers, decisionsFor, getSettings, marketErrorText,
  type AdminSellerRow, type MarketSettings, type SellerDecision,
} from "@/lib/marketplace/api";
import {
  EMPTY, SORTS, TABS, TAB_NAME, compareSearch, countLinks, moneyText, nothingHere, sameName, twinWords, twins, view,
  type Ctx, type Match, type SearchState, type SortKey, type TabKey, type Twin,
} from "@/lib/marketplace/sellerSearch";
import { Btn, Hint, Picture } from "./fields";
import { Lit, PeopleFind, RoundFace } from "./PeopleFind";
import { PicturePicker } from "./PicturePicker";
import { useAskedParams } from "./useAskedParams";

const DECISION_WORD: Record<SellerDecision, string> = { approve: "Approve", reject: "Turn down", suspend: "Suspend", reinstate: "Take back" };
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/** The cover button of an approved photographer (as drawn), or the round face of anyone else. */
function Cover({ row, onPick }: { row: AdminSellerRow; onPick: () => void }) {
  if (row.status !== "approved") return <RoundFace row={row} />;
  return (
    <button type="button" className="cov" aria-label="Change the cover picture" onClick={onPick}>
      {row.cover ? <Picture value={row.cover} /> : <ImageIcon size={20} aria-hidden />}
    </button>
  );
}

/** An approved photographer's own commission and photo limit (an empty box means the normal one), and the star. Saved when a box is left. */
function Terms({ row, normal, onSave, busy }: { row: AdminSellerRow; normal: MarketSettings | null; onSave: (p: SellerTerms) => void; busy: boolean }) {
  const [own, setOwn] = useState(row.own_commission === null ? "" : String(row.own_commission));
  const [limit, setLimit] = useState(row.own_limit === null ? "" : String(row.own_limit));
  const num = (t: string) => (t.trim() === "" ? null : Number(t));
  const leave = () => {
    const a = num(own), b = num(limit);
    if (a === row.own_commission && b === row.own_limit) return;
    if ([a, b].some((x) => x !== null && !Number.isFinite(x))) { toast({ title: "Write a number, or leave it empty" }); return; }
    onSave({ own_commission: a, own_limit: b });
  };
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") e.currentTarget.blur(); };
  return (
    <>
      <label className="mini">Commission<span><input inputMode="decimal" value={own} disabled={busy} placeholder={normal ? String(normal.commission_pct) : ""} onChange={(e) => setOwn(e.target.value)} onBlur={leave} onKeyDown={enter} />%</span></label>
      <label className="mini">Photo limit<span><input inputMode="numeric" value={limit} disabled={busy} placeholder={normal ? String(normal.max_photos_per_seller) : ""} onChange={(e) => setLimit(e.target.value)} onBlur={leave} onKeyDown={enter} /></span></label>
      <button type="button" className="ico star" aria-pressed={row.star} aria-label="Show first on the shop page" title="Show first on the shop page" disabled={busy} onClick={() => onSave({ star: !row.star })}>
        <Star size={22} aria-hidden />
      </button>
    </>
  );
}

/** The legal name, the name on the Wallet bank account and whether they match (checklist 31). */
export function BankCheck({ row }: { row: AdminSellerRow }) {
  const m = sameName(row.legal_name, row.bank_name ?? null);
  return (
    <div className="idchk">
      <div className="fd"><em>Legal name</em><span className="ip">{row.legal_name}</span></div>
      <div className="fd"><em>Name on the Wallet bank account</em>
        <span className="ipt">
          <span className={m === "same" ? "ip" : "ip er"}>{row.bank_name ?? "No bank account in the Wallet yet"}</span>
          {m === "same" ? <span className="tg ok">Same name</span> : <span className="tg bad">Not the same</span>}
        </span>
      </div>
      <div className="fd"><em>PAN, last 4</em><span className="ip">{row.pan_last4}</span></div>
    </div>
  );
}

function DecideDialog({ row, decision, onClose, onDone }: {
  row: AdminSellerRow; decision: SellerDecision; onClose: () => void; onDone: () => void;
}) {
  const [kyc, setKyc] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsKyc = decision === "approve" || decision === "reinstate";
  const needsNote = decision === "reject" || decision === "suspend";
  const word = row.status === "rejected" && decision === "approve" ? "Take back" : DECISION_WORD[decision];
  const go = async () => {
    setErr(null);
    if (needsKyc && !kyc) { setErr("Tick \"ID and bank checked\" first."); return; }
    if (needsNote && !note.trim()) { setErr("Write the reason. The member sees it."); return; }
    setBusy(true);
    try {
      await adminDecide(row.user_id, decision, kyc, note);
      toast({ title: `${word}: done`, description: row.full_name ?? row.legal_name });
      onDone();
    } catch (e) {
      setErr(marketErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={needsKyc ? "mpa mpe-dlg sm:max-w-[620px]" : "mpa mpe-dlg"}>
        <DialogHeader>
          <DialogTitle>{word} <MemberName userId={row.user_id} name={row.full_name ?? row.legal_name} />?</DialogTitle>
          <DialogDescription>
            {needsKyc ? `Applied ${day(row.applied_at)}` : `Legal name ${row.legal_name}, PAN ending ${row.pan_last4}, applied ${day(row.applied_at)}`}
          </DialogDescription>
        </DialogHeader>
        {needsKyc && <BankCheck row={row} />}
        <div className="space-y-1.5">
          <Label htmlFor="mp-note">{needsNote ? "Reason (shown to them)" : "Note (optional, shown to them)"}</Label>
          <Textarea id="mp-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} />
        </div>
        {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
        <DialogFooter className="decfoot">
          {needsKyc && (
            <div className="flex items-center gap-2 sm:mr-auto">
              <Checkbox id="mp-kyc" checked={kyc} onCheckedChange={(v) => setKyc(v === true)} />
              <Label htmlFor="mp-kyc" className="text-sm font-semibold">ID and bank checked</Label>
            </div>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={needsNote ? "destructive" : "default"} onClick={() => void go()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {word}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ x, tab, normal, agreement, flash, twinsOf, onDecide, onChanged, onCompare }: {
  x: Match; tab: TabKey; normal: MarketSettings | null; agreement: string | null; flash: boolean; twinsOf: Twin[];
  onDecide: (d: SellerDecision) => void; onChanged: () => void; onCompare: (t: Twin) => void;
}) {
  const { r, hits } = x;
  const [busy, setBusy] = useState(false), [pick, setPick] = useState(false), [err, setErr] = useState<string | null>(null);
  const save = async (patch: SellerTerms) => {
    setBusy(true); setErr(null);
    try { await setSeller(r.user_id, patch); toast({ title: "Saved" }); onChanged(); } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  const link = memberPath(r.handle);
  const a = r.status === "approved", to = countLinks(r);
  const tags: [string, string][] = [
    ...(r.agreement_version !== agreement ? [["w", "Old agreement"] as [string, string]] : []),
    ...(!r.kyc_checked ? [["w", "ID and bank not checked"] as [string, string]] : []),
    ...(r.own_commission != null ? [["", "Own commission"] as [string, string]] : []),
    ...(tab === "all" ? [[a ? "o" : r.status === "pending" ? "w" : "x", TAB_NAME[r.status]] as [string, string]] : []),
  ];
  return (
    <li id={`ps-${r.user_id}`} className={flash ? "flash" : undefined}>
      <Cover row={r} onPick={() => setPick(true)} />
      <div className="who">
        <div><b><MemberName userId={r.user_id} name={r.full_name ?? "Deleted account"}><Lit text={r.full_name ?? "Deleted account"} hits={hits.name} /></MemberName></b></div>
        {link && <div><a href={link} target="_blank" rel="noreferrer" className="hover:underline"><Lit text={`@${r.handle}`} hits={hits.handle} /></a></div>}
        {r.about_work && <div className="whitespace-pre-line"><Lit text={r.about_work} hits={hits.work} /></div>}
        <div>Legal name <Lit text={r.legal_name} hits={hits.legal} />, PAN ending <Lit text={r.pan_last4} hits={hits.pan} /></div>
        <div>
          Applied {day(r.applied_at)}, agreement <Lit text={r.agreement_version} hits={hits.agr} />{r.kyc_checked ? ", ID and bank checked" : ""}
          {r.reviewed_at ? `, decided ${day(r.reviewed_at)}` : ""}
        </div>
        {a && (
          <div className="ps-cnt">
            <Link to={to.live}>{r.photos_live} on sale</Link>
            <Link to={to.sold}>{r.sold} sold</Link>
            <Link to={to.earned}>{moneyText(r.earned_inr ?? 0, r.earned_usd ?? 0)} earned</Link>
            <Link to={to.held}>{moneyText(r.held_inr ?? 0, r.held_usd ?? 0)} held</Link>
          </div>
        )}
        {r.admin_note && <div>Note: <Lit text={r.admin_note} hits={hits.note} /></div>}
        {(tags.length > 0 || twinsOf.length > 0) && (
          <div className="why">
            {tags.map(([c, l]) => <span key={l} className={c}>{l}</span>)}
            {twinsOf.map((t) => (
              <span key={t.other.user_id} className="twin">
                <span className="wn">{twinWords(t)} {t.other.handle ? `@${t.other.handle}` : <MemberName userId={t.other.user_id} name={t.other.full_name ?? "another account"} />}</span>
                <button type="button" className="link" onClick={() => onCompare(t)}>Compare</button>
              </span>
            ))}
          </div>
        )}
      </div>
      {a && <Terms key={`${r.own_commission}/${r.own_limit}`} row={r} normal={normal} busy={busy} onSave={(p) => void save(p)} />}
      <div className="ps-act">
        {decisionsFor(r.status).map((d) => (
          <Btn key={d} tone={d === "approve" && r.status === "pending" ? "go" : undefined} onClick={() => onDecide(d)}>
            {r.status === "rejected" && d === "approve" ? "Take back" : DECISION_WORD[d]}
          </Btn>
        ))}
      </div>
      {err && <small role="alert" className="basis-full !text-destructive">{err}</small>}
      {pick && <PicturePicker value={r.cover ?? ""} onPick={(v) => void save({ cover: v })} onClose={() => setPick(false)} />}
    </li>
  );
}

export function SellersPage() {
  const [rows, setRows] = useState<AdminSellerRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [normal, setNormal] = useState<MarketSettings | null>(null);
  const [st, setSt] = useState<SearchState>(EMPTY);
  const [tabSet, setTabSet] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [acting, setActing] = useState<{ row: AdminSellerRow; decision: SellerDecision } | null>(null);
  useEffect(() => { getSettings().then(setNormal, () => undefined); }, []);

  // every status at once: the search, the tab counts and the twins work over all of them
  const load = useCallback(async () => {
    try { setRows(await adminListSellers(null)); setErr(null); } catch (e) { setErr(marketErrorText(e)); setRows((r) => r ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // the page opens on Waiting while somebody waits, otherwise on Approved
  useEffect(() => {
    if (!rows || tabSet) return;
    setTabSet(true);
    if (rows.some((r) => r.status === "pending")) setSt((s) => ({ ...s, tab: "pending" }));
  }, [rows, tabSet]);
  // ?person=<id> (the search box of the Dashboard) shows that photographer
  const [params, setParams] = useAskedParams();
  const askedPerson = params.get("person");
  useEffect(() => {
    if (!askedPerson || !rows) return;
    const r = rows.find((x) => x.user_id === askedPerson);
    if (r) { setTabSet(true); setSt((s) => ({ ...s, q: r.full_name ?? "", tab: r.status })); setFlash(r.user_id); }
    setParams((p) => { p.delete("person"); return p; }, { replace: true });
  }, [askedPerson, rows, setParams]);
  useEffect(() => {
    if (!flash) return;
    document.getElementById(`ps-${flash}`)?.scrollIntoView?.({ block: "nearest" });
    const t = setTimeout(() => setFlash(null), 1800);
    return () => clearTimeout(t);
  }, [flash]);

  const ctx: Ctx = useMemo(() => ({ agreement: normal?.agreement_version ?? null, commission: normal?.commission_pct ?? 10, now: Date.now() }), [normal]);
  const all = useMemo(() => rows ?? [], [rows]);
  const v = useMemo(() => view(all, st, ctx), [all, st, ctx]);
  const pairs = useMemo(() => twins(all), [all]);
  const set = useCallback((f: (s: SearchState) => SearchState) => setSt(f), []);

  if (!rows) return <Loader2 className="animate-spin" aria-label="Loading photographers" />;
  const none = v.here.length ? null : nothingHere(all, st, ctx);

  return (
    <div className="pse">
      <PeopleFind rows={all} st={st} set={set} ctx={ctx} v={v} onPerson={(r) => { setSt((s) => ({ ...s, q: r.full_name ?? s.q, tab: r.status })); setFlash(r.user_id); }} />
      <div className="tabs pstabs" role="tablist" aria-label="Photographer status">
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={st.tab === k} className={v.on && v.tabs[k] ? "hit" : v.on ? "zero" : undefined} onClick={() => setSt((s) => ({ ...s, tab: k }))}>
            {l}<em>{v.tabs[k]}</em>
          </button>
        ))}
      </div>
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <section className="p box">
        <div className="line head">
          <div><h2>{st.tab === "all" ? "All photographers" : TAB_NAME[st.tab]}</h2><p className="say">{v.on ? `${v.here.length} of ${v.total} shown` : `${v.total} photographer${v.total === 1 ? "" : "s"}`}</p></div>
          <label><span className="sr-only">Order</span>
            <select value={st.sort} onChange={(e) => { const sort = e.target.value as SortKey; setSt((s) => ({ ...s, sort })); }}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        </div>
        {v.loose && v.ok.length > 0 && <p className="close">Nobody is written exactly “{st.q.trim()}”. These are close.</p>}
        {v.here.length ? (
          <ul className="prow">
            {v.here.map((x) => (
              <Row key={x.r.user_id} x={x} tab={st.tab} normal={normal} agreement={ctx.agreement} flash={flash === x.r.user_id} twinsOf={pairs.get(x.r.user_id) ?? []}
                onDecide={(decision) => setActing({ row: x.r, decision })} onChanged={() => void load()}
                onCompare={(t) => { setSt((s) => ({ ...compareSearch(x.r, t), sort: s.sort })); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
            ))}
          </ul>
        ) : !v.on ? (
          <div className="none"><h2>No photographers here</h2></div>
        ) : (
          <div className="none">
            <h2>Nobody in {st.tab === "all" ? "any tab" : TAB_NAME[st.tab]} fits this search</h2>
            {none && none.other.length > 0 && (
              <><p>But we found some in another tab.</p><div className="line">{none.other.map((o) => <Btn key={o.tab} tone="go" onClick={() => setSt((s) => ({ ...s, tab: o.tab }))}>{o.n} found in {o.label}</Btn>)}</div></>
            )}
            {none && none.less.length > 0 && (
              <div className="line">{none.less.map((o) => <Btn key={o.key} onClick={() => setSt((s) => ({ ...s, f: s.f.filter((f) => f !== o.key) }))}>Without “{o.label}”: {o.n}</Btn>)}</div>
            )}
            {none && !none.other.length && !none.less.length && <p>Check the spelling, or try the last characters of the PAN.</p>}
            <button type="button" className="link" onClick={() => setSt((s) => ({ ...s, q: "", f: [], min: {}, only: null }))}>Clear the search</button>
          </div>
        )}
      </section>
      <Hint>Own commission: leave it empty for the normal one. A change applies to new sales only.</Hint>
      {acting && (
        <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />
      )}
    </div>
  );
}
