/**
 * Admin → Marketplace → Collections (SQL 20261226_8120, order 20261228_8170; design approved by the Owner, 28 Dec 2026).
 * ONE list: order arrows, cover, name, photo count, Edit and an on/off switch in the row. "Edit" or "New collection" opens
 * the box below it: name, short text and photos on sale (tick them, the first one ticked is the cover), Save and Delete.
 * The order and the switch work at once. A photo taken off sale leaves by itself.
 * Unit I (drawing "Admin: Collections", items 47 and 48): each row says photos, views and sold, with "Open in the shop";
 * one row = one line at every width, so Open and Edit are icons (Owner, 30 Dec 2026, "all will be in one line");
 * in the box the chosen photos stand in their order: drag one to its new place (arrows on a phone), "Make cover".
 * Views = the page views of the collection's photos (SQL 8340 counts them per photo and day); sold = their licences.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, ExternalLink, ImageOff, Image as ImageIcon, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/core/use-toast";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { collectionStats, orderCollections } from "@/lib/marketplace/adminPage";
import "@/styles/mp-I.css";
import { marketErrorText } from "@/lib/marketplace/api";
import {
  adminCollections, deleteCollection, MAX_COLLECTION_PHOTOS, pickPhotos, saveCollection, type AdminCollection, type CollectionPhoto,
} from "@/lib/marketplace/collections";
import { Box, Btn, Hint, IconBtn, Labeled, moved, Picture, SwitchInput, Tag, UpDown } from "./fields";

const count = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);
const views = (n: number) => (n === 1 ? "1 view" : `${n.toLocaleString("en-IN")} views`);

/** The chosen photos in their order: the first is the cover. Drag on a computer, arrows on a phone, "Make cover". */
function PhotoOrder({ chosen, onOrder }: { chosen: CollectionPhoto[]; onOrder: (next: CollectionPhoto[]) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  if (!chosen.length) return null;
  const move = (from: number, to: number) => { if (to >= 0 && to < chosen.length && from !== to) onOrder(moved(chosen, from, to)); };
  return (
    <div className="f">
      <ol className="mpi-order" aria-label="Order of the photos">
        {chosen.map((p, i) => (
          <li key={p.id} draggable className={[drag === i ? "drag" : "", over === i && drag !== i ? "over" : ""].join(" ").trim() || undefined}
            onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== i) setOver(i); }}
            onDragLeave={() => setOver((o) => (o === i ? null : o))}
            onDrop={(e) => { e.preventDefault(); const from = drag ?? Number(e.dataTransfer.getData("text/plain")); setDrag(null); setOver(null); if (Number.isInteger(from)) move(from, i); }}
            onDragEnd={() => { setDrag(null); setOver(null); }}>
            {p.preview_key ? <Picture value={p.preview_key} /> : <span className="grid aspect-[4/3] place-items-center rounded-lg bg-muted"><ImageOff size={20} aria-hidden /></span>}
            <div className="row">
              {i === 0 ? <Tag tone="ok">Cover</Tag> : <Btn onClick={() => move(i, 0)} aria-label={`Make ${p.title} the cover`}>Make cover</Btn>}
              <span className="arrows">
                <IconBtn label={`Move ${p.title} back`} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowLeft size={18} aria-hidden /></IconBtn>
                <IconBtn label={`Move ${p.title} on`} disabled={i === chosen.length - 1} onClick={() => move(i, i + 1)}><ArrowRight size={18} aria-hidden /></IconBtn>
              </span>
            </div>
          </li>
        ))}
      </ol>
      <small>Drag a photo to its new place, or use the arrows on a phone.</small>
    </div>
  );
}
const Bad = ({ children }: { children: React.ReactNode }) => <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;

/** "new" = the box for a new collection; an id = that collection; null = closed. */
type Open = "new" | string | null;

export default function CollectionsTab() {
  const [rows, setRows] = useState<AdminCollection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [name, setName] = useState("");
  const [blurb, setBlurb] = useState("");
  const [chosen, setChosen] = useState<CollectionPhoto[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: CollectionPhoto[]; total: number } | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const { confirm, dialogProps } = useConfirmAction();
  const editor = useRef<HTMLDivElement>(null);

  const [stats, setStats] = useState<Awaited<ReturnType<typeof collectionStats>>>({});
  const load = useCallback(async () => {
    void collectionStats().then(setStats);
    try { setRows(await adminCollections()); setError(null); } catch (e) { setError(marketErrorText(e)); setRows((r) => r ?? []); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const editing = open && open !== "new" ? rows?.find((c) => c.id === open) ?? null : null;
  const boxOpen = open === "new" || editing !== null;

  useEffect(() => {
    if (!boxOpen) return;
    let live = true;
    const t = setTimeout(() => {
      pickPhotos(q).then((r) => { if (live) setFound({ q, ...r }); }, (e) => { if (live) setFormErr(marketErrorText(e)); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, boxOpen]);

  const showMore = async () => {
    if (!found) return;
    setMore(true);
    try {
      const r = await pickPhotos(found.q, found.rows.length);
      setFound((f) => (f && f.q === found.q ? { ...f, rows: [...f.rows, ...r.rows.filter((x) => !f.rows.some((y) => y.id === x.id))] } : f));
    } catch (e) { setFormErr(marketErrorText(e)); } finally { setMore(false); }
  };

  const openBox = (to: Open) => {
    const c = to && to !== "new" ? rows?.find((x) => x.id === to) ?? null : null;
    setOpen(to); setName(c?.name ?? ""); setBlurb(c?.blurb ?? ""); setChosen(c?.photos ?? []); setQ(""); setFormErr(null);
    if (to) requestAnimationFrame(() => editor.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const toggle = (p: CollectionPhoto) => setChosen((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l, p]));

  const move = async (from: number, to: number) => {
    const before = rows!, next = moved(before, from, to);
    setRows(next); setError(null);
    try { await orderCollections(next.map((c) => c.id)); } catch (e) { setRows(before); setError(marketErrorText(e)); }
  };

  /** The switch in the row: saves the collection as it is stored, shown or not. */
  const flip = async (c: AdminCollection, shown: boolean) => {
    setRows((l) => l?.map((x) => (x.id === c.id ? { ...x, shown } : x)) ?? l); setError(null);
    try {
      await saveCollection({ id: c.id, name: c.name, blurb: c.blurb ?? "", photos: c.photos.map((p) => p.id), shown });
      toast({ title: shown ? `${c.name} is shown` : `${c.name} is hidden`, description: shown ? "Buyers see it in the marketplace." : "Buyers do not see it now." });
    } catch (e) {
      setRows((l) => l?.map((x) => (x.id === c.id ? { ...x, shown: !shown } : x)) ?? l);
      setError(marketErrorText(e));
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const n = name.trim();
    if (n.length < 2) { setFormErr("Give it a name of at least 2 letters."); return; }
    if (chosen.length === 0) { setFormErr("Choose at least one photo."); return; }
    if (chosen.length > MAX_COLLECTION_PHOTOS) { setFormErr(`A collection holds at most ${MAX_COLLECTION_PHOTOS} photos.`); return; }
    // a new collection starts hidden, as drawn: switch it on in the list when it is ready
    const shown = editing ? rows?.find((c) => c.id === editing.id)?.shown ?? editing.shown : false;
    setBusy(true);
    try {
      await saveCollection({ id: editing?.id ?? null, name: n, blurb, photos: chosen.map((p) => p.id), shown });
      toast({ title: `${n} saved`, description: shown ? "Buyers see it in the marketplace." : "It is hidden from buyers. Switch it on in the list to show it." });
      openBox(null);
      await load();
    } catch (err) {
      setFormErr(marketErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: AdminCollection) => {
    try {
      await deleteCollection(c.id);
      toast({ title: `${c.name} deleted` });
      if (open === c.id) openBox(null);
      await load();
    } catch (e) { setError(marketErrorText(e)); }
  };

  // the chosen photos first (in their order), then the rest of the search
  const grid = [...chosen, ...(found?.rows ?? []).filter((p) => !chosen.some((c) => c.id === p.id))];
  const offSale = chosen.filter((p) => !p.on_sale).length;

  return (
    <>
      <Box title="Collections" action={<Btn tone="go" onClick={() => openBox(open === "new" ? null : "new")}><Plus size={18} aria-hidden />New collection</Btn>}>
        {error && <Bad>{error}</Bad>}
        {!rows && <Loader2 className="animate-spin" aria-label="Loading collections" />}
        {rows?.length === 0 && <Hint>No collections yet.</Hint>}
        {rows && rows.length > 0 && (
          <ul className="rows mpi-colls">{rows.map((c, i) => {
            const on = c.photos.filter((p) => p.on_sale).length;
            const cover = c.photos.find((p) => p.on_sale) ?? c.photos[0];
            return (
              <li key={c.id} className={c.shown ? undefined : "off"}>
                <UpDown i={i} n={rows.length} name={c.name} onMove={(to) => void move(i, to)} />
                <button type="button" className="cov" aria-label={`Open ${c.name}`} onClick={() => openBox(open === c.id ? null : c.id)}>
                  {cover?.preview_key ? <Picture value={cover.preview_key} /> : <ImageIcon size={20} aria-hidden />}
                </button>
                <div className="gr">
                  <b>{c.name}</b>
                  <small>{[count(on), stats[c.id]?.views != null ? views(stats[c.id].views!) : null, stats[c.id] ? `${stats[c.id].sold.toLocaleString("en-IN")} sold` : null].filter(Boolean).join(", ")}
                    {on < c.photos.length ? `, ${c.photos.length - on} not on sale now` : ""}</small>
                </div>
                {c.shown && <Link to={`/marketplace/collections/${encodeURIComponent(c.slug)}`} target="_blank" className="ib" aria-label={`Open ${c.name} in the shop`} title="Open in the shop"><ExternalLink size={18} aria-hidden /></Link>}
                {!c.shown && <span className="mpi-nobin" aria-hidden />}
                <IconBtn label={`${open === c.id ? "Close" : "Edit"} ${c.name}`} onClick={() => openBox(open === c.id ? null : c.id)}>{open === c.id ? <X size={18} aria-hidden /> : <Pencil size={18} aria-hidden />}</IconBtn>
                <SwitchInput aria-label={`Show ${c.name}`} checked={c.shown} onChange={(e) => void flip(c, e.target.checked)} />
              </li>
            );
          })}</ul>
        )}
        <Hint>The order and the switch work at once. Buyers see the shown collections in this order.</Hint>
      </Box>

      {boxOpen && (
        <div ref={editor} className="scroll-mt-24">
          <Box title={editing ? `Edit: ${editing.name}` : "New collection"}>
            <form onSubmit={(e) => void save(e)} className="stackf" noValidate>
              <Labeled label="Name">{(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Blue Hours" autoComplete="off" />}</Labeled>
              <Labeled label="Short text">{(id) => <input id={id} value={blurb} onChange={(e) => setBlurb(e.target.value)} maxLength={200} placeholder="Sea, sky and city in calm light" autoComplete="off" />}</Labeled>
              <PhotoOrder chosen={chosen} onOrder={setChosen} />
              <div className="f">
                <span className="lb">Photos. The first one is the cover</span>
                <small>{chosen.length} chosen{offSale ? `, ${offSale} not on sale now` : ""}</small>
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search photos on sale" aria-label="Search photos on sale" autoComplete="off"
                  onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
                {!found && !formErr && <Loader2 className="animate-spin" aria-label="Loading photos" />}
                {found && grid.length === 0 && <Hint>{found.q ? "No photo on sale matches this search." : "No photos on sale yet."}</Hint>}
                <div className="picks" role="group" aria-label="Photos to choose">
                  {grid.map((p) => {
                    const at = chosen.findIndex((c) => c.id === p.id);
                    return (
                      <button key={p.id} type="button" aria-pressed={at >= 0} onClick={() => toggle(p)}
                        aria-label={`${p.title}${at === 0 ? ", cover" : ""}${p.on_sale ? "" : ", not on sale now"}`} title={p.title}>
                        {p.preview_key ? <Picture value={p.preview_key} />
                          : <span className="grid aspect-square place-items-center rounded-lg bg-muted"><ImageOff size={20} aria-hidden /></span>}
                        {at >= 0 && <i aria-hidden>{at + 1}</i>}
                      </button>
                    );
                  })}
                </div>
                {found && found.rows.length < found.total && (
                  <Btn onClick={() => void showMore()} disabled={more} className="justify-self-start">{more && <Loader2 className="animate-spin" aria-hidden />}Show more photos</Btn>
                )}
              </div>
              {formErr && <Bad>{formErr}</Bad>}
              <div className="flex flex-wrap gap-2 mpi-acts">
                <button type="submit" className="b go" disabled={busy}>{busy && <Loader2 className="animate-spin" aria-hidden />}Save collection</button>
                <Btn onClick={() => openBox(null)} disabled={busy}>Cancel</Btn>
                {editing && (
                  <Btn tone="bad" disabled={busy} onClick={() => confirm({ title: `Delete ${editing.name}?`, description: "The collection goes; its photos stay on sale.", confirmLabel: "Delete", onConfirm: () => remove(editing) })}>
                    <Trash2 size={18} aria-hidden />Delete this collection
                  </Btn>
                )}
              </div>
            </form>
          </Box>
        </div>
      )}
      <ConfirmDialog {...dialogProps} />
    </>
  );
}
