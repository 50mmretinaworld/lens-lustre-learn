/**
 * Admin → Marketplace → Photos: check new photos, correct words, category and topics, Editor's choice, first place, hide,
 * many at once, our figures (Love score, reported sales), past sales and "ask for another price".
 */
import OptimizedImage from "@/components/OptimizedImage";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ImageOff, Loader2, Pencil } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import MemberName from "@/components/MemberName";
import { toast } from "@/hooks/core/use-toast";
import { editPhotos } from "@/lib/marketplace/adminPage";
import { marketErrorText } from "@/lib/marketplace/api";
import { fromPrices } from "@/lib/marketplace/money";
import { adminPhotos, FAIL_WORDS, previewUrl, STATUS_WORDS, type AdminPhotoRow, type PhotoDecision, type PhotoStatus } from "@/lib/marketplace/photos";
import { useDraft } from "./draft";
import { Btn, Hint, Tabs, Tag } from "./fields";
import { PhotoDrawer } from "./PhotoDrawer";
import { DecideDialog } from "./PhotoDecide";

const STATES = [["review", "Waiting"], ["live", "On sale"], ["hidden", "Hidden"], ["rejected", "Turned down"], ["other", "Others"]] as const;
type StateKey = (typeof STATES)[number][0];
const many500 = (n: number) => (n >= 500 ? "500+" : String(n));
const OTHER: PhotoStatus[] = ["uploading", "queued", "processing", "failed", "removed"];

export function PhotosPage() {
  const { live } = useDraft(); // a photo can only be in a category that is published
  const [state, setState] = useState<StateKey>("review");
  const [rows, setRows] = useState<AdminPhotoRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // /admin/mp_photos?edit=<id> (a best seller on the Dashboard) opens that photo
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<string | null>(params.get("edit"));
  const [acting, setActing] = useState<{ row: AdminPhotoRow; decision: PhotoDecision } | null>(null);

  const load = useCallback(async () => {
    try {
      // each state by itself: one answer holds 500 photos at most
      const lists = await Promise.all([...STATES.map(([k]) => k).filter((k) => k !== "other"), null].map((k) => adminPhotos(k as PhotoStatus | null)));
      setRows([...new Map(lists.flat().map((r) => [r.id, r])).values()]);
      setErr(null);
    } catch (e) { setErr(marketErrorText(e)); setRows((r) => r ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const inState = useCallback((r: AdminPhotoRow, s: StateKey) => (s === "other" ? OTHER.includes(r.status) : r.status === s), []);
  const asked = params.get("edit");
  useEffect(() => {
    if (!asked || !rows) return;
    const r = rows.find((x) => x.id === asked);
    if (r) setState(STATES.find(([k]) => inState(r, k))?.[0] ?? "review");
    setParams((p) => { p.delete("edit"); return p; }, { replace: true });
  }, [asked, rows, inState, setParams]);
  const catName = useMemo(() => new Map(live.cats.map((c) => [c.id, c.name])), [live.cats]);
  if (!rows) return <Loader2 className="animate-spin" aria-label="Loading photos" />;

  const w = q.trim().toLowerCase();
  const list = rows.filter((r) => inState(r, state) && (!w || [r.title, r.seller_name, ...r.tags].join(" ").toLowerCase().includes(w)));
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
  const editing = rows.find((r) => r.id === edit);

  return (
    <>
      <Tabs label="Photo status" value={state} onPick={(s) => { setState(s); setSel([]); }}
        options={STATES.map(([k, n]) => [k, `${n} ${many500(rows.filter((r) => inState(r, k)).length)}`] as const)} />
      <div className="tools">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title, topic or photographer" aria-label="Find a photo" />
        {state !== "other" && <Btn onClick={() => setSel(sel.length ? [] : list.slice(0, 200).map((r) => r.id))}>{sel.length ? "Choose none" : "Choose all"}</Btn>}
      </div>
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
      {!list.length && <Hint>No photos here.</Hint>}
      <div className="shots">
        {list.map((r) => {
          const src = previewUrl(r.preview_key), on = sel.includes(r.id), canEdit = ["review", "live", "hidden", "rejected"].includes(r.status);
          return (
            <article key={r.id} className={on ? "on" : undefined}>
              <button type="button" className="im" disabled={!canEdit} aria-label={`Edit ${r.title}`} onClick={() => setEdit(r.id)}>
                {src ? <OptimizedImage src={src} alt="" /> : <span className="flex h-full items-center justify-center"><ImageOff aria-hidden /></span>}
              </button>
              {state !== "other" && <input type="checkbox" aria-label={`Choose ${r.title}`} checked={on} onChange={() => setSel((s) => (on ? s.filter((x) => x !== r.id) : [...s, r.id]))} />}
              <div>
                <b>{r.title}</b>
                <small><MemberName userId={r.seller_id} name={r.seller_name ?? "—"} />{r.category && ` · ${catName.get(r.category) ?? r.category}`}</small>
                <small>{fromPrices(r)}</small>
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
                ) : canEdit ? <Btn onClick={() => setEdit(r.id)}><Pencil size={18} aria-hidden />Edit</Btn> : <Tag tone={r.status === "failed" ? "bad" : undefined}>{STATUS_WORDS[r.status]}</Tag>}
                {r.choice && <Tag>Editor's choice</Tag>}
              </footer>
            </article>
          );
        })}
      </div>
      {editing && <PhotoDrawer key={editing.id} row={editing} cats={live.cats} onClose={() => setEdit(null)} onChanged={() => void load()} onDecide={(decision) => { setEdit(null); setActing({ row: editing, decision }); }} />}
      {acting && <DecideDialog row={acting.row} decision={acting.decision} onClose={() => setActing(null)} onDone={() => { setActing(null); void load(); }} />}
    </>
  );
}
