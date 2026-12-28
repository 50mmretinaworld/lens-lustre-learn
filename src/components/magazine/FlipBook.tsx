/**
 * THE BOOK — Book view (two facing pages) and Single page view, with a real page turn (page-flip 2.0.7).
 *
 * Plan v3.3 §4.3 + §4.8 (Owner test on his Android phone, 1 Dec 2026):
 *  · Swipe ANYWHERE with one finger turns the page (left = next, right = previous) and the page follows the
 *    finger with the curl. page-flip's own touch handling only folds from where the finger lands (the corners),
 *    so its mouse/touch handlers are off and this component drives the fold itself: once a drag is clearly
 *    sideways, the fold starts at the outer edge of the page on the side the finger is moving from.
 *  · Pinch zooms the page like a photo, one finger then drags it around, double-tap zooms in and out. Pinching
 *    never turns the page.
 *  · Tap the outer part of a page to turn it; tap the middle to show the bars. Mouse: drag anywhere, hover a
 *    corner to see it lift. Keys are handled by the reader.
 *  · The book is sized by the reader from the visible screen (lib/magazine/reader/fit) and laid out again on
 *    every resize and turn of the phone.
 *
 * page-flip facts: `destroy()` removes the element it was given, so it gets its own element inside ours (React
 * keeps its node); it sets an inline min-width (minWidth × 2) on that element, reset to 0 after start; portrait
 * (one page) is chosen when the element is narrower than 2 × minWidth.
 * Only pages near the open one load their picture; big screens and zoom get the sharpest copy.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { PageFlip, type PagePoint, type PageRect } from "page-flip/dist/js/page-flip.module.js";
import type { Slot } from "@/lib/magazine/reader/spreads";
import { pickPageSize, type BookFit } from "@/lib/magazine/reader/fit";
import {
  clampPan,
  doubleTapZoom,
  dragIntent,
  isDoubleTap,
  isZoomed,
  NO_ZOOM,
  settle,
  swipeTurn,
  zoomAround,
  DOUBLE_TAP_MS,
  type Zoom,
} from "@/lib/magazine/reader/gestures";

export interface FlipBookHandle {
  next(): void;
  prev(): void;
  /** Show a slot; `animate` turns the page there. */
  turnTo(slot: number, animate?: boolean): void;
  resetZoom(): void;
}

export interface FlipBookProps {
  slots: Slot[];
  /** Picture address for a page (1-based) at a size; null = none. */
  pageUrl(page: number, size: "l" | "m"): string | null;
  /** Page pixel size (only the shape matters). */
  pageW: number;
  pageH: number;
  fit: BookFit;
  startSlot: number;
  showFold: boolean;
  reduceMotion: boolean;
  /** After every turn (also turnTo without animation). */
  onSlot(slot: number): void;
  /** The page-turn engine failed: the reader falls back to Scroll view. */
  onFailed(): void;
  /** A tap that is not a page turn (shows / hides the bars). */
  onTap(pointerType: string): void;
}

/** Slots around the open one whose pictures are loaded. */
const NEAR_BEFORE = 2;
const NEAR_AFTER = 4;

const FlipBook = forwardRef<FlipBookHandle, FlipBookProps>(function FlipBook(props, ref) {
  const { slots, fit, startSlot, showFold, reduceMotion } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const bookRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const pfRef = useRef<PageFlip | null>(null);
  const blockRef = useRef<HTMLDivElement | null>(null);
  const imgsRef = useRef<(HTMLImageElement | null)[]>([]);
  const loadedRef = useRef<("l" | "m" | null)[]>([]);
  const slotRef = useRef(startSlot);
  const zoomRef = useRef<Zoom>(NO_ZOOM);
  const fitRef = useRef(fit);
  fitRef.current = fit;
  const cb = useRef(props);
  cb.current = props;

  /* ---------- pictures: only near the open page; sharp copy when big or zoomed ---------- */
  const loadNear = useCallback((slot: number) => {
    const f = fitRef.current;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const base = pickPageSize(f.pageW, dpr, cb.current.pageW, cb.current.pageH);
    const zoomed = zoomRef.current.scale > 1.4;
    const ss = cb.current.slots;
    for (let k = Math.max(0, slot - NEAR_BEFORE); k <= Math.min(ss.length - 1, slot + NEAR_AFTER); k++) {
      const p = ss[k];
      const img = imgsRef.current[k];
      if (p === null || !img) continue;
      const want: "l" | "m" = zoomed && Math.abs(k - slot) <= 1 ? "l" : base;
      const have = loadedRef.current[k];
      if (have === want || have === "l") continue;
      const url = cb.current.pageUrl(p, want);
      if (url) {
        img.src = url;
        loadedRef.current[k] = want;
      }
    }
  }, []);

  const applyZoom = useCallback(
    (z: Zoom) => {
      zoomRef.current = z;
      const el = bookRef.current;
      if (el) el.style.transform = isZoomed(z) ? `translate(${z.x}px, ${z.y}px) scale(${z.scale})` : "";
      if (z.scale > 1.4) loadNear(slotRef.current);
    },
    [loadNear],
  );

  /* ---------- the engine: (re)built when the slots or one-page/two-page changes ---------- */
  const two = fit.two;
  useEffect(() => {
    const host = hostRef.current;
    if (!host || slots.length === 0) return;
    const block = document.createElement("div");
    block.style.width = `${fitRef.current.bookW}px`;
    block.style.height = `${fitRef.current.bookH}px`;
    host.appendChild(block);
    blockRef.current = block;
    imgsRef.current = [];
    loadedRef.current = [];
    const els = slots.map((p, i) => {
      const d = document.createElement("div");
      d.className = p === null ? "mz-page mz-blank" : "mz-page";
      d.dataset.density = i === 0 || i === slots.length - 1 ? "hard" : "soft";
      if (p !== null) {
        d.dataset.page = String(p);
        const img = document.createElement("img");
        img.alt = `Page ${p}`;
        img.decoding = "async";
        img.draggable = false;
        d.appendChild(img);
        imgsRef.current[i] = img;
      } else {
        d.setAttribute("aria-label", "Blank page");
        imgsRef.current[i] = null;
      }
      return d;
    });
    let pf: PageFlip | null = null;
    try {
      pf = new PageFlip(block, {
        width: Math.max(1, cb.current.pageW),
        height: Math.max(1, cb.current.pageH),
        size: "stretch",
        // Two pages only when the block is at least 2 × minWidth wide; Single page = a huge minWidth.
        minWidth: two ? 40 : 100000,
        maxWidth: 100000,
        minHeight: 40,
        maxHeight: 100000,
        showCover: true,
        usePortrait: true,
        autoSize: false,
        mobileScrollSupport: false,
        drawShadow: true,
        maxShadowOpacity: 0.5,
        flippingTime: reduceMotion ? 1 : 800,
        startPage: Math.max(0, Math.min(slots.length - 1, slotRef.current)),
        clickEventForward: false,
        useMouseEvents: false,
        showPageCorners: true,
        disableFlipByClick: true,
        swipeDistance: 30,
      });
      // The UI is built inside loadFromHTML; it sets an inline min-width = minWidth (× 2) on our element — reset it
      // after, or the block becomes 100000 px wide in Single page view.
      pf.loadFromHTML(els);
      block.style.minWidth = "0px";
      block.style.minHeight = "0px";
      pf.update();
      pf.on("flip", (e) => {
        slotRef.current = Number(e.data) || 0;
        loadNear(slotRef.current);
        cb.current.onSlot(slotRef.current);
      });
      pfRef.current = pf;
      loadNear(slotRef.current);
      cb.current.onSlot(slotRef.current);
    } catch {
      try {
        pf?.destroy();
      } catch {
        /* gone */
      }
      block.remove();
      pfRef.current = null;
      cb.current.onFailed();
      return;
    }
    return () => {
      pfRef.current = null;
      try {
        pf?.destroy();
      } catch {
        block.remove();
      }
      blockRef.current = null;
    };
  }, [slots, two, reduceMotion, loadNear]);

  /* ---------- size changes (resize, rotation, browser bars): same engine, new size ---------- */
  useEffect(() => {
    const block = blockRef.current;
    const pf = pfRef.current;
    if (!block || !pf) return;
    block.style.width = `${fit.bookW}px`;
    block.style.height = `${fit.bookH}px`;
    applyZoom(NO_ZOOM);
    try {
      pf.update();
    } catch {
      /* next layout fixes it */
    }
    loadNear(slotRef.current);
  }, [fit.bookW, fit.bookH, applyZoom, loadNear]);

  useImperativeHandle(
    ref,
    () => ({
      next: () => {
        applyZoom(NO_ZOOM);
        pfRef.current?.flipNext("bottom");
      },
      prev: () => {
        applyZoom(NO_ZOOM);
        pfRef.current?.flipPrev("bottom");
      },
      turnTo: (slot: number, animate = false) => {
        const pf = pfRef.current;
        if (!pf) return;
        applyZoom(NO_ZOOM);
        const s = Math.max(0, Math.min(cb.current.slots.length - 1, slot));
        if (animate) pf.flip(s, "bottom");
        else {
          pf.turnToPage(s);
          slotRef.current = s;
          loadNear(s);
          cb.current.onSlot(s);
        }
      },
      resetZoom: () => applyZoom(NO_ZOOM),
    }),
    [applyZoom, loadNear],
  );

  /* ---------- gestures: swipe anywhere, pinch, double-tap, tap the edge ---------- */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    type P = { x: number; y: number };
    const pts = new Map<number, P>();
    let mode: "idle" | "pending" | "turn" | "pan" | "pinch" = "idle";
    let start = { x: 0, y: 0, t: 0 };
    let turnStart: PagePoint | null = null;
    let turnDir: "next" | "prev" | null = null;
    let z0: Zoom = NO_ZOOM;
    let pinch0 = { d: 1, mx: 0, my: 0 };
    let lastTap: { t: number; x: number; y: number } | null = null;
    let tapTimer = 0;

    const blockRect = () => blockRef.current?.getBoundingClientRect() ?? null;
    /** Centre of the (unzoomed) book on screen. */
    const bookCentre = () => {
      const s = stage.getBoundingClientRect();
      const f = fitRef.current;
      return { x: s.left + f.left + f.bookW / 2, y: s.top + f.top + f.bookH / 2 };
    };
    const bounds = (): PageRect | null => {
      try {
        return pfRef.current?.getBoundsRect() ?? null;
      } catch {
        return null;
      }
    };
    const portrait = () => {
      try {
        return pfRef.current?.getOrientation() === "portrait";
      } catch {
        return true;
      }
    };
    /** Visible pages' left/right edge on screen (book coordinates → screen). */
    const visibleEdges = () => {
      const br = blockRect();
      const b = bounds();
      if (!br || !b) return null;
      const left = br.left + b.left + (portrait() ? b.pageWidth : 0);
      return { left, right: br.left + b.left + b.width, top: br.top + b.top, bottom: br.top + b.top + b.height };
    };

    const beginTurn = (dir: "next" | "prev", fingerY: number) => {
      const pf = pfRef.current;
      const br = blockRect();
      const b = bounds();
      if (!pf || !br || !b) return false;
      const y = Math.min(b.top + b.height - 2, Math.max(b.top + 2, fingerY - br.top));
      const x = dir === "next" ? b.left + b.width - 2 : b.left + (portrait() ? b.pageWidth : 0) + 2;
      turnStart = { x, y };
      turnDir = dir;
      try {
        pf.startUserTouch(turnStart);
      } catch {
        return false;
      }
      return true;
    };
    const moveTurn = (dx: number, dy: number) => {
      if (!turnStart) return;
      try {
        pfRef.current?.userMove({ x: turnStart.x + dx, y: turnStart.y + dy * 0.25 }, true);
      } catch {
        /* engine busy */
      }
    };
    const endTurn = (dx: number, dy: number, ms: number) => {
      const pf = pfRef.current;
      if (!pf || !turnStart) return;
      const b = bounds();
      const decision = swipeTurn(dx, dy, ms, fitRef.current.pageW);
      try {
        if (decision === turnDir && b) {
          // Carry the page past the spine so the engine completes the turn.
          const far = turnStart.x + (turnDir === "next" ? -2 : 2) * b.width;
          pf.userMove({ x: far, y: turnStart.y }, true);
          pf.userStop({ x: far, y: turnStart.y });
        } else {
          pf.userMove({ x: turnStart.x + (turnDir === "next" ? -6 : 6), y: turnStart.y }, true);
          pf.userStop(turnStart);
        }
      } catch {
        /* engine busy */
      }
      turnStart = null;
      turnDir = null;
    };

    const tapAt = (x: number, y: number, kind: string) => {
      const e = visibleEdges();
      if (!e || isZoomed(zoomRef.current) || x < e.left || x > e.right || y < e.top || y > e.bottom) {
        cb.current.onTap(kind);
        return;
      }
      const w = e.right - e.left;
      const corner = y > (e.top + e.bottom) / 2 ? "bottom" : "top";
      if (x < e.left + w * 0.3) pfRef.current?.flipPrev(corner);
      else if (x > e.right - w * 0.3) pfRef.current?.flipNext(corner);
      else cb.current.onTap(kind);
    };

    const onDown = (ev: PointerEvent) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      try {
        stage.setPointerCapture(ev.pointerId);
      } catch {
        /* fine */
      }
      if (pts.size === 1) {
        mode = isZoomed(zoomRef.current) ? "pan" : "pending";
        start = { x: ev.clientX, y: ev.clientY, t: ev.timeStamp };
        z0 = zoomRef.current;
      } else if (pts.size === 2) {
        // A second finger: pinch. A fold in progress falls back first — pinching never turns the page.
        if (mode === "turn" && turnStart) {
          try {
            pfRef.current?.userMove({ x: turnStart.x + (turnDir === "next" ? -6 : 6), y: turnStart.y }, true);
            pfRef.current?.userStop(turnStart);
          } catch {
            /* fine */
          }
          turnStart = null;
          turnDir = null;
        }
        window.clearTimeout(tapTimer);
        const [a, b] = [...pts.values()];
        pinch0 = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        z0 = zoomRef.current;
        mode = "pinch";
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (!pts.has(ev.pointerId)) {
        // Mouse hovering: let a corner lift, like a real book.
        if (ev.pointerType === "mouse" && ev.buttons === 0 && !isZoomed(zoomRef.current)) {
          const br = blockRect();
          if (br) {
            try {
              pfRef.current?.userMove({ x: ev.clientX - br.left, y: ev.clientY - br.top }, false);
            } catch {
              /* fine */
            }
          }
        }
        return;
      }
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      const f = fitRef.current;
      if (mode === "pinch" && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const c = bookCentre();
        const z = zoomAround(z0, z0.scale * (d / pinch0.d), pinch0.mx - c.x, pinch0.my - c.y, f.bookW, f.bookH);
        applyZoom(clampPan({ ...z, x: z.x + (mx - pinch0.mx), y: z.y + (my - pinch0.my) }, f.bookW, f.bookH));
        return;
      }
      if (mode === "pan") {
        applyZoom(clampPan({ ...z0, x: z0.x + dx, y: z0.y + dy }, f.bookW, f.bookH));
        return;
      }
      if (mode === "pending") {
        const intent = dragIntent(dx, dy);
        if (intent === "horizontal") {
          mode = beginTurn(dx < 0 ? "next" : "prev", start.y) ? "turn" : "idle";
          window.clearTimeout(tapTimer);
        } else if (intent === "vertical") mode = "idle";
      }
      if (mode === "turn") moveTurn(dx, dy);
    };

    const onUp = (ev: PointerEvent) => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      const ms = ev.timeStamp - start.t;
      const f = fitRef.current;
      if (mode === "pinch") {
        if (pts.size === 1) {
          // One finger stays: it drags the zoomed page from here.
          const [p] = [...pts.values()];
          start = { x: p.x, y: p.y, t: ev.timeStamp };
          z0 = settle(zoomRef.current);
          applyZoom(z0);
          mode = isZoomed(z0) ? "pan" : "idle";
        } else {
          applyZoom(settle(zoomRef.current));
          mode = "idle";
        }
        return;
      }
      if (pts.size > 0) return;
      if (mode === "turn") endTurn(dx, dy, ms);
      else if ((mode === "pending" || mode === "pan") && Math.hypot(dx, dy) < 10 && ms < 500 && ev.type === "pointerup") {
        // A tap: double-tap zooms in / back out; a single tap turns at the edge or shows the bars.
        const now = ev.timeStamp;
        if (isDoubleTap(lastTap, now, ev.clientX, ev.clientY)) {
          window.clearTimeout(tapTimer);
          lastTap = null;
          const c = bookCentre();
          applyZoom(doubleTapZoom(zoomRef.current, ev.clientX - c.x, ev.clientY - c.y, f.bookW, f.bookH));
        } else {
          lastTap = { t: now, x: ev.clientX, y: ev.clientY };
          const x = ev.clientX;
          const y = ev.clientY;
          const kind = ev.pointerType;
          tapTimer = window.setTimeout(() => tapAt(x, y, kind), DOUBLE_TAP_MS);
        }
      }
      mode = "idle";
    };

    const onWheel = (ev: WheelEvent) => {
      // Trackpad pinch and Ctrl + wheel zoom the page around the pointer.
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      const f = fitRef.current;
      const c = bookCentre();
      applyZoom(settle(zoomAround(zoomRef.current, zoomRef.current.scale * Math.exp(-ev.deltaY * 0.01), ev.clientX - c.x, ev.clientY - c.y, f.bookW, f.bookH)));
    };

    stage.addEventListener("pointerdown", onDown);
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerup", onUp);
    stage.addEventListener("pointercancel", onUp);
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.clearTimeout(tapTimer);
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerup", onUp);
      stage.removeEventListener("pointercancel", onUp);
      stage.removeEventListener("wheel", onWheel);
    };
  }, [applyZoom]);

  return (
    <div ref={stageRef} className="mz-stage" data-testid="magazine-book">
      <div
        ref={bookRef}
        className="mz-book"
        style={{ left: fit.left, top: fit.top, width: fit.bookW, height: fit.bookH }}
      >
        <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
        {showFold && <div className="mz-fold" aria-hidden="true" />}
      </div>
    </div>
  );
});

export default FlipBook;
