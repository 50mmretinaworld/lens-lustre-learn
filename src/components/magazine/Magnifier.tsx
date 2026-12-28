/**
 * MAGNIFIER (plan v3.3 §4.6; Owner-approved preview): a round lens follows the mouse (or finger, held above it)
 * and shows that part of the page larger and sharp (the 2048 copy). Strengths 1×, 1.5×, 2×, 2.5× — 2.5× at
 * first, the last choice remembered; + / − step through them; M or Esc turns it off (keys: the reader).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deviceStore, readPref, writePref } from "@/lib/magazine/reader/readingState";

export const MAG_LEVELS = [1, 1.5, 2, 2.5] as const;
const isLevel = (v: unknown): v is number => typeof v === "number" && (MAG_LEVELS as readonly number[]).includes(v);

export function readMagLevel(): number {
  return readPref(deviceStore(), "mag.k", 2.5, isLevel);
}

export function stepMagLevel(k: number, d: 1 | -1): number {
  const i = (MAG_LEVELS as readonly number[]).indexOf(k);
  const j = Math.max(0, Math.min(MAG_LEVELS.length - 1, (i < 0 ? MAG_LEVELS.length - 1 : i) + d));
  return MAG_LEVELS[j];
}

export default function Magnifier({
  level,
  onLevel,
  onOff,
  sharpUrl,
  onScroll,
}: {
  level: number;
  onLevel(k: number): void;
  onOff(): void;
  /** The sharpest picture of a page (1-based). */
  sharpUrl(page: number): string | null;
  /** Wheel over the lens in Scroll view keeps scrolling the pages. */
  onScroll?(dy: number): void;
}) {
  const lensRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const tagRef = useRef<HTMLSpanElement>(null);
  const lastRef = useRef<{ x: number; y: number; touch: boolean } | null>(null);
  const pageRef = useRef(-1);
  const [shown, setShown] = useState(false);
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => writePref(deviceStore(), "mag.k", level), [level]);

  const move = useCallback(
    (x: number, y: number, touch: boolean) => {
      lastRef.current = { x, y, touch };
      const lens = lensRef.current;
      const img = imgRef.current;
      if (!lens || !img) return;
      const el = document
        .elementsFromPoint(x, y)
        .find((e) => e instanceof HTMLElement && e.dataset.page != null && (e.classList.contains("mz-page") || e.classList.contains("mz-sp"))) as HTMLElement | undefined;
      if (!el) {
        setShown(false);
        return;
      }
      const r = el.getBoundingClientRect();
      const p = Number(el.dataset.page);
      if (pageRef.current !== p) {
        pageRef.current = p;
        img.src = sharpUrl(p) ?? "";
      }
      const k = levelRef.current;
      const L = lens.offsetWidth || 240;
      const above = touch ? L / 2 + 60 : 0;
      img.style.width = `${r.width * k}px`;
      img.style.height = `${r.height * k}px`;
      img.style.transform = `translate(${L / 2 - (x - r.left) * k}px, ${L / 2 - (y - r.top) * k}px)`;
      lens.style.left = `${x - L / 2}px`;
      lens.style.top = `${y - L / 2 - above}px`;
      if (tagRef.current) tagRef.current.textContent = `${k}× · page ${p}`;
      setShown(true);
    },
    [sharpUrl],
  );

  // A new strength redraws the lens where it is.
  useEffect(() => {
    const l = lastRef.current;
    if (l) move(l.x, l.y, l.touch);
  }, [level, move]);

  return (
    <>
      <div
        className="mz-magcap"
        aria-hidden="true"
        data-testid="magazine-magnifier"
        onPointerMove={(e) => move(e.clientX, e.clientY, e.pointerType === "touch")}
        onPointerDown={(e) => move(e.clientX, e.clientY, e.pointerType === "touch")}
        onPointerLeave={() => setShown(false)}
        onPointerUp={(e) => e.pointerType === "touch" && setShown(false)}
        onWheel={(e) => {
          if (e.ctrlKey || e.shiftKey) onLevel(stepMagLevel(levelRef.current, e.deltaY < 0 ? 1 : -1));
          else onScroll?.(e.deltaY);
        }}
      />
      <div ref={lensRef} className="mz-lens" style={{ display: shown ? "block" : "none" }} aria-hidden="true">
        <img ref={imgRef} alt="" />
        <span ref={tagRef} className="mz-lk" />
      </div>
      <div className="mz-magbar" role="group" aria-label="Magnifier strength">
        <span>Magnifier</span>
        <div className="mz-seg">
          {MAG_LEVELS.map((k) => (
            <Button key={k} variant="ghost" aria-pressed={k === level} aria-label={`Magnify ${k} times`} onClick={() => onLevel(k)}>
              {k}×
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="icon" className="mz-ib" aria-label="Turn magnifier off" onClick={onOff}>
          <X />
        </Button>
      </div>
    </>
  );
}
