/**
 * Photo Marketplace step 2 — an approved photographer's photos: upload one for sale, see each photo's state,
 * edit details (a rejected photo goes back to review), remove. Shown on /marketplace/sell once approved.
 *
 * Every rule is in the database again (mp_photo_start / _update / _remove, 20261224_8010); the checks here only
 * save a wasted upload. The upload itself goes on without this page (lib/marketplace/uploadJobs); the watermarked preview is made on the
 * server at once after the upload (market-preview.yml), then an admin reviews it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import { Check, ImageOff, ImagePlus, Loader2, Pencil, RotateCw, Trash2, Upload, X } from "lucide-react";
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
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useShop } from "@/components/marketplace/ShopFrame";
import { MP_THEME, StateDot } from "@/components/marketplace/ShopParts";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { CURRENCIES, CURRENCY_SIGN, currenciesOf, formatPrice, licencePrice, type Currency } from "@/lib/marketplace/money";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import {
  ACCEPTED_TYPES, FAIL_WORDS, STATUS_WORDS, answerPrice, myPhotos, parseTags, previewUrl, removePhoto, setCategory, updatePhoto,
  type MyPhoto, type PhotoDetails, type PhotoStatus,
} from "@/lib/marketplace/photos";
import { marketUploadDeps } from "@/lib/marketplace/uploadDeps";
import {
  UploadRefused, addMarketUpload, cancelMarketUpload, marketUploads, retryMarketUpload, subscribeMarketUploads, type UploadView,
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

function statusTone(s: PhotoStatus): "ok" | "wait" | "bad" | "plain" {
  if (s === "live") return "ok";
  if (s === "rejected" || s === "failed") return "bad";
  if (s === "review") return "wait";
  return "plain";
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

function UploadForm({ settings, onUploaded }: { settings: MarketSettings; onUploaded: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [d, setD] = useState({ ...EMPTY, tagText: "" });
  const [category, setCat] = useState("");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const { user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [thumb, setThumb] = useState<string | null>(null);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));

  // a small local preview of the chosen file (JPEG/PNG; a TIFF shows an icon — browsers cannot draw it)
  useEffect(() => {
    if (!file || file.type === "image/tiff") { setThumb(null); return; }
    const url = URL.createObjectURL(file);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (f: File | null) => {
    setError(null);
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
    try {
      await addMarketUpload({ userId: user.id, file, details, category }, marketUploadDeps);
      toast({ title: "Your photo is uploading", description: "You can open other pages or add the next photo." });
      setFile(null); setD({ ...EMPTY, tagText: "" }); setCat(""); setRights(false);
      if (fileRef.current) fileRef.current.value = "";
      onUploaded();
    } catch (err) {
      setError(err instanceof UploadRefused ? marketErrorText(err) : "The upload could not start on this device. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { setFile(null); setError(null); if (fileRef.current) fileRef.current.value = ""; };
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

/** Where a new photo is on its way to the shop. The work goes on without this page, and an alert tells each result (SQL 20261228_8200). */
const STEPS = ["Uploaded", "Making the preview", "Our team checks it"] as const;
function PhotoProgress({ status }: { status: PhotoStatus }) {
  const at = status === "review" ? 2 : 1;
  return (
    <div className="space-y-2.5 rounded-xl bg-muted p-3">
      <ol className="grid grid-cols-3 gap-1.5 text-xs leading-snug" aria-label="Progress">
        {STEPS.map((t, i) => (
          <li key={t} aria-current={i === at ? "step" : undefined} className={cn("space-y-1.5", i === at ? "font-semibold text-foreground" : "text-muted-foreground")}>
            <span className="block h-1.5 overflow-hidden rounded-full bg-border" aria-hidden>
              <span className={cn("block h-full rounded-full bg-primary", i < at ? "w-full" : i === at ? "mp-run w-1/2" : "w-0")} />
            </span>
            <span className="flex items-start gap-1">{i < at && <Check className="mt-0.5 h-3 w-3 shrink-0 text-primary" aria-hidden />}{t}{i < at && <span className="sr-only">, done</span>}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted-foreground">
        {at === 1 ? "This usually takes 1 to 5 minutes. You can close this page: we will tell you when it is ready." : "The preview is ready. You can close this page: we will tell you the result."}
      </p>
    </div>
  );
}

/** The file itself on its way. The words say what the photographer may do: close the site, or only this page. */
function UploadProgress({ u }: { u: UploadView }) {
  const failed = u.job.step === "failed";
  const words = failed ? marketErrorText(u.job.lastError ?? "") || "The upload stopped."
    : u.by === "browser" ? "You can close the site. Your browser finishes the upload."
      : u.by === "page" ? "You can open other pages of this site. If you close the site, the upload goes on when you open it again."
        : u.by === "other" ? "Uploading in another window of this site."
          : navigator.onLine ? "The upload goes on by itself in a moment." : "No internet. The upload goes on by itself when you are back online.";
  return (
    <div className="space-y-2 rounded-xl bg-muted p-3 text-sm">
      {!failed && (u.by === "page" || u.by === "browser") && (
        <>
          <Progress value={u.pct} aria-label="Upload progress" className="h-1.5" />
          <p className="font-semibold tabular-nums">Uploading {u.pct}%</p>
        </>
      )}
      <p className={failed ? "text-destructive" : "text-muted-foreground"} role={failed ? "alert" : undefined}>{words}</p>
      {failed && <Button size="sm" onClick={() => void retryMarketUpload(u.job.id, marketUploadDeps)}><RotateCw /> Try again</Button>}
    </div>
  );
}

/** A photo that waits on this device: the shop has not made its card yet (no internet when Upload was pressed). */
function WaitingCard({ u, onRemove }: { u: UploadView; onRemove: () => void }) {
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="mp-stage relative flex aspect-[4/3] items-center justify-center">
        <Upload className="h-6 w-6 text-white/70" aria-hidden />
        <StateDot tone={u.job.step === "failed" ? "bad" : "plain"} className="absolute left-2 top-2 shadow-sm">{u.job.step === "failed" ? "Not uploaded" : STATUS_WORDS.uploading}</StateDot>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <p className="line-clamp-2 font-semibold leading-snug" title={u.job.details.title}>{u.job.details.title}</p>
        <UploadProgress u={u} />
        <div className="mt-auto pt-1"><Button variant="ghost" className="h-10 rounded-full px-4 text-muted-foreground" onClick={onRemove}><Trash2 /> Remove</Button></div>
      </div>
    </li>
  );
}

function PhotoCard({ p, up, onEdit, onRemove, onAnswered }: { p: MyPhoto; up?: UploadView; onEdit: () => void; onRemove: () => void; onAnswered: () => void }) {
  const src = previewUrl(p.preview_key);
  const note = p.status === "failed" ? FAIL_WORDS[p.fail_code ?? ""] ?? "This photo could not be used." : p.status === "rejected" ? p.review_note : null;
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
      <div className="mp-stage relative flex aspect-[4/3] select-none items-center justify-center" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {src
          ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-contain" />
          : BUSY.includes(p.status)
            ? <Loader2 className="h-6 w-6 animate-spin text-white/70" aria-label={STATUS_WORDS[p.status]} />
            : <ImageOff className="h-6 w-6 text-white/70" aria-hidden />}
        <StateDot tone={statusTone(p.status)} className="absolute left-2 top-2 shadow-sm">{STATUS_WORDS[p.status]}</StateDot>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <p className="line-clamp-2 font-semibold leading-snug" title={p.title}>{p.title}</p>
        {currenciesOf(p).map((cur) => (
          <div key={cur} className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
            <span className="whitespace-nowrap"><span className="text-muted-foreground">Standard </span><span className="font-semibold tabular-nums">{formatPrice(licencePrice(p, cur, "standard")!, cur)}</span></span>
            <span className="whitespace-nowrap"><span className="text-muted-foreground">Extended </span><span className="font-semibold tabular-nums">{formatPrice(licencePrice(p, cur, "extended")!, cur)}</span></span>
          </div>
        ))}
        {p.width && p.height && <p className="text-xs text-muted-foreground">{p.width} × {p.height} px</p>}
        {p.status === "uploading" && up && <UploadProgress u={up} />}
        {(p.status === "queued" || p.status === "processing" || p.status === "review") && <PhotoProgress status={p.status} />}
        {note && <p className="text-sm text-destructive">{p.status === "rejected" ? `Reason: ${note}` : note}</p>}
        {p.price_ask && <PriceQuestion ask={p.price_ask} onDone={onAnswered} />}
        <div className="mt-auto flex gap-2 pt-1">
          {EDITABLE.includes(p.status) && <Button variant="secondary" className="h-10 rounded-full px-4" onClick={onEdit}><Pencil /> Edit</Button>}
          {p.status !== "processing" && <Button variant="ghost" className="h-10 rounded-full px-4 text-muted-foreground" onClick={onRemove}><Trash2 /> Remove</Button>}
        </div>
      </div>
    </li>
  );
}

/** `canAdd` false = the seller agreement changed and is not accepted yet (the sell page shows it above). */
export default function SellerPhotos({ settings, limit = settings.max_photos_per_seller, canAdd = true }: { settings: MarketSettings; limit?: number; canAdd?: boolean }) {
  const [photos, setPhotos] = useState<MyPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MyPhoto | null>(null);
  const [removing, setRemoving] = useState<MyPhoto | null>(null);
  const [uploads, setUploads] = useState<UploadView[]>([]);
  const userId = useAuth().user?.id ?? null;

  const refresh = useCallback(async () => {
    try { setPhotos(await myPhotos()); setError(null); } catch (e) { setError(marketErrorText(e)); }
  }, []);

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

  const remove = async () => {
    if (!removing) return;
    const up = upOf.get(removing.id);
    try { if (up) await cancelMarketUpload(up.job.id, marketUploadDeps); await removePhoto(removing.id); toast({ title: "Photo removed" }); await refresh(); }
    catch (e) { toast({ title: "Could not remove", description: marketErrorText(e), variant: "destructive" }); }
    finally { setRemoving(null); }
  };

  const used = photos?.filter((p) => p.status !== "failed").length ?? 0;
  return (
    <div className="space-y-8">
      {canAdd && <UploadForm settings={settings} onUploaded={() => void refresh()} />}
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            <span className="sr-only" role="status">Loading</span>
            {[0, 1].map((i) => <Skeleton key={i} className="aspect-[4/3] w-full rounded-2xl motion-reduce:animate-none" />)}
          </div>
        )}
        {photos?.length === 0 && !waitingHere.length && <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No photos yet. Upload your first one above.</p>}
        {photos && photos.length + waitingHere.length > 0 && (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {waitingHere.map((u) => <WaitingCard key={u.job.id} u={u} onRemove={() => void cancelMarketUpload(u.job.id, marketUploadDeps)} />)}
            {photos.map((p) => <PhotoCard key={p.id} p={p} up={upOf.get(p.id)} onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} onAnswered={() => void refresh()} />)}
          </ul>
        )}
      </section>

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
