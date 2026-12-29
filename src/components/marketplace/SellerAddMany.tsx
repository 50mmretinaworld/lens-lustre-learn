/**
 * Add photos, many at once (item 24, drawing s-sell): every chosen photo with its own title under it; the price, the
 * category and the tags of all of them once ("Price of all 4" …); then each one can be changed alone, with its own card
 * view. Upload sends each file as its OWN job of the upload engine (lib/marketplace/uploadJobs): it goes on when the
 * page or the site is closed, and each photo appears in My photos with its own bar.
 * One chosen photo keeps the single form of SellerPhotos.
 */
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Upload, X } from "lucide-react";
import OptimizedImage from "@/components/OptimizedImage";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CardViewEditor, type EditorProgress } from "@/components/marketplace/CardViewEditor";
import {
  CATEGORY_NEEDED, CategoryField, DetailsFields, EMPTY, PriceRows, checkDetails, checkPrices, useCategories, type Steps,
} from "@/components/marketplace/SellerFields";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { toast } from "@/hooks/core/use-toast";
import { cn } from "@/lib/utils";
import { marketErrorText } from "@/lib/marketplace/api";
import { smallCopy } from "@/lib/marketplace/cardLook";
import { viewForNew, type CardAuto, type CardView, type Dims } from "@/lib/marketplace/cardView";
import type { PricePairs } from "@/lib/marketplace/money";
import { myUsualView, parseTags, type PhotoDetails } from "@/lib/marketplace/photos";
import { safeRandomUUID } from "@/lib/safeUuid";
import { marketUploadDeps } from "@/lib/marketplace/uploadDeps";
import { UploadRefused, addMarketUploads } from "@/lib/marketplace/uploadJobs";

type Pic = { src: string; blob: Blob; dims: Dims; auto: CardAuto | null } | "busy" | "none";
interface Item { key: string; file: File; pic: Pic; d: PhotoDetails & { tagText: string }; cat: string; view: CardView | null; keep: boolean }

const titleOf = (f: File) => f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 120);

export function SellerAddMany({ files, steps, progressFor, onSaveAll, onDone, onCancel }: {
  files: File[]; steps: Steps; progressFor: (title: string) => EditorProgress;
  onSaveAll: (v: CardView, usual: boolean) => Promise<void>; onDone: () => void; onCancel: () => void;
}) {
  const { user } = useAuth();
  const shape = useShop().page.card.shape;
  const cats = useCategories();
  const [items, setItems] = useState<Item[]>(() => files.map((file) => ({
    key: safeRandomUUID(), file, pic: "busy", d: { ...EMPTY, title: titleOf(file), tagText: "" }, cat: "", view: null, keep: false,
  })));
  const [price, setPrice] = useState<PricePairs>({ price_std: null, price_ext: null, price_std_usd: null, price_ext_usd: null });
  const [cat, setCat] = useState("");
  const [tags, setTags] = useState("");
  const [rights, setRights] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [catError, setCatError] = useState<string | null>(null);
  const urls = useRef<string[]>([]);
  const n = items.length;

  // a small copy and Auto of each photo, one after the other (a TIFF cannot be drawn: its card waits for the preview)
  useEffect(() => {
    let on = true;
    void (async () => {
      const usual = await myUsualView().catch(() => null);
      for (const it of items) {
        if (!on) return;
        const c = await smallCopy(it.file).catch(() => null);
        if (!on) return;
        const pic: Pic = c ? { src: URL.createObjectURL(c.blob), blob: c.blob, dims: c.dims, auto: c.auto } : "none";
        if (typeof pic === "object") urls.current.push(pic.src);
        setItems((l) => l.map((x) => (x.key === it.key ? { ...x, pic, view: viewForNew(usual), keep: !!usual } : x)));
      }
    })();
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- made once for the files chosen
  }, []);
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const change = (key: string, p: Partial<Item>) => setItems((l) => l.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const changeD = (key: string, p: Partial<Item["d"]>) => setItems((l) => l.map((x) => (x.key === key ? { ...x, d: { ...x.d, ...p } } : x)));
  // "of all": the same value for every photo; a photo changed alone afterwards keeps its own
  const allPrice = (p: Partial<PricePairs>) => { const next = { ...price, ...p }; setPrice(next); setItems((l) => l.map((x) => ({ ...x, d: { ...x.d, ...next } }))); };
  const allCat = (v: string) => { setCat(v); setCatError(null); setItems((l) => l.map((x) => ({ ...x, cat: v }))); };
  const allTags = (v: string) => { setTags(v); setItems((l) => l.map((x) => ({ ...x, d: { ...x.d, tagText: v } }))); };
  const leaveOut = (key: string) => {
    if (open === key) setOpen(null);
    const left = items.filter((x) => x.key !== key);
    if (!left.length) onCancel(); else setItems(left);
  };

  const submit = async () => {
    setError(null); setCatError(null);
    if (!user) { setError("Please sign in again."); return; }
    const sharedBad = checkPrices(price);
    // the category of all is said under its field, together with any other mistake
    const noCat = cats.length > 0 && items.some((x) => !x.cat);
    if (noCat && !cat) setCatError(CATEGORY_NEEDED);
    for (const it of items) {
      const bad = checkDetails({ ...it.d, tags: parseTags(it.d.tagText) });
      if (bad) { setError(bad === sharedBad ? bad : `${it.d.title || it.file.name}: ${bad}`); return; }
    }
    if (noCat) {
      if (cat) { const it = items.find((x) => !x.cat)!; setError(`${it.d.title}: ${CATEGORY_NEEDED}`); }
      return;
    }
    if (!rights) { setError("Tick the box to confirm you took these photos and own their copyright."); return; }
    setBusy(true);
    // every file is kept on the device first: a photographer who leaves at once loses none
    const done = await addMarketUploads(items.map((it) => {
      const pic = typeof it.pic === "object" ? it.pic : null;
      return {
        userId: user.id, file: it.file, details: { ...it.d, tags: parseTags(it.d.tagText) }, category: it.cat,
        card: pic && it.view ? { view: it.view, auto: pic.auto, usual: it.keep } : null, preview: pic?.blob ?? null,
      };
    }), marketUploadDeps);
    const failed = done.flatMap((x, i) => ("error" in x
      ? [{ key: items[i].key, why: x.error instanceof UploadRefused ? marketErrorText(x.error) : "The upload could not start on this device. Please try again." }] : []));
    const sent = done.length - failed.length;
    setBusy(false);
    if (sent) toast({ title: sent === 1 ? "Your photo is uploading" : `Your ${sent} photos are uploading`, description: "You can open other pages or add the next photos." });
    if (!failed.length) { onDone(); return; }
    // the photos that could not start stay here, with why
    setItems((l) => l.filter((x) => failed.some((f) => f.key === x.key)));
    const first = items.find((x) => x.key === failed[0].key);
    setError(`${first?.d.title ?? ""}: ${failed[0].why}`);
  };

  const sel = items.find((x) => x.key === open) ?? null;
  const selPic = sel && typeof sel.pic === "object" ? sel.pic : null;
  return (
    <div className="space-y-4">
      <ul className="mpm-tiles" aria-label="Chosen photos">
        {items.map((it, i) => (
          <li key={it.key} className={cn("mpm-tile", open === it.key && "on")}>
            <button type="button" className="mpm-tile-pic" onClick={() => setOpen(open === it.key ? null : it.key)} aria-expanded={open === it.key}
              aria-label={`Change ${it.d.title || it.file.name} only`}>
              {typeof it.pic === "object" ? <OptimizedImage src={it.pic.src} alt="" className="h-full w-full object-cover" />
                : it.pic === "busy" ? <Loader2 className="h-6 w-6 animate-spin text-white/70" aria-hidden /> : <ImagePlus className="h-6 w-6 text-white/70" aria-hidden />}
            </button>
            <button type="button" className="mpm-tile-x" onClick={() => leaveOut(it.key)} aria-label={`Leave out ${it.d.title || it.file.name}`} disabled={busy}><X size={16} aria-hidden /></button>
            <Input value={it.d.title} onChange={(e) => changeD(it.key, { title: e.target.value })} maxLength={120} aria-label={`Title of photo ${i + 1}`} />
          </li>
        ))}
      </ul>

      <div className="mpm-g3">
        <fieldset className="mpm-fd">
          <legend className="text-sm font-medium">Price of all {n}</legend>
          <PriceRows d={price} set={allPrice} steps={steps} idPrefix="mp-all" compact />
        </fieldset>
        <CategoryField id="mp-all-cat" value={cat} onChange={allCat} label={`Category of all ${n}`} error={catError} wide />
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="mp-all-tags">Tags of all {n}</Label>
          <Input id="mp-all-tags" value={tags} onChange={(e) => allTags(e.target.value)} placeholder="For example: nature, india" />
        </div>
      </div>

      {sel && (
        <section aria-label={`${sel.d.title} only`} className="space-y-4 rounded-2xl border border-primary/50 bg-card p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="min-w-0 truncate text-base font-bold">{sel.d.title || sel.file.name}</h3>
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(null)}>Done</Button>
          </div>
          {selPic && sel.view && (
            <CardViewEditor key={sel.key} src={selPic.src} dims={selPic.dims} card={{ auto: selPic.auto }} shape={shape} start={sel.view} usual={sel.keep}
              progress={progressFor(sel.d.title)} onChange={(v) => change(sel.key, { view: v })} onUsual={(u) => change(sel.key, { keep: u })}
              onSave={(v, u) => change(sel.key, { view: v, keep: u })}
              onSaveAll={async (v, u) => { setItems((l) => l.map((x) => ({ ...x, view: v, keep: u }))); await onSaveAll(v, u); }} />
          )}
          <CategoryField id="mp-one-cat" value={sel.cat} onChange={(v) => change(sel.key, { cat: v })} />
          <DetailsFields d={sel.d} set={(p) => changeD(sel.key, p)} steps={steps} idPrefix="mp-one" />
        </section>
      )}

      <div className="flex items-start gap-3">
        <Checkbox id="mp-rights-all" checked={rights} onCheckedChange={(v) => setRights(v === true)} className="mt-0.5 h-5 w-5" />
        <Label htmlFor="mp-rights-all" className="text-sm font-normal leading-snug">I took these photos myself and I own their copyright. I understand that selling someone else's photo is against the law and my account will be closed.</Label>
      </div>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy} onClick={() => void submit()} className="h-12 rounded-[10px] px-6 text-base">
          {busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload {n} {n === 1 ? "photo" : "photos"}
        </Button>
        {!busy && <Button type="button" variant="ghost" className="h-12 rounded-full text-muted-foreground" onClick={onCancel}><X /> Remove these files</Button>}
      </div>
    </div>
  );
}
