/**
 * Admin → Marketplace → Photos: check new photos, correct words, category and topics, Editor's choice, first place, hide,
 * many at once, our figures (Love score, reported sales), past sales and "ask for another price". The database searches,
 * orders and counts (SQL 20261229_8220), so nothing is lost behind the newest 500; the box finds a photo by its number too.
 * Unit I (SQL 20261229_8300, drawing "Admin: Photos and Edit photo"): a range of upload days, more photos as you scroll,
 * "200 of 1,284 chosen" with "Choose all 1,284" (every photo that fits, not only the loaded ones), first place, Editor's
 * choice on and off, change or take off the category, turn down with a reason, and Undo after each bulk change.
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImageOff, Loader2, Pencil, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { editPhotos, undoSteps, type BulkPatch, type PhotoWas, type UndoKind } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { fromPrices } from "@/lib/marketplace/money";
import {
  addedOn, adminPhotoCounts, adminPhotoIds, adminPhotos, FAIL_WORDS, photoNo, photoSize, previewUrl, saleOf, STATUS_WORDS, type AdminPhotoRow, type AdminSort, type PhotoDecision,
} from "@/lib/marketplace/photos";
import { useDraft } from "./draft";
import { Btn, Hint, Tabs, Tag } from "./fields";
import { FindBox } from "./FindBox";
import { PhotoDrawer } from "./PhotoDrawer";
import { BulkTurnDown, DecideDialog } from "./PhotoDecide";
import { RangeBox, type Days } from "./RangeBox";
import { useAskedParams } from "./useAskedParams";
import "@/styles/mp-F.css";
import "@/styles/mp-I.css";

const STATES = [["review", "Waiting"], ["live", "On sale"], ["hidden", "Hidden"], ["rejected", "Turned down"], ["other", "Others"]] as const;
type StateKey = (typeof STATES)[number][0];
const tabOf = (r: AdminPhotoRow): StateKey => STATES.find(([k]) => k === r.status)?.[0] ?? "other";
const SORTS: [AdminSort, string][] = [["new", "Newest first"], ["old", "Oldest first"], ["sold", "Best selling"], ["price_low", "Price: low to high"], ["price_high", "Price: high to low"]];
const PAGE = 60;
const n = (x: number) => x.toLocaleString("en-IN");
const photos = (x: number) => `${n(x)} ${x === 1 ? "photo" : "photos"}`;
/** Days in India time, "YYYY-MM-DD". */
const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const back = (days: number): Days => ({ from: day(new Date(Date.now() - (days - 1) * 864e5)), to: day(new Date()) });
/** Only a photo waiting or on sale can be turned down (admin_mp_photo_decide). */
const CAN_TURN_DOWN: readonly string[] = ["review", "live"];

/** The line with Undo after a bulk change. `undo` is null when the change cannot be taken back. */
interface Done { text: string; undo: { kind: UndoKind; before: PhotoWas[] } | null }

export function PhotosPage() {
  const { live } = useDraft(); // a photo can only be in a category that is published
  const [params, setParams] = useAskedParams();
  const [state, setState] = useState<StateKey>("review");
  const [rows, setRows] = useState<AdminPhotoRow[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(""), [word, setWord] = useState("");
  const [sort, setSort] = useState<AdminSort>("new"), [category, setCategory] = useState(""), [choice, setChoice] = useState(false);
  const [range, setRange] = useState<Days | null>(null);
  const [person, setPerson] = useState<{ id: string; name: string | null } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [turning, setTurning] = useState(false);
  const [editing, setEditing] = useState<AdminPhotoRow | null>(null);
  const [acting, setActing] = useState<{ row: AdminPhotoRow; decision: PhotoDecision } | null>(null);

  useEffect(() => { const t = setTimeout(() => setWord(q.trim()), q ? 300 : 0); return () => clearTimeout(t); }, [q]);
  const ask = useMemo(() => ({ q: word, category, choice, seller: person?.id, from: range?.from, to: range?.to }), [word, category, choice, person, range]);
  const turn = useRef(0), held = useRef(0), known = useRef(new Set<string>());
  const [dry, setDry] = useState(false);
  // which question the open list answers: photos of another tab, search or filter never stay in it, and cannot be pressed
  const key = JSON.stringify([state, sort, ask]);
  const [listOf, setListOf] = useState("");
  const ofRef = useRef("");
  const load = useCallback(async (more = false) => {
    const next = more && ofRef.current === key;
    const mine = ++turn.current;
    setMore(next);
    try {
      // after a change the list keeps its length: as many photos as were open before
      const page = { status: state, sort, ...ask, ...(next ? { offset: held.current, limit: PAGE } : { limit: Math.min(500, Math.max(PAGE, held.current)) }) };
      const [list, c] = await Promise.all([adminPhotos(page), adminPhotoCounts(ask)]);
      if (mine !== turn.current) return;
      // a next page that brings nothing new stops loading by scroll (the button stays), so it never asks again and again
      const fresh = list.filter((r) => !known.current.has(r.id));
      known.current = new Set([...(next ? known.current : []), ...list.map((r) => r.id)]);
      setDry(next && fresh.length === 0);
      setRows((old) => { const all = next ? [...new Map([...(old ?? []), ...list].map((r) => [r.id, r])).values()] : list; held.current = all.length; return all; });
      ofRef.current = key; setListOf(key); setCounts(c); setErr(null);
    } catch (e) { if (mine === turn.current) { setErr(marketErrorText(e)); setRows((r) => r ?? []); } } finally { if (mine === turn.current) setMore(false); }
  }, [ask, sort, state, key]);
  useEffect(() => { held.current = 0; setSel([]); void load(); }, [load]);
  // the line with Undo goes after half a minute
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(null), 30_000); return () => clearTimeout(t); }, [done]);

  const openPhoto = useCallback(async (id: string) => {
    try {
      const [r] = await adminPhotos({ ids: [id] });
      if (!r) { setErr("This photo is not there any more."); return; }
      setState(tabOf(r));
      if (tabOf(r) === "other") setQ(photoNo(r.id)); else setEditing(r);
    } catch (e) { setErr(marketErrorText(e)); }
  }, []);
  // /admin/mp_photos?edit=<id> (a best seller on the Dashboard) opens that photo
  const asked = params.get("edit");
  useEffect(() => {
    if (!asked) return;
    void openPhoto(asked);
    setParams((p) => { p.delete("edit"); return p; }, { replace: true });
  }, [asked, openPhoto, setParams]);
  // /admin/mp_photos?seller=<id>&who=…&state=live (a count on Photographers) shows only that photographer's photos
  const askedSeller = params.get("seller");
  const askedState = params.get("state");                                // ?state=other alone: "uploads failed" on the Dashboard
  useEffect(() => {
    if (!askedSeller && !askedState) return;
    const who = params.get("who"), st = askedState;
    if (askedSeller) setPerson({ id: askedSeller, name: who || null });
    if (STATES.some(([k]) => k === st)) setState(st as StateKey);
    setParams((p) => { p.delete("seller"); p.delete("who"); p.delete("state"); return p; }, { replace: true });
  }, [askedSeller, askedState, params, setParams]);

  // more photos as you scroll: the end of the list loads the next page when it comes into view
  const end = useRef<HTMLDivElement>(null);
  const shown = rows?.length ?? 0, here = counts[state] ?? 0, stale = listOf !== key;
  useEffect(() => {
    const el = end.current;
    if (!el || stale || shown >= here || more || dry || typeof IntersectionObserver === "undefined") return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) void load(true); }, { rootMargin: "600px 0px" });
    o.observe(el);
    return () => o.disconnect();
  }, [stale, shown, here, more, dry, load]);

  const chosen = useMemo(() => new Set(sel), [sel]);
  const changed = () => { void load(); if (editing) void adminPhotos({ ids: [editing.id] }).then(([r]) => setEditing((e) => (e && r ? r : e)), () => undefined); };
  const catName = useMemo(() => new Map(live.cats.map((c) => [c.id, c.name])), [live.cats]);
  if (!rows) return <Loader2 className="animate-spin" aria-label="Loading photos" />;

  const list = rows;
  const elsewhere = STATES.filter(([k]) => k !== state && (counts[k] ?? 0) > 0);
  const filtered = word !== "" || category !== "" || choice || person !== null || range !== null;
  const canChoose = !stale && state !== "other" && here > 0 && list.length > 0;

  /** Every photo that fits the tab, search and filters (a database before 8300: the loaded ones). */
  const chooseAll = async () => {
    setBusy("Choosing…"); setErr(null);
    try { setSel(await adminPhotoIds({ status: state, ...ask })); }
    catch { setSel(list.map((r) => r.id)); }
    finally { setBusy(null); }
  };

  /** One bulk change for all chosen photos, in safe steps. `undo` names what Undo puts back (null: it cannot be taken back). */
  const many = async (patch: BulkPatch, text: (k: number) => string, undo: UndoKind | null) => {
    const ids = sel;
    setBusy(`Changing ${photos(ids.length)}…`); setErr(null); setDone(null);
    try {
      const r = await editPhotos(ids, patch, (k, all) => setBusy(`Changing ${n(k)} of ${n(all)}…`));
      // a database before 8300 answers no earlier values: the loaded photos still know theirs
      const old = new Map(list.map((x) => [x.id, x]));
      const failed = new Set(r.failed.map((f) => f.id));
      const before: PhotoWas[] = r.before.length ? r.before
        : ids.filter((id) => !failed.has(id) && old.has(id)).map((id) => { const x = old.get(id)!; return { id, category: x.category, choice: x.choice, pin: x.pin, status: x.status }; });
      if (r.done) setDone({ text: text(r.done), undo: undo && before.length ? { kind: undo, before } : null });
      if (r.failed.length) setErr(`${photos(r.failed.length)} could not be changed: ${marketErrorText(r.failed[0].why)}`);
      setSel(r.failed.map((f) => f.id));
      await load();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  };

  const takeBack = async (d: Done) => {
    if (!d.undo) return;
    setBusy("Putting back…"); setErr(null); setDone(null);
    try {
      let k = 0;
      const why: string[] = [];
      for (const s of undoSteps(d.undo.kind, d.undo.before)) {
        const r = await editPhotos(s.ids, s.patch);
        k += r.done; why.push(...r.failed.map((f) => f.why));
      }
      setDone({ text: `Undone: ${photos(k)} ${k === 1 ? "is" : "are"} back as before.`, undo: null });
      if (why.length) setErr(`${photos(why.length)} could not be put back: ${marketErrorText(why[0])}`);
      await load();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(null); }
  };

  const catWords = (id: string) => (id === "" ? "taken off" : `changed to ${catName.get(id) ?? id}`);

  return (
    <>
      <Tabs label="Photo status" value={state} onPick={(s) => setState(s)}
        options={STATES.map(([k, t]) => [k, `${t} ${n(counts[k] ?? 0)}`] as const)} />
      <div className="tools mpi-tools">
        <FindBox value={q} onType={setQ} label="Find a photo" placeholder="#number, title, topic or photographer" onPhoto={(p) => { setQ(""); void openPhoto(p.id); }} onPerson={(p) => { setQ(""); setPerson(p); }} onEnter={() => setWord(q.trim())} />
        <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as AdminSort)}>{SORTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option><option value="-">No category</option>{live.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <RangeBox label="Upload days" value={range} onChange={setRange} quick={[["Last 7 days", back(7)], ["Last 30 days", back(30)], ["All dates", null]]} />
        <label className="tick"><input type="checkbox" checked={choice} onChange={(e) => setChoice(e.target.checked)} />Editor's choice</label>
        {canChoose && sel.length === 0 && <Btn disabled={busy !== null} onClick={() => void chooseAll()}>Choose all {n(here)}</Btn>}
      </div>
      {person && <div className="chips"><span>By <MemberName userId={person.id} name={person.name ?? "—"} /><button type="button" aria-label="Show every photographer" onClick={() => setPerson(null)}><X size={15} aria-hidden /></button></span></div>}
      {sel.length > 0 && (
        <div className="bulk mpi-bulk" role="group" aria-label="Chosen photos">
          <b>{n(sel.length)} of {n(Math.max(here, sel.length))} chosen</b>
          {sel.length < here ? <Btn disabled={busy !== null} onClick={() => void chooseAll()}>Choose all {n(here)}</Btn> : <Btn disabled={busy !== null} onClick={() => setSel([])}>Choose none</Btn>}
          {state === "review" && <Btn disabled={busy !== null} onClick={() => void many({ approve: true }, (k) => `${photos(k)} put on sale.`, null)}>Put on sale</Btn>}
          {state === "hidden" && <Btn disabled={busy !== null} onClick={() => void many({ hidden: false }, (k) => `${photos(k)} on sale again.`, "hidden")}>Put on sale</Btn>}
          <Btn disabled={busy !== null} onClick={() => void many({ pin: true }, (k) => `${photos(k)} in first place.`, "pin")}>First place</Btn>
          <Btn disabled={busy !== null} onClick={() => void many({ choice: true }, (k) => `Editor's choice on for ${photos(k)}.`, "choice")}>Editor's choice on</Btn>
          <Btn disabled={busy !== null} onClick={() => void many({ choice: false }, (k) => `Editor's choice off for ${photos(k)}.`, "choice")}>Editor's choice off</Btn>
          <select aria-label="Change category" className="mpi-sel" value="*" disabled={busy !== null}
            onChange={(e) => { const c = e.target.value; void many({ category: c || null }, (k) => `Category of ${photos(k)} ${catWords(c)}.`, "category"); }}>
            <option value="*" disabled hidden>Change category</option>
            <option value="">No category</option>{live.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {state === "live" && <Btn disabled={busy !== null} onClick={() => void many({ hidden: true }, (k) => `${photos(k)} hidden.`, "hidden")}>Hide</Btn>}
          {CAN_TURN_DOWN.includes(state) && <Btn tone="bad" disabled={busy !== null} onClick={() => setTurning(true)}>Turn down</Btn>}
          {busy && <span className="mpi-busy" role="status"><Loader2 size={18} className="animate-spin" aria-hidden />{busy}</span>}
        </div>
      )}
      {done && (
        <div className="mpi-toast" role="status">
          <span>{done.text}{!done.undo && !done.text.startsWith("Undone") ? " This cannot be undone here." : ""}</span>
          {done.undo && <Btn disabled={busy !== null} onClick={() => void takeBack(done)}>Undo</Btn>}
        </div>
      )}
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {!list.length && !stale && (
        <div className="grid gap-3">
          <Hint>{filtered ? "No photo in this tab fits." : "No photos here."}</Hint>
          {filtered && elsewhere.length > 0 && <div className="flex flex-wrap gap-2">{elsewhere.map(([k, t]) => <Btn key={k} onClick={() => setState(k)}>{t}: {counts[k]}</Btn>)}</div>}
        </div>
      )}
      <div className={stale ? "shots opacity-50" : "shots"} inert={stale} aria-busy={stale}>
        {list.map((r) => {
          const src = previewUrl(r.preview_key), on = chosen.has(r.id), canEdit = ["review", "live", "hidden", "rejected"].includes(r.status);
          const size = photoSize(r);
          return (
            <article key={r.id} className={on ? "on" : undefined}>
              <button type="button" className="im" disabled={!canEdit} aria-label={`Edit ${r.title}`} onClick={() => setEditing(r)}>
                {src ? <OptimizedImage src={src} alt="" /> : <span className="flex h-full items-center justify-center"><ImageOff aria-hidden /></span>}
              </button>
              {state !== "other" && <input type="checkbox" aria-label={`Choose ${r.title}`} checked={on} onChange={() => setSel((s) => (on ? s.filter((x) => x !== r.id) : [...s, r.id]))} />}
              <div>
                <b>{r.title}</b>
                <small>{r.seller_id ? <MemberName userId={r.seller_id} name={r.seller_name ?? "—"} /> : "The photographer left"}, {addedOn(r.created_at)}</small>
                <small>{r.category ? catName.get(r.category) ?? r.category : "No category"}</small>
                <small>{fromPrices(r)} · <span className="no">{photoNo(r.id)}</span></small>
                {size && <small>{size}</small>}
                {r.dup_of && <small className="!text-destructive">The same file is listed as another photo. Check who took it.</small>}
                {r.status === "failed" && <small>{FAIL_WORDS[r.fail_code ?? ""] ?? r.fail_code}</small>}
                {r.review_note && <small>Note: {r.review_note}</small>}
                {r.status === "hidden" && r.sale && r.sale.by !== "left" && <small>Hidden by {r.sale.by === "seller" ? "the photographer" : "our team"}{r.sale.note ? `: ${r.sale.note}` : ""}</small>}
              </div>
              <footer>
                {r.status === "review" ? (
                  <>
                    <Btn tone="go" onClick={() => setActing({ row: r, decision: "approve" })}>Approve</Btn>
                    <Btn onClick={() => setActing({ row: r, decision: "reject" })}>Turn down</Btn>
                  </>
                ) : canEdit ? <Btn onClick={() => setEditing(r)}><Pencil size={18} aria-hidden />Edit</Btn> : <Tag tone={r.status === "failed" ? "bad" : undefined}>{STATUS_WORDS[r.status]}</Tag>}
                {saleOf(r) === "sold_out" && <Tag>Sold out</Tag>}
                {r.choice && <Tag>Editor's choice</Tag>}
              </footer>
            </article>
          );
        })}
      </div>
      <div ref={end} aria-hidden />
      {!stale && list.length < here && <Btn className="justify-self-center" disabled={more} onClick={() => void load(true)}>{more && <Loader2 size={18} className="animate-spin" aria-hidden />}Show more ({n(here - list.length)} left)</Btn>}
      {editing && <PhotoDrawer key={editing.id} row={editing} cats={live.cats} onClose={() => setEditing(null)} onChanged={changed} onDecide={(decision) => { setEditing(null); setActing({ row: editing, decision }); }} />}
      {acting && <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />}
      {turning && <BulkTurnDown count={sel.length} onClose={() => setTurning(false)}
        onGo={(reason) => { setTurning(false); void many({ reject: reason }, (k) => `${photos(k)} turned down.`, null); }} />}
    </>
  );
}
