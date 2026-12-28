/**
 * Admin → Marketplace: choose a picture for a place on the shop page. Any photo on sale (its watermarked preview), or a
 * picture from the admin's own device. The value kept is a preview key ("market/preview/…") or an https address.
 */
import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, Loader2, Upload } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/hooks/core/use-toast";
import { scanFileWithToast } from "@/lib/fileSecurityScanner";
import { compressImageToFiles } from "@/lib/imageCompression";
import { uploadImage } from "@/lib/imageUpload";
import { safeRandomUUID } from "@/lib/safeUuid";
import { marketErrorText } from "@/lib/marketplace/api";
import { pickPhotos, type CollectionPhoto } from "@/lib/marketplace/collections";
import { useDraft } from "./draft";
import { Btn, Picture } from "./fields";

export function PicturePicker({ value, onPick, onClose }: { value: string; onPick: (v: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<CollectionPhoto[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let on = true;
    const t = setTimeout(() => {
      pickPhotos(q, 0, 60).then((r) => { if (on) setRows(r.rows); }, (e) => { if (on) setErr(marketErrorText(e)); });
    }, q ? 300 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q]);

  const upload = async (f: File) => {
    if (!(await scanFileWithToast(f, toast))) return;
    setBusy(true); setErr(null);
    try {
      const id = safeRandomUUID();
      const { webpFile } = await compressImageToFiles(f, id, { maxDimension: 2400 });
      const r = await uploadImage({ bucket: "portfolio-images", file: webpFile, path: `marketplace/${id}.webp`, type: "seo", upsertOverride: true });
      if (!r?.url) throw new Error("The picture could not be uploaded. Please try again.");
      onPick(r.url);
      onClose();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto bg-card sm:max-w-[440px]">
        <SheetHeader className="text-left"><SheetTitle>Choose a picture</SheetTitle><SheetDescription>A photo on sale, or one from your device.</SheetDescription></SheetHeader>
        <div className="mpa mt-4 grid gap-4">
          <Btn disabled={busy} onClick={() => file.current?.click()}>{busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Upload size={18} aria-hidden />}Upload a picture</Btn>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Upload a picture"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a photo on sale" aria-label="Find a photo on sale" />
          {!rows && !err && <Loader2 className="animate-spin" aria-label="Loading photos" />}
          {rows?.length === 0 && <p className="hint">{q ? "No photo on sale matches." : "No photos on sale yet."}</p>}
          <div className="picks big3">
            {rows?.filter((p) => p.preview_key).map((p) => (
              <button key={p.id} type="button" aria-pressed={value === p.preview_key} aria-label={p.title} onClick={() => { onPick(p.preview_key!); onClose(); }}><Picture value={p.preview_key} /></button>
            ))}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Six photos to press at once, and everything else behind "Any shop photo, or upload". */
export function PictureField({ k, empty }: { k: string; empty: string }) {
  const d = useDraft();
  const value = String(d.get(k) ?? "");
  const [open, setOpen] = useState(false);
  const [some, setSome] = useState<string[]>([]);
  useEffect(() => { let on = true; pickPhotos("", 0, 6).then((r) => { if (on) setSome(r.rows.flatMap((p) => (p.preview_key ? [p.preview_key] : []))); }, () => undefined); return () => { on = false; }; }, []);
  const list = value && !some.includes(value) ? [value, ...some.slice(0, 5)] : some;
  return (
    <div className="f">
      <div className="heroes">
        {list.map((v, i) => <button key={v} type="button" aria-pressed={value === v} aria-label={value === v ? "Chosen picture" : `Picture ${i + 1}`} onClick={() => d.set(k, v)}><Picture value={v} /></button>)}
      </div>
      <Btn onClick={() => setOpen(true)}><ImageIcon size={18} aria-hidden />Any shop photo, or upload</Btn>
      {value ? <Btn onClick={() => d.set(k, "")}>Take it away</Btn> : <small>{empty}</small>}
      {open && <PicturePicker value={value} onPick={(v) => d.set(k, v)} onClose={() => setOpen(false)} />}
    </div>
  );
}
