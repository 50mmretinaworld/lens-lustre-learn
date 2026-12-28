/**
 * Admin → Marketplace → Collections (SQL 20261226_8120; design approved by the Owner, 26 Dec 2026).
 * A name, a short text and photos on sale: tick them, the first one ticked is the cover. Buyers see the newest four at
 * the top of the shop and all of them under "See all". A photo taken off sale leaves by itself.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ImageOff, Loader2, RefreshCw } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import ConfirmDialog from "@/components/admin/ConfirmDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/core/use-toast";
import { useConfirmAction } from "@/hooks/admin/useConfirmAction";
import { marketErrorText } from "@/lib/marketplace/api";
import {
  adminCollections, deleteCollection, MAX_COLLECTION_PHOTOS, pickPhotos, saveCollection, type AdminCollection, type CollectionPhoto,
} from "@/lib/marketplace/collections";
import { previewUrl } from "@/lib/marketplace/photos";
import { cn } from "@/lib/utils";

const count = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString("en-IN")} photos`);

function Thumb({ p, className }: { p?: CollectionPhoto; className?: string }) {
  const src = p ? previewUrl(p.preview_key) : null;
  return src ? <OptimizedImage src={src} alt="" className={cn("object-cover", className)} />
    : <span className={cn("flex items-center justify-center bg-muted", className)}><ImageOff className="h-5 w-5 text-muted-foreground" aria-hidden /></span>;
}

export default function CollectionsTab({ onChanged }: { onChanged?: () => void } = {}) {
  const [rows, setRows] = useState<AdminCollection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<AdminCollection | null>(null);
  const [name, setName] = useState("");
  const [blurb, setBlurb] = useState("");
  const [shown, setShown] = useState(true);
  const [chosen, setChosen] = useState<CollectionPhoto[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: CollectionPhoto[]; total: number } | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const { confirm, dialogProps } = useConfirmAction();
  const form = useRef<HTMLFormElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setRows(await adminCollections()); } catch (e) { setError(marketErrorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      pickPhotos(q).then((r) => { if (live) setFound({ q, ...r }); }, (e) => { if (live) setFormErr(marketErrorText(e)); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const showMore = async () => {
    if (!found) return;
    setMore(true);
    try {
      const r = await pickPhotos(found.q, found.rows.length);
      setFound((f) => (f && f.q === found.q ? { ...f, rows: [...f.rows, ...r.rows.filter((x) => !f.rows.some((y) => y.id === x.id))] } : f));
    } catch (e) { setFormErr(marketErrorText(e)); } finally { setMore(false); }
  };

  const fill = (c: AdminCollection | null) => {
    setEdit(c); setName(c?.name ?? ""); setBlurb(c?.blurb ?? ""); setShown(c?.shown ?? true); setChosen(c?.photos ?? []); setQ(""); setFormErr(null);
    if (c) form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const toggle = (p: CollectionPhoto) => setChosen((l) => (l.some((x) => x.id === p.id) ? l.filter((x) => x.id !== p.id) : [...l, p]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const n = name.trim();
    if (n.length < 2) { setFormErr("Give it a name of at least 2 letters."); return; }
    if (chosen.length === 0) { setFormErr("Choose at least one photo."); return; }
    if (chosen.length > MAX_COLLECTION_PHOTOS) { setFormErr(`A collection holds at most ${MAX_COLLECTION_PHOTOS} photos.`); return; }
    setBusy(true);
    try {
      await saveCollection({ id: edit?.id ?? null, name: n, blurb, photos: chosen.map((p) => p.id), shown });
      toast({ title: `${n} saved`, description: shown ? "Buyers see it in the marketplace." : "It is hidden from buyers." });
      fill(null);
      await load();
      onChanged?.();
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
      if (edit?.id === c.id) fill(null);
      await load();
      onChanged?.();
    } catch (e) { setError(marketErrorText(e)); }
  };

  // the chosen photos first (in their order), then the rest of the search
  const grid = [...chosen, ...(found?.rows ?? []).filter((p) => !chosen.some((c) => c.id === p.id))];

  return (
    <div className="space-y-4">
      <Panel className="p-4" as="section">
        <form ref={form} onSubmit={(e) => void save(e)} className="scroll-mt-24 space-y-3" noValidate>
          <div>
            <h2 className="font-semibold">{edit ? `Edit ${edit.name}` : "Make a collection"}</h2>
            <p className="text-sm text-muted-foreground">A named group of photos on sale. Buyers see it at the top of the marketplace.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mp-co-name">Name</Label>
              <Input id="mp-co-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Blue Hours" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mp-co-text">Short text</Label>
              <Input id="mp-co-text" value={blurb} onChange={(e) => setBlurb(e.target.value)} maxLength={200} placeholder="Sea, sky and city in calm light" autoComplete="off" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mp-co-q">Photos ({chosen.length} chosen; the first one is the cover)</Label>
            <Input id="mp-co-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search photos on sale" autoComplete="off"
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
          </div>
          {!found && !formErr && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading photos" />}
          {found && grid.length === 0 && <p className="text-sm text-muted-foreground">{found.q ? "No photo on sale matches this search." : "No photos on sale yet."}</p>}
          <div className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Photos to choose">
            {grid.map((p) => {
              const at = chosen.findIndex((c) => c.id === p.id);
              const on = at >= 0;
              return (
                <button key={p.id} type="button" aria-pressed={on} onClick={() => toggle(p)}
                  className="min-w-0 self-start rounded-lg text-left outline-none ring-offset-2 ring-offset-card focus-visible:ring-2 focus-visible:ring-ring">
                  <span className={cn("relative block aspect-[3/2] overflow-hidden rounded-lg", on && "outline outline-2 outline-offset-2 outline-primary")}>
                    <Thumb p={p} className="h-full w-full" />
                    {on && <span aria-hidden className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="h-4 w-4" /></span>}
                  </span>
                  <span className="mt-1.5 block truncate text-xs">{p.title}</span>
                  {at === 0 && <span className="block text-xs text-muted-foreground">Cover</span>}
                  {!p.on_sale && <span className="block text-xs text-muted-foreground">Not on sale now</span>}
                </button>
              );
            })}
          </div>
          {found && found.rows.length < found.total && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void showMore()} disabled={more}>{more && <Loader2 className="animate-spin" />} Show more photos</Button>
          )}
          <div className="flex items-center gap-2.5 pt-1">
            <Switch id="mp-co-shown" checked={shown} onCheckedChange={setShown} />
            <Label htmlFor="mp-co-shown">Show it to buyers</Label>
          </div>
          {formErr && <Alert variant="destructive"><AlertDescription>{formErr}</AlertDescription></Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save collection</Button>
            {edit && <Button type="button" variant="ghost" onClick={() => fill(null)} disabled={busy}>Cancel</Button>}
          </div>
        </form>
      </Panel>

      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Collections</h2>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Refresh collections"><RefreshCw /></Button>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {!rows && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
      {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No collections yet.</p>}
      {rows?.map((c) => {
        const onSale = c.photos.filter((p) => p.on_sale);
        return (
          <Panel key={c.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <Thumb p={onSale[0]} className="h-12 w-[72px] shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 basis-40">
              <p className="truncate font-semibold">{c.name}</p>
              <p className="text-xs text-muted-foreground">
                {count(onSale.length)}{onSale.length < c.photos.length ? ` · ${c.photos.length - onSale.length} not on sale now` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={c.shown ? "default" : "secondary"}>{c.shown ? "Shown" : "Hidden"}</Badge>
              <Button size="sm" variant="outline" onClick={() => fill(c)} aria-label={`Edit ${c.name}`}>Edit</Button>
              <Button size="sm" variant="ghost" onClick={() => confirm({ title: `Delete ${c.name}?`, description: "The collection goes; its photos stay on sale.", confirmLabel: "Delete", onConfirm: () => remove(c) })} aria-label={`Delete ${c.name}`}>Delete</Button>
            </div>
          </Panel>
        );
      })}
      <ConfirmDialog {...dialogProps} />
    </div>
  );
}
