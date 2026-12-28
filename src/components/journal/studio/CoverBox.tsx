/** The cover on the writing page: add or drop a photo, change it, and choose the part that must stay in view. */
import { useRef, useState, type DragEvent, type PointerEvent } from "react";
import { Focus, ImagePlus, Loader2, X } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The page cuts the cover to a wide strip; a click on the full photo says which spot the strip keeps. */
function FocusPicker({ url, focus, onChange }: { url: string; focus: string; onChange: (f: string) => void }) {
  const [x, y] = /^(\d+)% (\d+)%$/.exec(focus)?.slice(1).map(Number) ?? [50, 50];
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const r = e.currentTarget.getBoundingClientRect();
    const at = (v: number, from: number, size: number) => Math.round(Math.min(100, Math.max(0, ((v - from) / size) * 100)));
    onChange(`${at(e.clientX, r.left, r.width)}% ${at(e.clientY, r.top, r.height)}%`);
  };
  return (
    <div className="flex justify-center bg-muted">
      <div className="relative cursor-crosshair touch-none select-none" onPointerDown={pick} onPointerMove={pick} data-testid="cover-focus">
        <ArticleImg src={url} alt="Whole cover" draggable={false} className="max-h-[60vh] w-auto max-w-full" />
        <span className="pointer-events-none absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white shadow-[0_0_0_2px_rgb(0_0_0/0.55)]" style={{ left: `${x}%`, top: `${y}%` }} />
      </div>
    </div>
  );
}

export default function CoverBox({ url, focus, busy, onPick, onRemove, onFocus }: { url: string; focus: string; busy: boolean; onPick: (f: File) => void; onRemove: () => void; onFocus: (f: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [aiming, setAiming] = useState(false);
  const drop = {
    onDragOver: (e: DragEvent) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onPick(f); },
  };
  return (
    <div className="mb-8" data-own-drop {...drop}>
      {url ? (
        <div className={cn("relative overflow-hidden rounded-xl bg-muted", over && "ring-2 ring-primary")}>
          {aiming ? <FocusPicker url={url} focus={focus} onChange={onFocus} /> : <ArticleImg src={url} alt="Cover" className="aspect-[2/1] w-full object-cover" style={{ objectPosition: focus || undefined }} />}
          {over && <span className="absolute inset-0 flex items-center justify-center bg-background/70 text-base font-medium text-foreground">Drop to change the cover</span>}
          {aiming ? (
            <div className="flex items-center justify-between gap-3 border-t border-border bg-card px-3 py-2">
              <p className="text-sm text-muted-foreground">Click the part that must always be seen.</p>
              <Button type="button" size="sm" className="h-9" onClick={() => setAiming(false)}>Done</Button>
            </div>
          ) : (
            <div className="absolute bottom-3 right-3 flex gap-2">
              <Button type="button" size="icon" variant="secondary" onClick={() => setAiming(true)} aria-label="Choose what stays in view" title="Choose what stays in view" className="h-9 w-9 shadow"><Focus /></Button>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => file.current?.click()} className="h-9 shadow">
                {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />} {busy ? "Uploading" : "Change cover"}
              </Button>
              <Button type="button" size="icon" variant="secondary" onClick={onRemove} aria-label="Remove cover" title="Remove cover" className="h-9 w-9 shadow"><X /></Button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button" onClick={() => file.current?.click()} disabled={busy}
          className={cn("flex h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-sm transition-colors", over ? "border-primary bg-primary/5 text-primary" : "border-border text-muted-foreground hover:border-primary hover:text-primary")}
        >
          {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />}
          {busy ? "Uploading" : over ? "Drop to use as the cover" : "Add a cover photo, or drop one here"}
        </button>
      )}
      <input ref={file} type="file" accept="image/*" className="hidden" data-testid="cover-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} />
    </div>
  );
}
