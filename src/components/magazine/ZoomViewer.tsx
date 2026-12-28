/**
 * ZOOM (plan v3.3 §4.3 / §4.6): one page large and sharp. Big ‹ › buttons, a swipe or ← → move to the next or
 * previous page and the viewer stays open; closing leaves the book on that page. Pinch, drag and double-tap
 * come from THE ONE zoomable picture (components/media/ZoomableImage), the same piece every photo viewer uses.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ZoomableImage from "@/components/media/ZoomableImage";
import { swipeTurn } from "@/lib/magazine/reader/gestures";

export default function ZoomViewer({
  page,
  pageCount,
  url,
  story,
  onPage,
  onClose,
}: {
  page: number;
  pageCount: number;
  url: string | null;
  story: string;
  onPage(page: number): void;
  onClose(): void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const zoomedRef = useRef(false);
  zoomedRef.current = zoomed;
  const areaRef = useRef<HTMLDivElement>(null);
  const go = (d: number) => {
    const t = page + d;
    if (t >= 1 && t <= pageCount) onPage(t);
  };
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => closeRef.current?.focus(), []);

  // Swipe left / right changes the page while the page is not zoomed (zoomed, the finger pans).
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    let s: { x: number; y: number; t: number; id: number } | null = null;
    const down = (e: PointerEvent) => {
      s = e.isPrimary ? { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId } : null;
    };
    const up = (e: PointerEvent) => {
      if (!s || e.pointerId !== s.id || zoomedRef.current) return;
      const r = swipeTurn(e.clientX - s.x, e.clientY - s.y, e.timeStamp - s.t, el.clientWidth);
      s = null;
      if (r === "next") goRef.current(1);
      else if (r === "prev") goRef.current(-1);
    };
    const cancel = () => (s = null);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
    };
  }, []);

  return (
    <div className="mz-zoom" role="dialog" aria-label={`Zoom, page ${page}`} data-testid="magazine-zoom">
      <div className="mz-zbar">
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Previous page" disabled={page <= 1} onClick={() => go(-1)}>
          <ChevronLeft />
        </Button>
        <span className="min-w-0 truncate text-sm" aria-live="polite">
          Page {page} of {pageCount}
          {story && <span className="mz-zst"> · {story}</span>}
        </span>
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Next page" disabled={page >= pageCount} onClick={() => go(1)}>
          <ChevronRight />
        </Button>
        <span className="flex-1" />
        <span className="hidden text-xs sm:inline" style={{ color: "var(--room-muted)" }}>
          Pinch or double-tap to zoom
        </span>
        <Button ref={closeRef} variant="ghost" size="icon" className="mz-ib" aria-label="Close zoom" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div ref={areaRef} className="mz-zarea">
        {url && <ZoomableImage key={page} src={url} alt={`Page ${page}${story ? `: ${story}` : ""}`} className="max-h-full max-w-full object-contain" wrapperClassName="absolute inset-0" onZoomChange={setZoomed} />}
        <Button variant="ghost" size="icon" className="mz-zside mz-l" aria-label="Previous page" disabled={page <= 1} onClick={() => go(-1)}>
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" className="mz-zside mz-r" aria-label="Next page" disabled={page >= pageCount} onClick={() => go(1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
