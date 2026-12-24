/**
 * Photo Marketplace step 2 — an approved photographer's photos: upload one for sale, see each photo's state,
 * edit details (a rejected photo goes back to review), remove. Shown on /marketplace/sell once approved.
 *
 * Every rule is in the database again (mp_photo_start / _update / _remove, 20261224_8010); the checks here only
 * save a wasted upload. The original goes straight to the private bucket; the watermarked preview is made on the
 * server a few minutes later (market-preview.yml), then an admin reviews it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import { ImageOff, Loader2, Pencil, Trash2, Upload } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import OptimizedImage from "@/components/OptimizedImage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Panel } from "@/components/ui/page-kit";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/core/use-toast";
import { formatRupees } from "@/lib/marketplace/money";
import { marketErrorText, type MarketSettings } from "@/lib/marketplace/api";
import {
  ACCEPTED_TYPES, FAIL_WORDS, STATUS_WORDS, myPhotos, parseTags, previewUrl, removePhoto, updatePhoto, uploadPhoto,
  type MyPhoto, type PhotoDetails, type PhotoStatus,
} from "@/lib/marketplace/photos";

const BUSY: PhotoStatus[] = ["uploading", "queued", "processing"];
const EDITABLE: PhotoStatus[] = ["review", "rejected", "live"];

const EMPTY: PhotoDetails = { title: "", description: "", tags: [], price_std: 0, price_ext: 0, model_release: false, property_release: false };

function statusTone(s: PhotoStatus): "default" | "secondary" | "destructive" | "outline" {
  if (s === "live") return "default";
  if (s === "rejected" || s === "failed") return "destructive";
  if (s === "review") return "secondary";
  return "outline";
}

/** Title, description, tags, both prices, releases — shared by the upload form and the edit dialog. */
function DetailsFields({ d, set, steps, idPrefix }: {
  d: PhotoDetails & { tagText: string }; set: (p: Partial<PhotoDetails & { tagText: string }>) => void; steps: number[]; idPrefix: string;
}) {
  const priceSelect = (id: string, value: number, onChange: (v: number) => void, min = 0) => (
    <Select value={value ? String(value) : ""} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger id={id} className="w-40"><SelectValue placeholder="Choose" /></SelectTrigger>
      <SelectContent>
        {steps.filter((s) => s > min).map((s) => <SelectItem key={s} value={String(s)}>{formatRupees(s * 100)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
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
      <div className="flex flex-wrap gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-std`}>Standard licence price</Label>
          {priceSelect(`${idPrefix}-std`, d.price_std, (v) => set({ price_std: v, price_ext: d.price_ext > v ? d.price_ext : 0 }))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-ext`}>Extended licence price</Label>
          {priceSelect(`${idPrefix}-ext`, d.price_ext, (v) => set({ price_ext: v }), d.price_std)}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Standard covers everyday use such as websites, social media and small print runs. Extended also covers products for sale and large print runs. Prices come from a fixed list so the same price works in the apps.</p>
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

function checkDetails(d: PhotoDetails): string | null {
  if (d.title.trim().length < 2) return "Give the photo a title (2 to 120 characters).";
  if (!d.price_std || !d.price_ext) return "Choose both prices.";
  if (d.price_ext <= d.price_std) return "The Extended price must be higher than the Standard price.";
  return null;
}

function UploadForm({ settings, onUploaded }: { settings: MarketSettings; onUploaded: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [d, setD] = useState({ ...EMPTY, tagText: "" });
  const [rights, setRights] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));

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
    setPct(0);
    try {
      await uploadPhoto(file, { ...details, rights_confirmed: true }, setPct);
      toast({ title: "Photo uploaded", description: "The preview is made in a few minutes, then an admin reviews it." });
      setFile(null); setD({ ...EMPTY, tagText: "" }); setRights(false);
      if (fileRef.current) fileRef.current.value = "";
      onUploaded();
    } catch (err) {
      setError(marketErrorText(err));
    } finally {
      setPct(null);
    }
  };

  const busy = pct !== null;
  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      <Panel className="space-y-4 p-4" as="section">
        <div>
          <h2 className="font-semibold">Add a photo for sale</h2>
          <p className="text-sm text-muted-foreground">JPEG, PNG or TIFF, up to {settings.max_original_mb} MB, long side at least 2000 pixels. Upload the full-quality file: buyers get exactly this file.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mp-file">Photo file</Label>
          <Input id="mp-file" ref={fileRef} type="file" accept={ACCEPTED_TYPES.join(",")} disabled={busy}
            onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          {file && <p className="text-xs text-muted-foreground">{file.name} · {(file.size / 1048576).toFixed(1)} MB</p>}
        </div>
        <DetailsFields d={d} set={set} steps={settings.price_steps} idPrefix="mp-new" />
        <div className="flex items-start gap-2">
          <Checkbox id="mp-rights" checked={rights} onCheckedChange={(v) => setRights(v === true)} className="mt-0.5" />
          <Label htmlFor="mp-rights" className="text-sm font-normal leading-snug">I took this photo myself and I own its copyright. I understand that selling someone else's photo is against the law and my account will be closed.</Label>
        </div>
        {busy && <div className="space-y-1"><Progress value={pct ?? 0} aria-label="Upload progress" /><p className="text-xs text-muted-foreground">Uploading {pct}%</p></div>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload photo</Button>
      </Panel>
    </form>
  );
}

function EditDialog({ photo, steps, onClose, onSaved }: { photo: MyPhoto; steps: number[]; onClose: () => void; onSaved: () => void }) {
  const [d, setD] = useState({ ...photo, tagText: photo.tags.join(", ") });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const details: PhotoDetails = {
      title: d.title, description: d.description, tags: parseTags(d.tagText), price_std: d.price_std, price_ext: d.price_ext,
      model_release: d.model_release, property_release: d.property_release,
    };
    const bad = checkDetails(details);
    if (bad) { setError(bad); return; }
    setSaving(true);
    try {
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Edit photo details</DialogTitle></DialogHeader>
        {photo.status === "rejected" && <p className="text-sm text-muted-foreground">Saving sends the photo for review again.</p>}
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

function PhotoCard({ p, onEdit, onRemove }: { p: MyPhoto; onEdit: () => void; onRemove: () => void }) {
  const src = previewUrl(p.preview_key);
  const note = p.status === "failed" ? FAIL_WORDS[p.fail_code ?? ""] ?? "This photo could not be used." : p.status === "rejected" ? p.review_note : null;
  return (
    <li className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex aspect-[4/3] select-none items-center justify-center bg-muted" onContextMenu={(e) => e.preventDefault()} onDragStart={(e) => e.preventDefault()}>
        {src
          ? <OptimizedImage src={src} alt={p.title} className="h-full w-full object-contain" />
          : BUSY.includes(p.status)
            ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label={STATUS_WORDS[p.status]} />
            : <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden />}
      </div>
      <div className="space-y-2 p-3">
        <Badge variant={statusTone(p.status)}>{STATUS_WORDS[p.status]}</Badge>
        <p className="line-clamp-2 font-medium" title={p.title}>{p.title}</p>
        <p className="text-sm text-muted-foreground">
          <span className="whitespace-nowrap">Standard {formatRupees(p.price_std * 100)}</span> · <span className="whitespace-nowrap">Extended {formatRupees(p.price_ext * 100)}</span>
        </p>
        {p.width && p.height && <p className="text-xs text-muted-foreground">{p.width} × {p.height} px</p>}
        {note && <p className="text-sm text-destructive">{p.status === "rejected" ? `Reason: ${note}` : note}</p>}
        <div className="flex gap-2">
          {EDITABLE.includes(p.status) && <Button size="sm" variant="outline" onClick={onEdit}><Pencil /> Edit</Button>}
          {p.status !== "processing" && <Button size="sm" variant="ghost" onClick={onRemove}><Trash2 /> Remove</Button>}
        </div>
      </div>
    </li>
  );
}

export default function SellerPhotos({ settings }: { settings: MarketSettings }) {
  const [photos, setPhotos] = useState<MyPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MyPhoto | null>(null);
  const [removing, setRemoving] = useState<MyPhoto | null>(null);

  const refresh = useCallback(async () => {
    try { setPhotos(await myPhotos()); setError(null); } catch (e) { setError(marketErrorText(e)); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  // while a photo waits for its preview, look again every 20 seconds
  const waiting = photos?.some((p) => BUSY.includes(p.status)) ?? false;
  useVisibilityInterval(() => void refresh(), waiting ? 20000 : null, { runOnVisible: true });

  const remove = async () => {
    if (!removing) return;
    try { await removePhoto(removing.id); toast({ title: "Photo removed" }); await refresh(); }
    catch (e) { toast({ title: "Could not remove", description: marketErrorText(e), variant: "destructive" }); }
    finally { setRemoving(null); }
  };

  const used = photos?.filter((p) => p.status !== "failed").length ?? 0;
  return (
    <div className="space-y-5">
      <UploadForm settings={settings} onUploaded={() => void refresh()} />
      <Panel className="space-y-3 p-4" as="section">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">My photos</h2>
          <p className="text-sm text-muted-foreground">{used} of {settings.max_photos_per_seller}</p>
        </div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {photos === null && !error && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" />}
        {photos?.length === 0 && <p className="text-sm text-muted-foreground">No photos yet. Upload your first one above.</p>}
        {photos && photos.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {photos.map((p) => <PhotoCard key={p.id} p={p} onEdit={() => setEditing(p)} onRemove={() => setRemoving(p)} />)}
          </ul>
        )}
      </Panel>

      {editing && (
        <EditDialog photo={editing} steps={settings.price_steps} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void refresh(); }} />
      )}
      <AlertDialog open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}>
        <AlertDialogContent>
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
