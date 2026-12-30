/**
 * Photo Marketplace step 2 — an approved photographer's photos: upload one or many for sale, see each photo's state and
 * its numbers, edit details (a rejected photo goes back to review), choose On sale, Sold out or Hidden, remove one never sold; search, filter, order and change many at
 * once; messages from the team. Shown on /marketplace/sell once approved (drawing s-sell, Owner 29 Dec 2026).
 *
 * Every rule is in the database again (mp_photo_start / _update / _remove, 20261224_8010); the checks here only
 * save a wasted upload. The upload itself goes on without this page (lib/marketplace/uploadJobs); the watermarked preview is made on the
 * server at once after the upload (market-preview.yml), then an admin reviews it.
 */
import "@/styles/mp-M.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import { ImageOff, ImagePlus, Loader2, RotateCw, Search, Trash2, Upload, X } from "lucide-react";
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
import { CardPicture, dimsOf } from "@/components/marketplace/CardPicture";
import { CardViewEditor, type EditorProgress } from "@/components/marketplace/CardViewEditor";
import { SellerAddMany } from "@/components/marketplace/SellerAddMany";
import { BACK_TO_TEAM, BatchPriceDialog, BatchRemoveDialog, BatchTagsDialog, PRICE_AT_ONCE, batchWords } from "@/components/marketplace/SellerBatch";
import {
  CATEGORY_NEEDED, CategoryField, DetailsFields, EMPTY, PriceQuestion, checkDetails, stepsOf, useCategories, type Steps,
} from "@/components/marketplace/SellerFields";
import { SaleSwitch } from "@/components/marketplace/SaleSwitch";
import { SellerTeamNews } from "@/components/marketplace/SellerTeamNews";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { currenciesOf, formatPrice, licencePrice, type PricePairs } from "@/lib/marketplace/money";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import { loadImage, measureUrl, smallCopy } from "@/lib/marketplace/cardLook";
import { resolveView, shapeRatio, viewForNew, type CardAuto, type CardData, type CardShape, type CardView, type Dims } from "@/lib/marketplace/cardView";
import {
  ACCEPTED_TYPES, FAIL_WORDS, STATUS_WORDS, fillAuto, myPhotos, myUsualView, parseTags, photoSale, previewUrl, removePhoto, saleOf, saveCard, saveCardAll,
  setCategory, stateWord, updatePhoto, type MyPhoto, type PhotoDetails, type PhotoStatus, type SaleChoice,
} from "@/lib/marketplace/photos";
import {
  SORT_WORDS, TAB_WORDS, canEdit, hasStats, isSold, limitLine, limitOf, mayChoose, myPhotoStats, saleLine, myTeamNews, pickPhotos, statsLine, tabCounts,
  type PhotoStats, type SortKey, type StateTab, type TeamNews,
} from "@/lib/marketplace/sellPage";
import { marketUploadDeps } from "@/lib/marketplace/uploadDeps";
import {
  UploadRefused, addMarketUpload, cancelMarketUpload, marketUploadCard, marketUploadPreview, marketUploads, retryMarketUpload, setMarketUploadCard,
  subscribeMarketUploads, type UploadView,
} from "@/lib/marketplace/uploadJobs";

const BUSY: PhotoStatus[] = ["uploading", "queued", "processing"];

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

/** The chosen file for the editor: a small copy (busy while it is made; "none" = this browser cannot draw it, TIFF). */
type Local = { src: string; blob: Blob; dims: Dims; auto: CardAuto | null } | "busy" | "none" | null;

/** Why a chosen file cannot be sold, or null (the database and the upload server check again). */
function fileProblem(f: File, maxMb: number): string | null {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(f.type)) return "Choose a JPEG, PNG or TIFF photo.";
  if (f.size < 102400) return "This file is too small to sell (under 100 KB).";
  if (f.size > maxMb * 1048576) return `This file is over ${maxMb} MB.`;
  return null;
}

/** `room`: how many more photos this photographer may add (their limit less the photos they have). */
function UploadForm({ settings, uploads, room, onUploaded, onCards }: { settings: MarketSettings; uploads: UploadView[]; room: number; onUploaded: () => void; onCards: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [many, setMany] = useState<File[] | null>(null);
  const [catError, setCatError] = useState<string | null>(null);
  const cats = useCategories();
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

  // one file: the single form below; more than one: Add photos, many at once (SellerAddMany)
  const pick = (list: File[]) => {
    setError(null);
    setFollow(null);
    setCatError(null);
    if (!list.length) { setFile(null); return; }
    const bad = list.map((f) => [f, fileProblem(f, settings.max_original_mb)] as const);
    const good = bad.filter(([, why]) => !why).map(([f]) => f);
    const refused = bad.filter(([, why]) => why);
    const kept = good.slice(0, Math.max(0, room));
    const say: string[] = [];
    if (refused.length === 1 && list.length === 1) say.push(refused[0][1]!);
    else if (refused.length) say.push(`Left out: ${refused.map(([f, why]) => `${f.name} (${why})`).join("; ")}`);
    if (good.length > kept.length) say.push(room > 0 ? `You can add ${room} more ${room === 1 ? "photo" : "photos"}.` : "You cannot add more photos now.");
    if (say.length) setError(say.join(" "));
    if (kept.length > 1) { setFile(null); setMany(kept); return; }
    setMany(null);
    const f = kept[0] ?? null;
    setFile(f);
    if (f && !d.title) set({ title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 120) });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCatError(null);
    if (!file) { setError("Choose the photo file first."); return; }
    const details: PhotoDetails = { ...d, tags: parseTags(d.tagText) };
    const noCat = cats.length > 0 && !category;
    if (noCat) setCatError(CATEGORY_NEEDED);
    const bad = checkDetails(details);
    if (bad) { setError(bad); return; }
    if (noCat) return;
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

  const reset = () => { setFile(null); setMany(null); setError(null); setCatError(null); setFollow(null); setLocal(null); if (fileRef.current) fileRef.current.value = ""; };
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
      <section aria-labelledby="mp-add-h" className="mpm-box space-y-4">
        <h2 id="mp-add-h" className="mpm-box-h">Add photos</h2>
        {many && (
          <SellerAddMany key={many.map((f) => f.name + f.size).join("|")} files={many} steps={stepsOf(settings)}
            progressFor={(t) => progressOf(t, undefined, false)}
            onSaveAll={async (v, u) => { await saveAll(v, u, uploads); onCards(); }}
            onDone={() => { reset(); onUploaded(); }} onCancel={reset} />
        )}
        {many && error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {/* the drop zone: a large target for dropped files, or a tap to choose them (the real file input inside it) */}
        {!many && <label
          htmlFor="mp-file"
          onDragOver={(e) => { e.preventDefault(); if (!busy) setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) pick([...(e.dataTransfer.files ?? [])]); }}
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
                <span className="block text-base font-semibold">Drop your photos here, or <span className="text-primary underline underline-offset-4">choose files</span></span>
                <span className="mt-1 block text-sm text-muted-foreground">One photo or many at once. JPEG, PNG or TIFF, up to {settings.max_original_mb} MB, long side at least 2000 pixels. Upload the full-quality file: buyers get it in full quality, with their licence number inside{settings.remove_gps ? " and without the place where you took it" : ""}.</span>
              </span>
            </>
          )}
          <Input id="mp-file" ref={fileRef} type="file" multiple accept={ACCEPTED_TYPES.join(",")} disabled={busy} className="sr-only h-px w-px p-0"
            aria-label="Photo files" onChange={(e) => pick([...(e.target.files ?? [])])} />
        </label>}
        {file && !busy && <Button type="button" variant="ghost" size="sm" className="-mt-2 text-muted-foreground" onClick={reset}><X /> Remove this file</Button>}
        {editor}
        {file && local === "busy" && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Getting the card view ready.</p>}
        {file && local === "none" && <p className="text-sm text-muted-foreground">This file cannot be shown here. You can set its card view in My photos when its preview is ready.</p>}

        {file && (
          <div className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
            <CategoryField id="mp-new-cat" value={category} onChange={(v) => { setCat(v); setCatError(null); }} error={catError} />
            <DetailsFields d={d} set={set} steps={stepsOf(settings)} idPrefix="mp-new" />
            <div className="flex items-start gap-3">
              <Checkbox id="mp-rights" checked={rights} onCheckedChange={(v) => setRights(v === true)} className="mt-0.5 h-5 w-5" />
              <Label htmlFor="mp-rights" className="text-sm font-normal leading-snug">I took this photo myself and I own its copyright. I understand that selling someone else's photo is against the law and my account will be closed.</Label>
            </div>
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <Button type="submit" disabled={busy} className="h-12 w-full rounded-[10px] text-base sm:w-auto sm:px-6">{busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload photo</Button>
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
  // the choice and the number to stop after (drawing "Sold photos: what changes", part 3); null = the database does not know them yet
  const was = saleOf(photo), [choice, setChoice] = useState(was);
  const [stop, setStop] = useState(photo.sale?.limit ? String(photo.sale.limit) : "");
  const limit = limitOf(stop);
  const save = async () => {
    const details: PhotoDetails = {
      title: d.title, description: d.description, tags: parseTags(d.tagText), price_std: d.price_std, price_ext: d.price_ext,
      price_std_usd: d.price_std_usd, price_ext_usd: d.price_ext_usd,
      model_release: d.model_release, property_release: d.property_release,
    };
    const bad = checkDetails(details) ?? (limit === "bad" ? limitLine(0, limit) : null);
    if (bad) { setError(bad); return; }
    setSaving(true);
    try {
      // first the choice: changed words can send the photo to our team, and then it has no choice for a while
      const newChoice = choice !== was ? choice : null, newLimit = photo.sale && limit !== "bad" && limit !== photo.sale.limit ? limit : undefined;
      if (newChoice || newLimit !== undefined) await photoSale(photo.id, newChoice, newLimit);
      if (category && category !== photo.category) await setCategory(photo.id, category);
      const status = await updatePhoto(photo.id, details);
      toast({ title: status === "review" && photo.status === "rejected" ? "Sent for review again"
        : status === "review" && (photo.status === "live" || photo.status === "hidden") ? "Saved. Our team checks it again." : "Saved" });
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
        {choice && mayChoose(photo) && (
          <div className="space-y-2">
            <p className="text-sm font-medium leading-none">In the shop</p>
            <SaleSwitch value={choice} onPick={setChoice} label="In the shop" wide />
            <p className="text-sm text-muted-foreground">You can change this at any time. Buyers always keep what they bought.</p>
          </div>
        )}
        {photo.sale && (
          <div className="space-y-2">
            <Label htmlFor="mp-edit-stop">Stop selling after</Label>
            <div className="flex items-center gap-2.5">
              <Input id="mp-edit-stop" inputMode="numeric" value={stop} onChange={(e) => setStop(e.target.value)} maxLength={6} className="w-24 shrink-0" aria-describedby="mp-edit-stop-l" aria-invalid={limit === "bad"} />
              <span className="text-sm text-muted-foreground">licences in all (empty = no limit)</span>
            </div>
            <p id="mp-edit-stop-l" className="text-sm text-muted-foreground">{limitLine(photo.sale.sold, limit)}</p>
          </div>
        )}
        {/* item 57: the category can be chosen also on sale, without a new review (SQL 8340) */}
        <CategoryField id="mp-edit-cat" value={category} onChange={setCat} />
        {/* item 81: what is said is what mp_photo_update does with a photo on sale */}
        <DetailsFields d={d} set={(p) => setD((x) => ({ ...x, ...p }))} steps={steps} idPrefix="mp-edit" priceNote={photo.status === "live" || photo.status === "hidden" ? PRICE_AT_ONCE : undefined} />
        {(photo.status === "live" || photo.status === "hidden") && <p className="text-sm text-muted-foreground">{BACK_TO_TEAM}</p>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
function MineCard({ title, prices, status, soldOut, label, pic, shape, up, line, bad, on, onView, onEdit, onRemove, tick, children }: {
  title: string; prices: PricePairs; status: PhotoStatus; soldOut?: boolean; label: string; pic: Pic | null; shape: CardShape; up?: UploadView; line: string;
  bad?: boolean; on: boolean; onView: (() => void) | null; onEdit: (() => void) | null; onRemove: (() => void) | null;
  /** item 42: the tick to choose this photo with others */
  tick?: { on: boolean; set: (v: boolean) => void }; children?: ReactNode;
}) {
  const n = STEP_OF[status];
  const failed = up?.job.step === "failed";
  const tone = failed ? "bad" : soldOut ? "wait" : TONE_OF[status] ?? "";
  return (
    <li className={cn("mpb-card", (on || tick?.on) && "on")}>
      <div className="mpb-pic select-none" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {tick && (
          <label className="mpm-tick" title="Choose">
            <Checkbox checked={tick.on} onCheckedChange={(v) => tick.set(v === true)} aria-label={`Choose ${title}`} />
          </label>
        )}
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
/** Item 23: views, hearts, sold, earned, and the views of the last 5 weeks as small bars. Only on this page. */
function StatsRow({ s, prices }: { s: PhotoStats; prices: PricePairs }) {
  const top = Math.max(1, ...s.weeks);
  return (
    <div className="mpm-stats">
      <small>{statsLine(s, prices)}</small>
      <span className="mpm-bars" role="img" aria-label={`Views in the last 5 weeks: ${s.weeks.join(", ")}`} title={`Views in the last 5 weeks: ${s.weeks.join(", ")}`}>
        {s.weeks.map((w, i) => <i key={i} style={{ height: `${Math.max(8, (w / top) * 100)}%` }} className={w ? undefined : "z"} />)}
      </span>
    </div>
  );
}

function PhotoCard({ p, up, shape, rev, on, stats, tick, onView, onEdit, onRemove, onAnswered, onChoose, choosing }: {
  p: MyPhoto; up?: UploadView; shape: CardShape; rev: number; on: boolean; stats?: PhotoStats; tick: { on: boolean; set: (v: boolean) => void };
  onView: (pic: Pic) => void; onEdit: () => void; onRemove: () => void; onAnswered: () => void;
  onChoose: (to: SaleChoice) => void; choosing: boolean;
}) {
  const here = useUploadPicture(up && !p.preview_key ? up.job.id : null, rev);
  const src = previewUrl(p.preview_key);
  const dims = dimsOf(p);
  const pic: Pic | null = src && dims ? { src, dims, card: p.card ?? {} }
    : here ? { ...here, card: { view: here.card.view ?? p.card?.view ?? null, auto: here.card.auto ?? p.card?.auto ?? null } } : null;
  const note = p.status === "failed" ? FAIL_WORDS[p.fail_code ?? ""] ?? "This photo could not be used." : p.status === "rejected" ? p.review_note : null;
  const line = p.status === "uploading" ? (up ? uploadLine(up) : "Uploading.")
    : p.status === "rejected" ? (note ? `Reason: ${note}` : "Edit it to send it for review again.")
      : p.status === "failed" ? note ?? "" : saleLine(p) ?? LINE_OF[p.status] ?? "";
  const choice = saleOf(p);
  return (
    <MineCard title={p.title} prices={p} status={p.status} soldOut={choice === "sold_out"} label={stateWord(p)} pic={pic} shape={shape} up={up} line={line}
      bad={p.status === "rejected" || p.status === "failed"} on={on} onView={pic ? () => onView(pic) : null} onEdit={canEdit(p.status) ? onEdit : null}
      onRemove={p.status !== "processing" && !isSold(p) ? onRemove : null} tick={tick}>
      {stats && hasStats(p.status, stats) && <StatsRow s={stats} prices={p} />}
      {p.price_ask && <PriceQuestion ask={p.price_ask} onDone={onAnswered} />}
      {choice && mayChoose(p) && <SaleSwitch value={choice} onPick={onChoose} label={`${p.title}: in the shop`} disabled={choosing} />}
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
  // item 23: own numbers; item 44: messages from the team (a failure only hides them)
  const [stats, setStats] = useState<Map<string, PhotoStats>>(new Map());
  const [news, setNews] = useState<TeamNews[] | null>(null);
  const [newsError, setNewsError] = useState<string | null>(null);
  // item 42: search, state, order, and the photos chosen together
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<StateTab>("all");
  const [sort, setSort] = useState<SortKey>("best");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState<"price" | "tags" | "remove" | null>(null);

  const loadPhotos = useCallback(async () => {
    try { setPhotos(await myPhotos()); setError(null); } catch (e) { setError(marketErrorText(e)); }
  }, []);
  const refresh = useCallback(async () => {
    await loadPhotos();
    myPhotoStats().then(setStats, () => undefined);
    myTeamNews().then((n) => { setNews(n); setNewsError(null); }, (e: unknown) => setNewsError(marketErrorText(e)));
  }, [loadPhotos]);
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
  useVisibilityInterval(() => void loadPhotos(), waiting ? 20000 : null, { runOnVisible: true });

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

  // On sale, Sold out or Hidden: one press, saved at once
  const [choosing, setChoosing] = useState<string | null>(null);
  const choose = async (p: MyPhoto, to: SaleChoice) => {
    setChoosing(p.id);
    try {
      const s = await photoSale(p.id, to);
      toast({ title: s.status === "review" ? "Saved. Our team checks it first, because you changed its words." : to === "on_sale" ? "On sale" : to === "sold_out" ? "Sold out" : "Hidden" });
      await loadPhotos();
    } catch (e) { toast({ title: "Could not change it", description: marketErrorText(e), variant: "destructive" }); } finally { setChoosing(null); }
  };

  const used = photos?.filter((p) => p.status !== "failed").length ?? 0;
  const viewUp = viewing?.jobId ? uploads.find((u) => u.job.id === viewing.jobId) : undefined;
  const counts = useMemo(() => tabCounts(photos ?? []), [photos]);
  const onSale = useMemo(() => new Set((photos ?? []).filter((p) => saleOf(p) === "on_sale").map((p) => p.id)), [photos]);
  const shown = useMemo(() => pickPhotos(photos ?? [], { q, tab, sort, stats }), [photos, q, tab, sort, stats]);
  const picked = (photos ?? []).filter((p) => chosen.has(p.id));
  const tickOf = (id: string) => ({
    on: chosen.has(id),
    set: (v: boolean) => setChosen((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; }),
  });
  const afterBatch = (r: Parameters<typeof batchWords>[0], verb?: string) => {
    toast({ ...batchWords(r, verb), variant: r.failed.length && !r.done ? "destructive" : undefined });
    setBatch(null);
    setChosen(new Set(r.failed.map((f) => f.item.id)));
    void refresh();
  };
  const removeChosen = async () => {
    const list = picked.filter((p) => !isSold(p));
    setBatch(null);
    let done = 0;
    const failed: { item: MyPhoto; why: string }[] = [];
    for (const p of list) {
      try { const up = upOf.get(p.id); if (up) await cancelMarketUpload(up.job.id, marketUploadDeps); await removePhoto(p.id); done += 1; }
      catch (e) { failed.push({ item: p, why: e instanceof Error ? e.message : String(e) }); }
    }
    afterBatch({ done, failed }, "Removed");
  };
  return (
    <div className="space-y-8">
      {canAdd && <UploadForm settings={settings} uploads={uploads} room={Math.max(0, limit - used - waitingHere.length)} onUploaded={() => void refresh()} onCards={cardsChanged} />}
      <section aria-labelledby="mp-mine-h" className="mpm-box space-y-4">
        <div className="flex items-end justify-between gap-3">
          <h2 id="mp-mine-h" className="mpm-box-h">My photos</h2>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums"><strong className="font-semibold text-foreground">{used}</strong> of {limit}</span>
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-foreground/15" aria-hidden>
              <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (used / Math.max(1, limit)) * 100)}%` }} />
            </span>
          </div>
        </div>
        {!!photos?.length && (
          <div className="mpm-tools">
            <label className="mpm-search">
              <Search size={16} aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my photos" aria-label="Search my photos" />
            </label>
            <div className="mpm-tabs" role="group" aria-label="Show">
              {(Object.keys(TAB_WORDS) as StateTab[]).map((t) => (
                <button key={t} type="button" aria-pressed={tab === t} className={tab === t ? "on" : undefined} onClick={() => setTab(t)}>{TAB_WORDS[t]} {counts[t]}</button>
              ))}
            </div>
            <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
              <SelectTrigger className="mpm-sort" aria-label="Order"><SelectValue /></SelectTrigger>
              <SelectContent className={MP_THEME}>{(Object.keys(SORT_WORDS) as SortKey[]).map((k) => <SelectItem key={k} value={k}>{SORT_WORDS[k]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        {picked.length > 0 && (
          <div className="mpm-chosen" role="group" aria-label="Chosen photos">
            <b>{picked.length} chosen</b>
            <button type="button" className="mpm-btn" onClick={() => setBatch("price")}>Change price</button>
            <button type="button" className="mpm-btn" onClick={() => setBatch("tags")}>Change tags</button>
            <button type="button" className="mpm-btn bad" onClick={() => setBatch("remove")}>Remove</button>
          </div>
        )}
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
            {shown.map((p) => (
              <PhotoCard key={p.id} p={p} up={upOf.get(p.id)} shape={shape} rev={rev} on={viewing?.key === p.id} stats={stats.get(p.id)} tick={tickOf(p.id)}
                onView={(pic) => void openView(p.id, p.title, p.id, upOf.get(p.id)?.job.id ?? null, pic)}
                onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} onAnswered={() => void refresh()}
                onChoose={(to) => void choose(p, to)} choosing={choosing === p.id} />
            ))}
          </ul>
        )}
        {!!photos?.length && !shown.length && <p className="text-sm text-muted-foreground">No photo fits. Try other words or show All.</p>}
        {!!photos?.length && <p className="text-sm text-muted-foreground">Only the photographer sees these numbers of their own photos.</p>}
      </section>

      <SellerTeamNews news={news} error={newsError} onSale={onSale} onAnswered={() => void refresh()} />

      {batch === "price" && <BatchPriceDialog photos={picked} steps={stepsOf(settings)} onClose={() => setBatch(null)} onDone={(r) => afterBatch(r)} />}
      {batch === "tags" && <BatchTagsDialog photos={picked} onClose={() => setBatch(null)} onDone={(r) => afterBatch(r)} />}
      {batch === "remove" && <BatchRemoveDialog photos={picked} onClose={() => setBatch(null)} onRemove={() => void removeChosen()} />}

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
            <AlertDialogDescription>Nobody has bought it. It is deleted for good.</AlertDialogDescription>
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
