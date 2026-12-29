/**
 * Photo Marketplace step 2 — an approved photographer's photos: upload one for sale, see each photo's state,
 * edit details (a rejected photo goes back to review), remove. Shown on /marketplace/sell once approved.
 *
 * Every rule is in the database again (mp_photo_start / _update / _remove, 20261224_8010); the checks here only
 * save a wasted upload. The upload itself goes on without this page (lib/marketplace/uploadJobs); the watermarked preview is made on the
 * server at once after the upload (market-preview.yml), then an admin reviews it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import { ImageOff, ImagePlus, Loader2, RotateCw, Trash2, Upload, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import OptimizedImage from "@/components/OptimizedImage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { CardPicture, dimsOf } from "@/components/marketplace/CardPicture";
import { CardViewEditor, type EditorProgress } from "@/components/marketplace/CardViewEditor";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { CURRENCIES, CURRENCY_SIGN, currenciesOf, formatPrice, licencePrice, type Currency, type PricePairs } from "@/lib/marketplace/money";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import { loadImage, measureUrl, smallCopy } from "@/lib/marketplace/cardLook";
import { resolveView, shapeRatio, viewForNew, type CardAuto, type CardData, type CardShape, type CardView, type Dims } from "@/lib/marketplace/cardView";
import {
  ACCEPTED_TYPES, FAIL_WORDS, STATUS_WORDS, answerPrice, fillAuto, myPhotos, myUsualView, parseTags, previewUrl, removePhoto, saveCard, saveCardAll,
  setCategory, updatePhoto, type MyPhoto, type PhotoDetails, type PhotoStatus,
} from "@/lib/marketplace/photos";
import { marketUploadDeps } from "@/lib/marketplace/uploadDeps";
import {
  UploadRefused, addMarketUpload, cancelMarketUpload, marketUploadCard, marketUploadPreview, marketUploads, retryMarketUpload, setMarketUploadCard,
  subscribeMarketUploads, type UploadView,
} from "@/lib/marketplace/uploadJobs";

const BUSY: PhotoStatus[] = ["uploading", "queued", "processing"];
const EDITABLE: PhotoStatus[] = ["review", "rejected", "live"];

const EMPTY: PhotoDetails = {
  title: "", description: "", tags: [], price_std: null, price_ext: null, price_std_usd: null, price_ext_usd: null,
  model_release: false, property_release: false,
};

/** The two price lists: ₹ in whole rupees, $ in cents (Admin → Marketplace → Settings). */
type Steps = Record<Currency, number[]>;
const stepsOf = (s: MarketSettings): Steps => ({ inr: s.price_steps, usd: s.price_steps_usd });
const KEYS: Record<Currency, { std: "price_std" | "price_std_usd"; ext: "price_ext" | "price_ext_usd" }> = {
  inr: { std: "price_std", ext: "price_ext" },
  usd: { std: "price_std_usd", ext: "price_ext_usd" },
};
const NONE = "none";

/* ── Card Design (drawing card-design.html, Owner approved 29 Dec 2026) ─────────────────────────────────────────── */

/** A picture for a card and the view editor. */
interface Pic { src: string; dims: Dims; card: CardData }

/** The upload's own line, as drawn; when this tab is not the one sending, the words say who does. */
function uploadLine(u: UploadView): string {
  if (u.job.step === "failed") return marketErrorText(u.job.lastError ?? "") || "The upload stopped.";
  if (u.by === "page" || u.by === "browser") return u.pct < 100 ? `Uploading ${u.pct}%. You can set the view now.` : "Uploaded. The preview comes next.";
  if (u.by === "other") return "Uploading in another window of this site.";
  return navigator.onLine ? "The upload goes on by itself in a moment." : "No internet. The upload goes on by itself when you are back online.";
}

/** The upload part of the editor: the photo's name, how far the file is, and what the photographer may do. */
function progressOf(title: string, u: UploadView | undefined, arrived: boolean): EditorProgress {
  if (u) return { title, pct: u.job.step === "failed" ? null : u.pct, text: uploadLine(u) };
  return arrived ? { title, pct: 100, text: "Uploaded. You can still change the card view." } : { title, pct: 0, text: "Not uploaded yet. You can set the view now." };
}

/** The small copy of a photo still on this device (its upload), and the card it has there. `rev` reads it again. */
function useUploadPicture(jobId: string | null, rev: number): Pic | null {
  const [pic, setPic] = useState<Pic | null>(null);
  useEffect(() => {
    if (!jobId) { setPic(null); return; }
    let on = true, url: string | null = null;
    void (async () => {
      const [blob, card] = await Promise.all([marketUploadPreview(jobId), marketUploadCard(jobId)]);
      if (!blob || !on) return;
      url = URL.createObjectURL(blob);
      try {
        const i = await loadImage(url);
        if (on) setPic({ src: url, dims: { w: i.naturalWidth, h: i.naturalHeight }, card: { view: card?.view ?? null, auto: card?.auto ?? null } });
      } catch { /* no small copy: the card waits for the preview */ }
    })();
    return () => { on = false; if (url) URL.revokeObjectURL(url); };
  }, [jobId, rev]);
  return pic;
}

/** Save one card: on the device while its photo is still going up (sent with it), else on the photo. */
async function saveOne(t: { photoId: string | null; jobId: string | null }, view: CardView, auto: CardAuto | null, usual: boolean) {
  if (t.jobId && await setMarketUploadCard(t.jobId, { view, auto, usual }, marketUploadDeps)) return;
  if (!t.photoId) throw new Error("This photo is not ready yet. Please try again in a moment.");
  await saveCard(t.photoId, view, { auto, usual });
}

/** "Use for all my photos": every photo of the photographer, and the ones still going up from this device. */
async function saveAll(view: CardView, usual: boolean, uploads: UploadView[]) {
  await saveCardAll(view, usual);
  for (const u of uploads) await setMarketUploadCard(u.job.id, { view, auto: null }, marketUploadDeps);
}

/** Change view on a card of My photos: the editor in a pop-up. */
function ViewDialog({ title, target, pic, shape, up, usual, uploads, onClose, onSaved }: {
  title: string; target: { photoId: string | null; jobId: string | null }; pic: Pic; shape: CardShape; up?: UploadView;
  usual: CardView | null; uploads: UploadView[]; onClose: () => void; onSaved: (view: CardView, usual: boolean) => void;
}) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "mpc-dlg max-h-[94vh] w-[calc(100vw-16px)] max-w-5xl overflow-y-auto border-0 p-0")}>
        <DialogTitle className="sr-only">Card view of {title}</DialogTitle>
        <CardViewEditor src={pic.src} dims={pic.dims} card={pic.card} shape={shape} start={resolveView(pic.card, shape)} usual={!!usual}
          progress={progressOf(title, up, true)}
          onSave={async (v, u) => { await saveOne(target, v, pic.card.auto ?? null, u); onSaved(v, u); }}
          onSaveAll={async (v, u) => { await saveAll(v, u, uploads); onSaved(v, u); }} />
      </DialogContent>
    </Dialog>
  );
}

/** Title, description, tags, ₹ and $ prices, releases — shared by the upload form and the edit dialog. */
function DetailsFields({ d, set, steps, idPrefix }: {
  d: PhotoDetails & { tagText: string }; set: (p: Partial<PhotoDetails & { tagText: string }>) => void; steps: Steps; idPrefix: string;
}) {
  const priceSelect = (cur: Currency, id: string, value: number | null, onChange: (v: number | null) => void, min = 0) => (
    <Select value={value != null ? String(value) : NONE} onValueChange={(v) => onChange(v === NONE ? null : Number(v))}>
      <SelectTrigger id={id} className="w-44"><SelectValue /></SelectTrigger>
      <SelectContent className={MP_THEME}>
        <SelectItem value={NONE}>Not sold in {CURRENCY_SIGN[cur]}</SelectItem>
        {steps[cur].filter((s) => s > min).map((s) => <SelectItem key={s} value={String(s)}>{formatPrice(s, cur)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  const priceRow = (cur: Currency) => {
    const k = KEYS[cur];
    const std = d[k.std];
    const ext = d[k.ext];
    return (
      <fieldset key={cur} className="space-y-1.5">
        <legend className="text-sm font-medium">Price in {CURRENCY_SIGN[cur]} {cur === "usd" ? "(US dollars)" : "(rupees)"}</legend>
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-${cur}-std`} className="text-xs text-muted-foreground">Standard licence</Label>
            {priceSelect(cur, `${idPrefix}-${cur}-std`, std, (v) => set({ [k.std]: v, [k.ext]: v != null && ext != null && ext > v ? ext : null }))}
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-${cur}-ext`} className="text-xs text-muted-foreground">Extended licence</Label>
            {priceSelect(cur, `${idPrefix}-${cur}-ext`, ext, (v) => set({ [k.ext]: v }), std ?? 0)}
          </div>
        </div>
      </fieldset>
    );
  };
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-title`}>Title</Label>
        <Input id={`${idPrefix}-title`} value={d.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-desc`}>Description (optional)</Label>
        <Textarea id={`${idPrefix}-desc`} value={d.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} rows={3}
          placeholder="For example: where and when you took it." />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-tags`}>Tags (optional, separated by commas)</Label>
        <Input id={`${idPrefix}-tags`} value={d.tagText} onChange={(e) => set({ tagText: e.target.value })} placeholder="For example: street, kolkata" />
      </div>
      <div className="space-y-4">{CURRENCIES.map(priceRow)}</div>
      <p className="text-xs text-muted-foreground">Set a ₹ price, a $ price, or both. They are separate prices, not a conversion: buyers pay in the currency you set, and choose when you set both. Standard covers everyday use such as websites, social media and small print runs. Extended also covers products for sale and large print runs. Pick each price from the list.</p>
      <div className="space-y-2">
        <div className="flex items-start gap-2">
          <Checkbox id={`${idPrefix}-model`} checked={d.model_release} onCheckedChange={(v) => set({ model_release: v === true })} className="mt-0.5" />
          <Label htmlFor={`${idPrefix}-model`} className="text-sm font-normal leading-snug">People can be recognised in this photo and I have their signed permission (model release).</Label>
        </div>
        <div className="flex items-start gap-2">
          <Checkbox id={`${idPrefix}-prop`} checked={d.property_release} onCheckedChange={(v) => set({ property_release: v === true })} className="mt-0.5" />
          <Label htmlFor={`${idPrefix}-prop`} className="text-sm font-normal leading-snug">Private property or artwork is the main subject and I have the owner's signed permission (property release).</Label>
        </div>
      </div>
    </div>
  );
}

/** The shop's own categories (Admin → Marketplace → Categories). Nothing to pick = nothing shown. */
function CategoryField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const cats = useShop().page.cats.filter((c) => c.on || c.id === value);
  if (!cats.length) return null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Category</Label>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full sm:w-64"><SelectValue placeholder="Choose a category" /></SelectTrigger>
        <SelectContent className={MP_THEME}>{cats.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function checkDetails(d: PhotoDetails): string | null {
  if (d.title.trim().length < 2) return "Give the photo a title (2 to 120 characters).";
  for (const cur of CURRENCIES) {
    const std = licencePrice(d, cur, "standard");
    const ext = licencePrice(d, cur, "extended");
    if ((std == null) !== (ext == null)) return `Choose both ${CURRENCY_SIGN[cur]} prices, or set both to "Not sold in ${CURRENCY_SIGN[cur]}".`;
    if (std != null && ext != null && ext <= std) return "The Extended price must be higher than the Standard price.";
  }
  if (!currenciesOf(d).length) return "Give a ₹ price, a $ price, or both.";
  return null;
}

/** The chosen file for the editor: a small copy (busy while it is made; "none" = this browser cannot draw it, TIFF). */
type Local = { src: string; blob: Blob; dims: Dims; auto: CardAuto | null } | "busy" | "none" | null;

function UploadForm({ settings, uploads, onUploaded, onCards }: { settings: MarketSettings; uploads: UploadView[]; onUploaded: () => void; onCards: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [d, setD] = useState({ ...EMPTY, tagText: "" });
  const [category, setCat] = useState("");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const { user } = useAuth();
  const shape = useShop().page.card.shape;
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  // the card view, set the moment a file is chosen and while it uploads (Card Design)
  const [local, setLocal] = useState<Local>(null);
  const [usual, setUsual] = useState<CardView | null | undefined>(undefined);
  const [view, setView] = useState<CardView | null>(null);
  const [keep, setKeep] = useState(false);
  const [follow, setFollow] = useState<{ jobId: string; photoId: string | null; title: string } | null>(null);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));

  // the small copy and Auto of the chosen file, made here once (a TIFF cannot be drawn: its card waits for the preview)
  useEffect(() => {
    if (!file) return;
    let on = true;
    setLocal("busy");
    void Promise.all([smallCopy(file), usual === undefined ? myUsualView().catch(() => null) : Promise.resolve(usual)]).then(([c, u]) => {
      if (!on) return;
      setUsual(u);
      setView(viewForNew(u));
      setKeep(!!u);
      setLocal(c ? { src: URL.createObjectURL(c.blob), blob: c.blob, dims: c.dims, auto: c.auto } : "none");
    });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the remembered view is read once, with the first file
  }, [file]);
  useEffect(() => () => { if (local && typeof local === "object") URL.revokeObjectURL(local.src); }, [local]);
  // the photo that was sent from here: its number once the shop has made it
  const followed = follow ? uploads.find((u) => u.job.id === follow.jobId) : undefined;
  const madeId = followed?.job.photoId ?? null;
  useEffect(() => { if (madeId) setFollow((f) => (f && !f.photoId ? { ...f, photoId: madeId } : f)); }, [madeId]);

  const pick = (f: File | null) => {
    setError(null);
    setFollow(null);
    if (!f) { setFile(null); return; }
    if (!(ACCEPTED_TYPES as readonly string[]).includes(f.type)) { setError("Choose a JPEG, PNG or TIFF photo."); setFile(null); return; }
    if (f.size < 102400) { setError("This file is too small to sell (under 100 KB)."); setFile(null); return; }
    if (f.size > settings.max_original_mb * 1048576) { setError(`This file is over ${settings.max_original_mb} MB.`); setFile(null); return; }
    setFile(f);
    if (!d.title) set({ title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 120) });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!file) { setError("Choose the photo file first."); return; }
    const details: PhotoDetails = { ...d, tags: parseTags(d.tagText) };
    const bad = checkDetails(details);
    if (bad) { setError(bad); return; }
    if (!rights) { setError("Tick the box to confirm you took this photo and own its copyright."); return; }
    if (!user) { setError("Please sign in again."); return; }
    setBusy(true);
    const pic = local && typeof local === "object" ? local : null;
    try {
      const job = await addMarketUpload({
        userId: user.id, file, details, category,
        card: pic && view ? { view, auto: pic.auto, usual: keep } : null, preview: pic?.blob ?? null,
      }, marketUploadDeps);
      toast({ title: "Your photo is uploading", description: "You can open other pages or add the next photo." });
      // the editor stays with this photo while it uploads; the form is free for the next one
      setFollow(pic && job?.id ? { jobId: job.id, photoId: null, title: details.title } : null);
      setFile(null); setD({ ...EMPTY, tagText: "" }); setCat(""); setRights(false);
      if (fileRef.current) fileRef.current.value = "";
      onUploaded();
    } catch (err) {
      setError(err instanceof UploadRefused ? marketErrorText(err) : "The upload could not start on this device. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setFile(null); setError(null); setFollow(null); setLocal(null); if (fileRef.current) fileRef.current.value = ""; };
  const pic = local && typeof local === "object" ? local : null;
  const thumb = file ? pic?.src ?? null : null;
  const editing = pic && view && (file || follow) ? pic : null;
  const target = follow ? { photoId: follow.photoId ?? madeId, jobId: follow.jobId } : null;
  const editor = editing && view && (
    <CardViewEditor key={editing.src} src={editing.src} dims={editing.dims} card={{ auto: editing.auto }} shape={shape} start={view} usual={keep}
      progress={progressOf(follow ? follow.title : d.title || file?.name || "", followed, !!follow)}
      onChange={setView} onUsual={setKeep}
      onSave={async (v, u) => {
        setView(v); setKeep(u);
        if (target) { await saveOne(target, v, editing.auto, u); onCards(); }
      }}
      onSaveAll={async (v, u) => { setView(v); setKeep(u); await saveAll(v, u, uploads); onCards(); }} />
  );
  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <section aria-labelledby="mp-add-h" className="space-y-4">
        <h2 id="mp-add-h" className="text-base font-bold">Add a photo for sale</h2>
        {/* the drop zone: a large target for a dropped file, or a tap to choose one (the real file input inside it) */}
        <label
          htmlFor="mp-file"
          onDragOver={(e) => { e.preventDefault(); if (!busy) setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) pick(e.dataTransfer.files?.[0] ?? null); }}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-4 rounded-3xl border-2 border-dashed p-5 text-center transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background motion-reduce:transition-none sm:flex-row sm:text-left",
            drag ? "border-primary bg-primary/10" : "border-border bg-card hover:border-primary/60",
            file ? "sm:p-4" : "py-10 sm:px-8",
            busy && "pointer-events-none opacity-70",
          )}
        >
          {file ? (
            <>
              <span className="mp-edge flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted">
                {thumb ? <OptimizedImage src={thumb} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-6 w-6 text-muted-foreground" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{file.name}</span>
                <span className="block text-sm text-muted-foreground">{(file.size / 1048576).toFixed(1)} MB. Tap to choose a different file.</span>
              </span>
            </>
          ) : (
            <>
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary" aria-hidden><ImagePlus className="h-7 w-7" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold">Drop your photo here, or <span className="text-primary underline underline-offset-4">choose a file</span></span>
                <span className="mt-1 block text-sm text-muted-foreground">JPEG, PNG or TIFF, up to {settings.max_original_mb} MB, long side at least 2000 pixels. Upload the full-quality file: buyers get it in full quality, with their licence number inside{settings.remove_gps ? " and without the place where you took it" : ""}.</span>
              </span>
            </>
          )}
          <Input id="mp-file" ref={fileRef} type="file" accept={ACCEPTED_TYPES.join(",")} disabled={busy} className="sr-only h-px w-px p-0"
            aria-label="Photo file" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </label>
        {file && !busy && <Button type="button" variant="ghost" size="sm" className="-mt-2 text-muted-foreground" onClick={reset}><X /> Remove this file</Button>}
        {editor}
        {file && local === "busy" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Getting the card view ready.</p>}
        {file && local === "none" && <p className="text-sm text-muted-foreground">This file cannot be shown here. You can set its card view in My photos when its preview is ready.</p>}

        {file && (
          <div className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
            <CategoryField id="mp-new-cat" value={category} onChange={setCat} />
            <DetailsFields d={d} set={set} steps={stepsOf(settings)} idPrefix="mp-new" />
            <div className="flex items-start gap-3">
              <Checkbox id="mp-rights" checked={rights} onCheckedChange={(v) => setRights(v === true)} className="mt-0.5 h-5 w-5" />
              <Label htmlFor="mp-rights" className="text-sm font-normal leading-snug">I took this photo myself and I own its copyright. I understand that selling someone else's photo is against the law and my account will be closed.</Label>
            </div>
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <Button type="submit" disabled={busy} className="h-12 w-full rounded-full text-base sm:w-auto sm:px-8">{busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload photo</Button>
          </div>
        )}
        {!file && error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      </section>
    </form>
  );
}

function EditDialog({ photo, steps, onClose, onSaved }: { photo: MyPhoto; steps: Steps; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({ ...photo, tagText: photo.tags.join(", ") });
  const [category, setCat] = useState(photo.category ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const details: PhotoDetails = {
      title: d.title, description: d.description, tags: parseTags(d.tagText), price_std: d.price_std, price_ext: d.price_ext,
      price_std_usd: d.price_std_usd, price_ext_usd: d.price_ext_usd,
      model_release: d.model_release, property_release: d.property_release,
    };
    const bad = checkDetails(details);
    if (bad) { setError(bad); return; }
    setSaving(true);
    try {
      if (category && category !== photo.category) await setCategory(photo.id, category);
      const status = await updatePhoto(photo.id, details);
      toast({ title: status === "review" && photo.status === "rejected" ? "Sent for review again" : "Saved" });
      onSaved();
    } catch (err) {
      setError(marketErrorText(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "max-h-[90vh] overflow-y-auto sm:max-w-lg")}>
        <DialogHeader><DialogTitle>Edit photo details</DialogTitle></DialogHeader>
        {photo.status === "rejected" && <p className="text-sm text-muted-foreground">Saving sends the photo for review again.</p>}
        {photo.status !== "live" && <CategoryField id="mp-edit-cat" value={category} onChange={setCat} />}
        <DetailsFields d={d} set={(p) => setD((x) => ({ ...x, ...p }))} steps={steps} idPrefix="mp-edit" />
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Our team asks for another price. Nothing changes until the photographer says yes. */
function PriceQuestion({ ask, onDone }: { ask: NonNullable<MyPhoto["price_ask"]>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const answer = async (yes: boolean) => {
    setBusy(true);
    try { await answerPrice(ask.id, yes); toast({ title: yes ? "The new price is set" : "Your price stays" }); onDone(); }
    catch (e) { toast({ title: "Not saved", description: marketErrorText(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-xl border border-primary/50 bg-primary/5 p-3 text-sm">
      <p className="font-semibold">We ask for another price</p>
      {currenciesOf(ask).map((cur) => (
        <p key={cur} className="tabular-nums">Standard {formatPrice(licencePrice(ask, cur, "standard")!, cur)}, Extended {formatPrice(licencePrice(ask, cur, "extended")!, cur)}</p>
      ))}
      {ask.note && <p className="text-muted-foreground">“{ask.note}”</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void answer(true)}>Yes, change it</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer(false)}>No, keep my price</Button>
      </div>
    </div>
  );
}

/** My photos, as drawn: the state on the picture, how far along the three steps it is, and one line of help. */
const STEP_OF: Record<PhotoStatus, number> = { uploading: 0, queued: 1, processing: 1, review: 2, live: 3, hidden: 3, rejected: 2, failed: 1, removed: 0 };
const TONE_OF: Partial<Record<PhotoStatus, "ok" | "wait" | "bad">> = { uploading: "wait", review: "wait", live: "ok", hidden: "bad", rejected: "bad", failed: "bad" };
const LINE_OF: Partial<Record<PhotoStatus, string>> = {
  queued: "Making the preview. This usually takes 1 to 5 minutes.",
  processing: "Making the preview. This usually takes 1 to 5 minutes.",
  review: "Our team checks it. We will tell you the result.",
  live: "Buyers can see it in the shop.",
  hidden: "Our team took it out of the shop.",
};

/** One card of My photos. Every card has the shop's card shape, so all cards are the same size. */
function MineCard({ title, prices, status, label, pic, shape, up, line, bad, on, onView, onEdit, onRemove, children }: {
  title: string; prices: PricePairs; status: PhotoStatus; label: string; pic: Pic | null; shape: CardShape; up?: UploadView; line: string;
  bad?: boolean; on: boolean; onView: (() => void) | null; onEdit: (() => void) | null; onRemove: (() => void) | null; children?: ReactNode;
}) {
  const n = STEP_OF[status];
  const failed = up?.job.step === "failed";
  const tone = failed ? "bad" : TONE_OF[status] ?? "";
  return (
    <li className={cn("mpb-card", on && "on")}>
      <div className="mpb-pic select-none" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {pic ? <CardPicture src={pic.src} dims={pic.dims} card={pic.card} shape={shape} alt={title} />
          : (
            <span className="mp-stage flex items-center justify-center" style={{ aspectRatio: String(shapeRatio(shape)) }}>
              {status === "uploading" ? <Upload className="h-6 w-6 text-white/70" aria-hidden />
                : BUSY.includes(status) ? <Loader2 className="h-6 w-6 animate-spin text-white/70" aria-hidden /> : <ImageOff className="h-6 w-6 text-white/70" aria-hidden />}
            </span>
          )}
        <span className={cn("mpb-state", tone)}>{label}</span>
        {onRemove && <button type="button" className="mpb-del" aria-label={`Remove ${title}`} title="Remove" onClick={onRemove}><Trash2 size={18} aria-hidden /></button>}
      </div>
      <div className="mpb-body">
        <b title={title}>{title}</b>
        <div className="mpb-price">
          {currenciesOf(prices).flatMap((cur) => [
            <span key={`${cur}s`}>Standard <strong className="tabular-nums">{formatPrice(licencePrice(prices, cur, "standard")!, cur)}</strong></span>,
            <span key={`${cur}e`}>Extended <strong className="tabular-nums">{formatPrice(licencePrice(prices, cur, "extended")!, cur)}</strong></span>,
          ])}
        </div>
        <div>
          <div className="mpb-steps" aria-hidden>
            {[0, 1, 2].map((i) => <i key={i} className={i < n ? "f" : status === "uploading" && i === 0 && up ? "go" : undefined} style={i === 0 && up ? { ["--p" as string]: `${up.pct}%` } as CSSProperties : undefined} />)}
          </div>
          <p className={cn("mpb-say", (bad || failed) && "text-[color:var(--mpb-bad)]")} role={failed ? "alert" : undefined}>{line}</p>
        </div>
        {children}
        <div className="mpb-act">
          {onView && <button type="button" onClick={onView}>Change view</button>}
          {onEdit && <button type="button" onClick={onEdit}>Edit</button>}
          {failed && up && <button type="button" onClick={() => void retryMarketUpload(up.job.id, marketUploadDeps)}><RotateCw className="mr-1 inline h-4 w-4" aria-hidden />Try again</button>}
        </div>
      </div>
    </li>
  );
}

/** A photo of My photos: its preview on the shop's server, or the small copy on this device while it uploads. */
function PhotoCard({ p, up, shape, rev, on, onView, onEdit, onRemove, onAnswered }: {
  p: MyPhoto; up?: UploadView; shape: CardShape; rev: number; on: boolean; onView: (pic: Pic) => void; onEdit: () => void; onRemove: () => void; onAnswered: () => void;
}) {
  const here = useUploadPicture(up && !p.preview_key ? up.job.id : null, rev);
  const src = previewUrl(p.preview_key);
  const dims = dimsOf(p);
  const pic: Pic | null = src && dims ? { src, dims, card: p.card ?? {} }
    : here ? { ...here, card: { view: here.card.view ?? p.card?.view ?? null, auto: here.card.auto ?? p.card?.auto ?? null } } : null;
  const note = p.status === "failed" ? FAIL_WORDS[p.fail_code ?? ""] ?? "This photo could not be used." : p.status === "rejected" ? p.review_note : null;
  const line = p.status === "uploading" ? (up ? uploadLine(up) : "Uploading.")
    : p.status === "rejected" ? (note ? `Reason: ${note}` : "Edit it to send it for review again.")
      : p.status === "failed" ? note ?? "" : LINE_OF[p.status] ?? "";
  return (
    <MineCard title={p.title} prices={p} status={p.status} label={STATUS_WORDS[p.status]} pic={pic} shape={shape} up={up} line={line}
      bad={p.status === "rejected" || p.status === "failed"} on={on} onView={pic ? () => onView(pic) : null} onEdit={EDITABLE.includes(p.status) ? onEdit : null}
      onRemove={p.status !== "processing" ? onRemove : null}>
      {p.price_ask && <PriceQuestion ask={p.price_ask} onDone={onAnswered} />}
    </MineCard>
  );
}

/** A photo that waits on this device: the shop has not made it yet (no internet when Upload was pressed). */
function WaitingCard({ u, shape, rev, on, onView, onRemove }: { u: UploadView; shape: CardShape; rev: number; on: boolean; onView: (pic: Pic) => void; onRemove: () => void }) {
  const pic = useUploadPicture(u.job.id, rev);
  return (
    <MineCard title={u.job.details.title} prices={u.job.details} status="uploading" label={u.job.step === "failed" ? "Not uploaded" : STATUS_WORDS.uploading}
      pic={pic} shape={shape} up={u} line={uploadLine(u)} on={on} onView={pic ? () => onView(pic) : null} onEdit={null} onRemove={onRemove} />
  );
}

/** `canAdd` false = the seller agreement changed and is not accepted yet (the sell page shows it above). */
export default function SellerPhotos({ settings, limit = settings.max_photos_per_seller, canAdd = true }: { settings: MarketSettings; limit?: number; canAdd?: boolean }) {
  const [photos, setPhotos] = useState<MyPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MyPhoto | null>(null);
  const [removing, setRemoving] = useState<MyPhoto | null>(null);
  const [uploads, setUploads] = useState<UploadView[]>([]);
  // Change view: which card, its picture, and the photographer's remembered kind of view
  const [viewing, setViewing] = useState<{ key: string; title: string; photoId: string | null; jobId: string | null; pic: Pic; usual: CardView | null } | null>(null);
  const [rev, setRev] = useState(0);
  const shape = useShop().page.card.shape;
  const userId = useAuth().user?.id ?? null;

  const refresh = useCallback(async () => {
    try { setPhotos(await myPhotos()); setError(null); } catch (e) { setError(marketErrorText(e)); }
  }, []);
  const cardsChanged = useCallback(() => { setRev((n) => n + 1); void refresh(); }, [refresh]);

  useEffect(() => { void refresh(); }, [refresh]);
  // photos still on their way from this device (they go on without this page: MarketUploadBridge)
  useEffect(() => {
    if (!userId) { setUploads([]); return; }
    let on = true;
    const read = () => void marketUploads(userId).then((u) => { if (on) setUploads(u); });
    read();
    const off = subscribeMarketUploads((e) => { read(); if (e.type !== "changed") void refresh(); });
    return () => { on = false; off(); };
  }, [userId, refresh]);
  const upOf = useMemo(() => new Map(uploads.flatMap((u) => (u.job.photoId ? [[u.job.photoId, u] as const] : []))), [uploads]);
  const waitingHere = uploads.filter((u) => !u.job.photoId);
  // while a photo waits for its preview, look again every 20 seconds
  const waiting = photos?.some((p) => BUSY.includes(p.status)) ?? false;
  useVisibilityInterval(() => void refresh(), waiting ? 20000 : null, { runOnVisible: true });

  // Auto for own photos that have none yet (uploaded before Card Design, or from a device that could not measure):
  // measured once here from the preview and kept with the photo, so no visitor ever measures it again
  const measured = useRef(new Set<string>());
  useEffect(() => {
    const need = (photos ?? []).filter((p) => p.preview_key && !p.card?.auto && !measured.current.has(p.id)).slice(0, 24);
    if (!need.length) return;
    for (const p of need) measured.current.add(p.id);
    let on = true;
    void (async () => {
      const items: { id: string; auto: CardAuto }[] = [];
      for (const p of need) {
        const m = await measureUrl(previewUrl(p.preview_key)!);
        if (m) items.push({ id: p.id, auto: m.auto });
      }
      try { if (items.length && await fillAuto(items) && on) void refresh(); } catch { /* measured again on the next visit */ }
    })();
    return () => { on = false; };
  }, [photos, refresh]);

  const openView = async (key: string, title: string, photoId: string | null, jobId: string | null, pic: Pic) => {
    let usual: CardView | null = null;
    try { usual = await myUsualView(); } catch { /* none remembered */ }
    setViewing({ key, title, photoId, jobId, pic, usual });
  };

  const remove = async () => {
    if (!removing) return;
    const up = upOf.get(removing.id);
    try { if (up) await cancelMarketUpload(up.job.id, marketUploadDeps); await removePhoto(removing.id); toast({ title: "Photo removed" }); await refresh(); }
    catch (e) { toast({ title: "Could not remove", description: marketErrorText(e), variant: "destructive" }); }
    finally { setRemoving(null); }
  };

  const used = photos?.filter((p) => p.status !== "failed").length ?? 0;
  const viewUp = viewing?.jobId ? uploads.find((u) => u.job.id === viewing.jobId) : undefined;
  return (
    <div className="space-y-8">
      {canAdd && <UploadForm settings={settings} uploads={uploads} onUploaded={() => void refresh()} onCards={cardsChanged} />}
      <section aria-labelledby="mp-mine-h" className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h2 id="mp-mine-h" className="text-base font-bold">My photos</h2>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums"><strong className="font-semibold text-foreground">{used}</strong> of {limit}</span>
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (used / Math.max(1, limit)) * 100)}%` }} />
            </span>
          </div>
        </div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {photos === null && !error && (
          <div className="mpb-cards" aria-busy="true">
            <span className="sr-only" role="status">Loading</span>
            {[0, 1].map((i) => <Skeleton key={i} className="w-full rounded-2xl motion-reduce:animate-none" style={{ aspectRatio: String(shapeRatio(shape)) }} />)}
          </div>
        )}
        {photos?.length === 0 && !waitingHere.length && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No photos yet. Upload your first one above.</p>}
        {photos && photos.length + waitingHere.length > 0 && (
          <ul className="mpb-cards">
            {waitingHere.map((u) => (
              <WaitingCard key={u.job.id} u={u} shape={shape} rev={rev} on={viewing?.key === u.job.id}
                onView={(pic) => void openView(u.job.id, u.job.details.title, null, u.job.id, pic)}
                onRemove={() => void cancelMarketUpload(u.job.id, marketUploadDeps)} />
            ))}
            {photos.map((p) => (
              <PhotoCard key={p.id} p={p} up={upOf.get(p.id)} shape={shape} rev={rev} on={viewing?.key === p.id}
                onView={(pic) => void openView(p.id, p.title, p.id, upOf.get(p.id)?.job.id ?? null, pic)}
                onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} onAnswered={() => void refresh()} />
            ))}
          </ul>
        )}
      </section>

      {viewing && (
        <ViewDialog title={viewing.title} target={viewing} pic={viewing.pic} shape={shape} up={viewUp} usual={viewing.usual} uploads={uploads}
          onClose={() => setViewing(null)} onSaved={() => { setViewing(null); cardsChanged(); }} />
      )}
      {editing && (
        <EditDialog photo={editing} steps={stepsOf(settings)} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void refresh(); }} />
      )}
      <AlertDialog open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}>
        <AlertDialogContent className={MP_THEME}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this photo?</AlertDialogTitle>
            <AlertDialogDescription>It stops being for sale. Buyers who already bought it keep their licence.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
