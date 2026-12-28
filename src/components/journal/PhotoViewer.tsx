/** An article's photos full screen: arrows, swipe, captions, and "Play" to run them as a slideshow. */
import { useCallback, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Pause, Play, X, type LucideIcon } from "lucide-react";
import ArticleImg from "@/components/journal/ArticleImg";
import type { ArticlePhoto } from "@/lib/articleEnhance";
import { cn } from "@/lib/utils";

const PLAY_MS = 4000;

const Round = ({ icon: Icon, label, onClick, className }: { icon: LucideIcon; label: string; onClick: () => void; className?: string }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className={cn("flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white", className)}>
    <Icon className="h-5 w-5" />
  </button>
);

export default function PhotoViewer({ photos, start, onClose }: { photos: ArticlePhoto[]; start: number; onClose: () => void }) {
  const [at, setAt] = useState(start);
  const [playing, setPlaying] = useState(false);
  const touch = useRef<number | null>(null);
  const many = photos.length > 1;
  const step = useCallback((d: number) => setAt((n) => (n + d + photos.length) % photos.length), [photos.length]);
  useEffect(() => {
    if (!playing) return;
    const t = window.setTimeout(() => step(1), PLAY_MS);
    return () => window.clearTimeout(t);
  }, [playing, at, step]);
  useEffect(() => { const next = photos[(at + 1) % photos.length]; if (next) new Image().src = next.src; }, [at, photos]);
  const photo = photos[at];
  if (!photo) return null;
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined} data-testid="photo-viewer"
          className="fixed inset-0 z-[100] flex flex-col bg-black pb-[env(safe-area-inset-bottom)] pt-[var(--safe-top,0px)] text-white outline-none"
          onKeyDown={(e) => { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); if (e.key === " " && many) { e.preventDefault(); setPlaying((v) => !v); } }}
          onTouchStart={(e) => { touch.current = e.touches.length === 1 ? e.touches[0].clientX : null; }}
          onTouchEnd={(e) => { const d = touch.current === null ? 0 : e.changedTouches[0].clientX - touch.current; if (Math.abs(d) > 50 && many) { setPlaying(false); step(d < 0 ? 1 : -1); } }}
        >
          <DialogPrimitive.Title className="sr-only">Photos</DialogPrimitive.Title>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-sm tabular-nums text-white/80">{many ? `${at + 1} of ${photos.length}` : ""}</span>
            <span className="flex gap-2">
              {many && <Round icon={playing ? Pause : Play} label={playing ? "Stop slideshow" : "Play slideshow"} onClick={() => setPlaying((v) => !v)} />}
              <Round icon={X} label="Close" onClick={onClose} />
            </span>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 md:px-20" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <ArticleImg key={photo.src} src={photo.src} alt={photo.alt} className="max-h-full max-w-full object-contain animate-in fade-in duration-300" />
            {many && <Round icon={ChevronLeft} label="Previous photo" onClick={() => { setPlaying(false); step(-1); }} className="absolute left-4 top-1/2 hidden -translate-y-1/2 md:flex" />}
            {many && <Round icon={ChevronRight} label="Next photo" onClick={() => { setPlaying(false); step(1); }} className="absolute right-4 top-1/2 hidden -translate-y-1/2 md:flex" />}
          </div>
          <p className="min-h-14 px-6 py-4 text-center text-sm text-white/85">{photo.caption}</p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
