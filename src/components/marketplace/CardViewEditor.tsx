/**
 * Choose how your photo looks on its card (Card Design, approved by the Owner, 29 Dec 2026; drawing card-design.html).
 * Drag (mouse or finger), pinch, scroll wheel, + and - zoom, arrow keys move; zoom and straighten sliders; six ready
 * views; the space around a whole photo; Undo, Redo, Start again; guide lines; "use this kind of view for my next photos
 * too"; Save this view; Use for all my photos. The picture is the same CardPicture every card uses, so what is seen here
 * is what the cards show. The maths (never an empty strip) is lib/marketplace/cardView.ts.
 */
import "@/styles/mp-B.css";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { CardPicture } from "@/components/marketplace/CardPicture";
import { toast } from "@/hooks/core/use-toast";
import { marketErrorText } from "@/lib/marketplace/api";
import {
  CARD_BGS, moveView, readyViews, setTurn, setZoom, shapeRatio, zoomView, type CardBg, type CardData, type CardShape, type CardView, type Dims,
} from "@/lib/marketplace/cardView";
import { cn } from "@/lib/utils";

export interface EditorProgress { title: string; pct: number | null; text: string }

export interface CardViewEditorProps {
  src: string;
  dims: Dims;
  card: CardData;
  shape: CardShape;
  /** The view it opens with. */
  start: CardView;
  /** The tick "use this kind of view for my next photos too". */
  usual: boolean;
  progress: EditorProgress;
  onChange?: (v: CardView) => void;
  onUsual?: (u: boolean) => void;
  onSave: (v: CardView, usual: boolean) => Promise<void> | void;
  onSaveAll: (v: CardView, usual: boolean) => Promise<void> | void;
}

const STEPS = 60, KEY_STEP = 12, KEY_ZOOM = 1.08;

export function CardViewEditor({ src, dims, card, shape, start, usual: usualStart, progress, onChange, onUsual, onSave, onSaveAll }: CardViewEditorProps) {
  const [draft, setDraft] = useState<CardView>(start);
  const cur = useRef(draft);
  const hist = useRef<CardView[]>([]);
  const fut = useRef<CardView[]>([]);
  const [, setSteps] = useState(0);
  const [lines, setLines] = useState(false);
  const [usual, setUsual] = useState(usualStart);
  const [busy, setBusy] = useState<"" | "save" | "all">("");
  const frame = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, [number, number]>());
  const gap = useRef(0);
  const slide = useRef({ id: "", t: 0 });
  const wheelAt = useRef(0);
  const R = shapeRatio(shape);

  const show = (v: CardView) => { cur.current = v; setDraft(v); onChange?.(v); };
  const push = () => { hist.current = [...hist.current.slice(1 - STEPS), cur.current]; fut.current = []; setSteps((n) => n + 1); };
  const change = (v: CardView) => { push(); show(v); };
  const width = () => frame.current?.clientWidth ?? 0;
  const move = (dx: number, dy: number) => show(moveView(cur.current, dims, R, dx, dy, width()));
  const zoom = (f: number) => { if (cur.current.mode === "fill") show(zoomView(cur.current, f)); };

  // the scroll wheel zooms the photo, not the page (a listener that may stop the page from scrolling)
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (cur.current.mode === "whole") return;
      e.preventDefault();
      if (Date.now() - wheelAt.current > 500) push();
      wheelAt.current = Date.now();
      zoom(Math.exp(-e.deltaY / 600));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  const views = readyViews(dims, shape, card, draft.bg);
  const whole = draft.mode === "whole";
  /** A slider's moves count as one step until it rests. */
  const slid = (id: string, v: CardView) => {
    if (slide.current.id !== id || Date.now() - slide.current.t > 800) push();
    slide.current = { id, t: Date.now() };
    show(v);
  };
  const run = async (what: "save" | "all") => {
    setBusy(what);
    try {
      await (what === "save" ? onSave : onSaveAll)(cur.current, usual);
      toast({ title: what === "save" ? "View saved" : "All your cards use this view" });
    } catch (e) {
      toast({ title: "Not saved", description: marketErrorText(e), variant: "destructive" });
    } finally { setBusy(""); }
  };

  return (
    <section className="mpc-studio" aria-label="Set the card view">
      <div className="mpc-sw">
        <div className="mpc-stage">
          <div ref={frame} className={cn("mpc-frame", lines && "grid")} style={{ ["--mpc-r" as string]: R }} tabIndex={0} role="img"
            aria-label="Card view. Drag to move the photo, or use the arrow keys. Plus and minus change the size."
            onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); if (!pts.current.size) push(); pts.current.set(e.pointerId, [e.clientX, e.clientY]); gap.current = 0; }}
            onPointerMove={(e) => {
              const o = pts.current.get(e.pointerId);
              if (!o) return;
              const n: [number, number] = [e.clientX, e.clientY];
              pts.current.set(e.pointerId, n);
              if (pts.current.size === 1) { move(n[0] - o[0], n[1] - o[1]); return; }
              const [a, b] = [...pts.current.values()], g = Math.hypot(a[0] - b[0], a[1] - b[1]);
              if (gap.current) zoom(g / gap.current);
              gap.current = g;
            }}
            onPointerUp={(e) => { pts.current.delete(e.pointerId); gap.current = 0; }}
            onPointerCancel={(e) => { pts.current.delete(e.pointerId); gap.current = 0; }}
            onKeyDown={(e) => {
              const m = ({ ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, KEY_STEP], ArrowDown: [0, -KEY_STEP] } as Record<string, [number, number]>)[e.key];
              if (m) { e.preventDefault(); push(); move(...m); }
              else if (e.key === "+" || e.key === "=") { e.preventDefault(); push(); zoom(KEY_ZOOM); }
              else if (e.key === "-") { e.preventDefault(); push(); zoom(1 / KEY_ZOOM); }
            }}>
            <CardPicture fit eager src={src} dims={dims} card={card} view={draft} shape={shape} alt="" />
          </div>
          <p className="mpc-hint">{whole ? "The whole photo shows. The space around it is filled." : "Drag the photo to move it. Pinch or scroll to zoom."}</p>
          <div className="mpc-bar">
            <button type="button" disabled={!hist.current.length} onClick={() => { const v = hist.current.pop(); if (v) { fut.current.push(cur.current); show(v); setSteps((n) => n + 1); } }}>Undo</button>
            <button type="button" disabled={!fut.current.length} onClick={() => { const v = fut.current.pop(); if (v) { hist.current.push(cur.current); show(v); setSteps((n) => n + 1); } }}>Redo</button>
            <button type="button" onClick={() => change(views[0][2])}>Start again</button>
          </div>
        </div>

        <div className="mpc-ctl">
          <div className="mpc-up">
            <b>{progress.title}</b>
            {progress.pct != null && <div className="mpc-track"><i style={{ width: `${progress.pct}%` }} /></div>}
            <span>{progress.text}</span>
          </div>
          <fieldset>
            <legend>Pick a view</legend>
            <div className="mpc-quick">
              {views.map(([k, label, v]) => (
                <button key={k} type="button" aria-pressed={draft.k === k} onClick={() => change(v)}>
                  <CardPicture eager src={src} dims={dims} card={card} view={v} shape={shape} alt="" />{label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset hidden={whole}>
            <legend>Adjust it</legend>
            <label className="mpc-slide">Zoom<input type="range" min={100} max={400} step={1} value={Math.round(draft.z * 100)} onChange={(e) => slid("zoom", setZoom(cur.current, Number(e.target.value) / 100))} /><output>{draft.z.toFixed(1)}×</output></label>
            <label className="mpc-slide">Straighten<input type="range" min={-15} max={15} step={0.5} value={draft.r} onChange={(e) => slid("turn", setTurn(cur.current, Number(e.target.value)))} /><output>{draft.r}°</output></label>
          </fieldset>
          <fieldset hidden={!whole}>
            <legend>Around the whole photo</legend>
            <div className="mpc-seg">
              {CARD_BGS.map(([b, label]) => <button key={b} type="button" aria-pressed={draft.bg === b} onClick={() => change({ ...cur.current, bg: b as CardBg })}>{label}</button>)}
            </div>
          </fieldset>
          <div>
            <label className="mpc-tick"><input type="checkbox" checked={lines} onChange={(e) => setLines(e.target.checked)} />Show guide lines</label>
            <label className="mpc-tick"><input type="checkbox" checked={usual} onChange={(e) => { setUsual(e.target.checked); onUsual?.(e.target.checked); }} />Use this kind of view for my next photos too</label>
          </div>
          <div className="mpc-bar start">
            <button type="button" className="go" disabled={!!busy} onClick={() => void run("save")}>{busy === "save" && <Loader2 size={16} className="animate-spin" aria-hidden />}Save this view</button>
            <button type="button" disabled={!!busy} onClick={() => void run("all")}>{busy === "all" && <Loader2 size={16} className="animate-spin" aria-hidden />}Use for all my photos</button>
          </div>
          <p className="mpc-note">Only the card changes. The photo page still shows the whole photo, and buyers get the full original file.</p>
        </div>
      </div>
    </section>
  );
}
