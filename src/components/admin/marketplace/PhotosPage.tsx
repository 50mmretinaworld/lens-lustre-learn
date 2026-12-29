/**
 * Admin → Marketplace → Photos: check new photos, correct words, category and topics, Editor's choice, first place, hide,
 * many at once, our figures (Love score, reported sales), past sales and "ask for another price". The database searches,
 * orders and counts (SQL 20261229_8220), so nothing is lost behind the newest 500; the box finds a photo by its number too.
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ImageOff, Loader2, Pencil, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { editPhotos } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { fromPrices } from "@/lib/marketplace/money";
import { adminPhotoCounts, adminPhotos, FAIL_WORDS, photoNo, previewUrl, STATUS_WORDS, type AdminPhotoRow, type AdminSort, type PhotoDecision } from "@/lib/marketplace/photos";
import { useDraft } from "./draft";
import { Btn, Hint, Tabs, Tag } from "./fields";
import { FindBox } from "./FindBox";
import { PhotoDrawer } from "./PhotoDrawer";
import { DecideDialog } from "./PhotoDecide";

const STATES = [["review", "Waiting"], ["live", "On sale"], ["hidden", "Hidden"], ["rejected", "Turned down"], ["other", "Others"]] as const;
type StateKey = (typeof STATES)[number][0];
const tabOf = (r: AdminPhotoRow): StateKey => STATES.find(([k]) => k === r.status)?.[0] ?? "other";
const SORTS: [AdminSort, string][] = [["new", "Newest first"], ["old", "Oldest first"], ["sold", "Best selling"], ["price_low", "Price: low to high"], ["price_high", "Price: high to low"]];
const PAGE = 60;

export function PhotosPage() {
  const { live } = useDraft(); // a photo can only be in a category that is published
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState<StateKey>("review");
  const [rows, setRows] = useState<AdminPhotoRow[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(""), [word, setWord] = useState("");
  const [sort, setSort] = useState<AdminSort>("new"), [category, setCategory] = useState(""), [choice, setChoice] = useState(false);
  const [person, setPerson] = useState<{ id: string; name: string | null } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<AdminPhotoRow | null>(null);
  const [acting, setActing] = useState<{ row: AdminPhotoRow; decision: PhotoDecision } | null>(null);

  useEffect(() => { const t = setTimeout(() => setWord(q.trim()), q ? 300 : 0); return () => clearTimeout(t); }, [q]);
  const ask = useMemo(() => ({ q: word, category, choice, seller: person?.id }), [word, category, choice, person]);
  const turn = useRef(0), held = useRef(0);
  const load = useCallback(async (next = false) => {
    const mine = ++turn.current;
    setMore(next);
    try {
      // after a change the list keeps its length: as many photos as were open before
      const page = { status: state, sort, ...ask, ...(next ? { offset: held.current, limit: PAGE } : { limit: Math.min(500, Math.max(PAGE, held.current)) }) };
      const [list, n] = await Promise.all([adminPhotos(page), adminPhotoCounts(ask)]);
      if (mine !== turn.current) return;
      setRows((old) => { const all = next ? [...new Map([...(old ?? []), ...list].map((r) => [r.id, r])).values()] : list; held.current = all.length; return all; });
      setCounts(n); setErr(null);
    } catch (e) { if (mine === turn.current) { setErr(marketErrorText(e)); setRows((r) => r ?? []); } } finally { if (mine === turn.current) setMore(false); }
  }, [ask, sort, state]);
  useEffect(() => { held.current = 0; setSel([]); void load(); }, [load]);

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
  const changed = () => { void load(); if (editing) void adminPhotos({ ids: [editing.id] }).then(([r]) => setEditing((e) => (e && r ? r : e)), () => undefined); };
  const catName = useMemo(() => new Map(live.cats.map((c) => [c.id, c.name])), [live.cats]);
  if (!rows) return <Loader2 className="animate-spin" aria-label="Loading photos" />;

  const list = rows, here = counts[state] ?? 0;
  const elsewhere = STATES.filter(([k]) => k !== state && (counts[k] ?? 0) > 0);
  const filtered = word !== "" || category !== "" || choice || person !== null;
  const many = async (patch: Parameters<typeof editPhotos>[1], done: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await editPhotos(sel, patch);
      toast({ title: `${r.done} ${r.done === 1 ? "photo" : "photos"}: ${done}` });
      if (r.failed.length) setErr(`${r.failed.length} could not be changed: ${marketErrorText(r.failed[0].why)}`);
      setSel(r.failed.map((f) => f.id));
      await load();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <Tabs label="Photo status" value={state} onPick={(s) => setState(s)}
        options={STATES.map(([k, n]) => [k, `${n} ${(counts[k] ?? 0).toLocaleString("en-IN")}`] as const)} />
      <div className="tools">
        <FindBox value={q} onType={setQ} label="Find a photo" placeholder="#number, title, topic or photographer" onPhoto={(p) => { setQ(""); void openPhoto(p.id); }} onPerson={(p) => { setQ(""); setPerson(p); }} onEnter={() => setWord(q.trim())} />
        <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as AdminSort)}>{SORTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option><option value="-">No category</option>{live.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label className="tick"><input type="checkbox" checked={choice} onChange={(e) => setChoice(e.target.checked)} />Editor's choice</label>
        {state !== "other" && list.length > 0 && <Btn onClick={() => setSel(sel.length ? [] : list.slice(0, 200).map((r) => r.id))}>{sel.length ? "Choose none" : `Choose all ${Math.min(200, list.length)}`}</Btn>}
      </div>
      {person && <div className="chips"><span>By <MemberName userId={person.id} name={person.name ?? "—"} /><button type="button" aria-label="Show every photographer" onClick={() => setPerson(null)}><X size={15} aria-hidden /></button></span></div>}
      {sel.length > 0 && (
        <div className="bulk" role="group" aria-label="Chosen photos">
          <b>{sel.length} chosen</b>
          {state === "review" && <Btn tone="go" disabled={busy} onClick={() => void many({ approve: true }, "on sale")}>Put on sale</Btn>}
          {state === "hidden" && <Btn tone="go" disabled={busy} onClick={() => void many({ hidden: false }, "on sale")}>Put on sale</Btn>}
          {state === "live" && <Btn disabled={busy} onClick={() => void many({ hidden: true }, "hidden")}>Hide</Btn>}
          <Btn disabled={busy} onClick={() => void many({ choice: true }, "Editor's choice")}>Editor's choice</Btn>
          <select aria-label="Change category" value="" disabled={busy} onChange={(e) => void many({ category: e.target.value }, "category changed")}>
            <option value="">Change category</option>{live.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      )}
      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      {!list.length && (
        <div className="grid gap-3">
          <Hint>{filtered ? "No photo in this tab fits." : "No photos here."}</Hint>
          {filtered && elsewhere.length > 0 && <div className="flex flex-wrap gap-2">{elsewhere.map(([k, n]) => <Btn key={k} onClick={() => setState(k)}>{n}: {counts[k]}</Btn>)}</div>}
        </div>
      )}
      <div className="shots">
        {list.map((r) => {
          const src = previewUrl(r.preview_key), on = sel.includes(r.id), canEdit = ["review", "live", "hidden", "rejected"].includes(r.status);
          return (
            <article key={r.id} className={on ? "on" : undefined}>
              <button type="button" className="im" disabled={!canEdit} aria-label={`Edit ${r.title}`} onClick={() => setEditing(r)}>
                {src ? <OptimizedImage src={src} alt="" /> : <span className="flex h-full items-center justify-center"><ImageOff aria-hidden /></span>}
              </button>
              {state !== "other" && <input type="checkbox" aria-label={`Choose ${r.title}`} checked={on} onChange={() => setSel((s) => (on ? s.filter((x) => x !== r.id) : [...s, r.id]))} />}
              <div>
                <b>{r.title}</b>
                <small><MemberName userId={r.seller_id} name={r.seller_name ?? "—"} />{r.category && ` · ${catName.get(r.category) ?? r.category}`}</small>
                <small>{fromPrices(r)} · <span className="no">{photoNo(r.id)}</span></small>
                {r.dup_of && <small className="!text-destructive">The same file is listed as another photo. Check who took it.</small>}
                {r.status === "failed" && <small>{FAIL_WORDS[r.fail_code ?? ""] ?? r.fail_code}</small>}
                {r.review_note && <small>Note: {r.review_note}</small>}
              </div>
              <footer>
                {r.status === "review" ? (
                  <>
                    <Btn tone="go" onClick={() => setActing({ row: r, decision: "approve" })}>Approve</Btn>
                    <Btn onClick={() => setActing({ row: r, decision: "reject" })}>Turn down</Btn>
                  </>
                ) : canEdit ? <Btn onClick={() => setEditing(r)}><Pencil size={18} aria-hidden />Edit</Btn> : <Tag tone={r.status === "failed" ? "bad" : undefined}>{STATUS_WORDS[r.status]}</Tag>}
                {r.choice && <Tag>Editor's choice</Tag>}
              </footer>
            </article>
          );
        })}
      </div>
      {list.length < here && <Btn className="justify-self-center" disabled={more} onClick={() => void load(true)}>{more && <Loader2 size={18} className="animate-spin" aria-hidden />}Show more ({(here - list.length).toLocaleString("en-IN")} left)</Btn>}
      {editing && <PhotoDrawer key={editing.id} row={editing} cats={live.cats} onClose={() => setEditing(null)} onChanged={changed} onDecide={(decision) => { setEditing(null); setActing({ row: editing, decision }); }} />}
      {acting && <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />}
    </>
  );
}
