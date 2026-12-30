/**
 * Photo Marketplace — how a photo sits in its card (design "Card Design", approved by the Owner, 29 Dec 2026).
 *
 * Every card of the shop and of My photos has ONE shape, set by an admin (Admin → Marketplace → Card Design). Each photo
 * has a VIEW: fill the card (moved, zoomed 1 to 4 times, straightened -15 to 15 degrees in half steps) or show the whole
 * photo with the space around it filled (a soft copy of the photo, black, white or a colour from the photo).
 *
 * The maths is the drawing's own (card-design.html): the card, turned by the straighten angle, is measured in the photo;
 * the photo is scaled until that turned card fits inside it, times the zoom. `x` and `y` (0 to 1) say where inside the
 * room that is left the card sits. So a card can never show an empty strip, for every shape and every photo.
 *
 * The browser draws it with a CSS transform on the watermarked preview (pictureBox), so no new image file is made.
 * Auto = the part of the photo with the most detail, measured ONCE from a 48 × 48 copy (detailOf) for all seven shapes
 * at the same time (autoPoints) and kept with the photo, so no visitor's browser measures anything.
 * Pure functions only: no DOM here (the browser part is ./cardLook).
 */

export const CARD_SHAPES = [
  { shape: "4/5", label: "Tall 4:5" },
  { shape: "1/1", label: "Square" },
  { shape: "4/3", label: "Wide 4:3" },
  { shape: "3/4", label: "Tall 3:4" },
  { shape: "2/3", label: "Tall 2:3" },
  { shape: "3/2", label: "Photo 3:2" },
  { shape: "16/9", label: "Cinema 16:9" },
] as const;
export type CardShape = (typeof CARD_SHAPES)[number]["shape"];
export const DEFAULT_SHAPE: CardShape = "4/5";
export const isCardShape = (v: unknown): v is CardShape => CARD_SHAPES.some((s) => s.shape === v);
export const asCardShape = (v: unknown): CardShape => (isCardShape(v) ? v : DEFAULT_SHAPE);
/** "4/5" → 0.8 (width ÷ height). */
export function shapeRatio(s: CardShape): number {
  const [a, b] = s.split("/").map(Number);
  return a / b;
}

export type CardBg = "blur" | "dark" | "light" | "tone";
export const CARD_BGS: readonly (readonly [CardBg, string])[] = [["blur", "Soft copy of the photo"], ["dark", "Black"], ["light", "White"], ["tone", "Colour from the photo"]];
/** Which ready view it came from; `own` = moved, zoomed or straightened by hand. */
export type ViewKind = "auto" | "a" | "mid" | "b" | "near" | "whole" | "own";
const KINDS: ViewKind[] = ["auto", "a", "mid", "b", "near", "whole", "own"];

export interface CardView { mode: "fill" | "whole"; x: number; y: number; z: number; r: number; bg: CardBg; k: ViewKind }
/** The first view of every photo: Auto (the middle until Auto was measured). */
export const FIRST: CardView = { mode: "fill", x: 0.5, y: 0.5, z: 1, r: 0, bg: "blur", k: "auto" };
export const Z_MIN = 1, Z_MAX = 4, R_MAX = 15, NEAR_Z = 1.7;

/** Auto for one shape: [x, y] of Auto, [x, y] of Close-up. */
export type AutoPoint = [number, number, number, number];
/** Measured once per photo: Auto of every shape (`s`) and the colour of the photo (`t`, "#rrggbb"). */
export interface CardAuto { s: Partial<Record<CardShape, AutoPoint>>; t?: string }
/** What the database keeps per photo (mp_photos.card_view / card_auto, SQL 20261229_8230). `sold_out`: the shop shows "Sold out" in place of the price (SQL 20261230_8380). */
export interface CardData { view?: CardView | null; auto?: CardAuto | null; sold_out?: boolean }

export interface Dims { w: number; h: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/;

/** A view as the database accepts it (the same rules as mp_card_view_ok), or null. Numbers are put inside their limits. */
export function asView(v: unknown): CardView | null {
  if (!isObj(v)) return null;
  const x = num(v.x), y = num(v.y), z = num(v.z), r = num(v.r);
  if ((v.mode !== "fill" && v.mode !== "whole") || x == null || y == null || z == null || r == null) return null;
  if (!CARD_BGS.some(([b]) => b === v.bg) || !KINDS.includes(v.k as ViewKind)) return null;
  return {
    mode: v.mode, x: round(clamp(x, 0, 1), 4), y: round(clamp(y, 0, 1), 4), z: round(clamp(z, Z_MIN, Z_MAX), 3),
    r: clamp(Math.round(r * 2) / 2, -R_MAX, R_MAX) || 0, bg: v.bg as CardBg, k: v.k as ViewKind,
  };
}

/** Auto as the database accepts it (mp_card_auto_ok), or null. */
export function asAuto(v: unknown): CardAuto | null {
  if (!isObj(v) || !isObj(v.s)) return null;
  const s: CardAuto["s"] = {};
  for (const [k, p] of Object.entries(v.s)) {
    if (isCardShape(k) && Array.isArray(p) && p.length === 4 && p.every((n) => num(n) != null && (n as number) >= 0 && (n as number) <= 1)) s[k] = p as AutoPoint;
  }
  return { s, ...(typeof v.t === "string" && HEX.test(v.t) ? { t: v.t } : {}) };
}

export function asCardData(v: unknown): CardData {
  return isObj(v) ? { view: asView(v.view), auto: asAuto(v.auto), ...(v.sold_out === true ? { sold_out: true } : {}) } : {};
}

/* ── the geometry ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The card is 1 wide and 1/R high. `k` = card units per photo pixel; (cx, cy) = the photo pixel at the card's middle;
 * (mx, my) = half the size of the turned card, in photo pixels.
 */
export function fillSpec(img: Dims, R: number, v: CardView) {
  const a = (v.r * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const W = 1, H = 1 / R;
  const nw = W * c + H * s, nh = W * s + H * c;
  const k = Math.max(nw / img.w, nh / img.h) * v.z;
  const mx = nw / 2 / k, my = nh / 2 / k;
  const rx = Math.max(0, img.w - 2 * mx), ry = Math.max(0, img.h - 2 * my);
  return { a, k, mx, my, rx, ry, cx: mx + rx * v.x, cy: my + ry * v.y };
}

/**
 * Where the picture goes, in % of the card: `left`/`top` of its corner, its `width` (of the card's width) and `height`
 * (of the card's height); then `rotate(deg) translate(tx%, ty%)` with the corner as the turning point.
 */
export interface PicBox { left: number; top: number; width: number; height: number; rotate: number; tx: number; ty: number }
const OVERSCAN = 1.004;

export function pictureBox(img: Dims, R: number, v: CardView): PicBox {
  const p = (n: number) => round(n, 4);
  if (v.mode === "whole") {
    const k = Math.min(1 / img.w, 1 / R / img.h), width = img.w * k * 100, height = img.h * k * R * 100;
    return { left: p((100 - width) / 2), top: p((100 - height) / 2), width: p(width), height: p(height), rotate: 0, tx: 0, ty: 0 };
  }
  // 0.4% larger around the same middle: an edge that only just touches the card can never show as a thin line
  const g = fillSpec(img, R, v), k = g.k * OVERSCAN;
  return { left: 50, top: 50, width: p(img.w * k * 100), height: p(img.h * k * R * 100), rotate: v.r, tx: p((-g.cx / img.w) * 100), ty: p((-g.cy / img.h) * 100) };
}

/** Is every corner of the card on the photo? (Whole photo: the space around is filled, so always yes.) */
export function cardIsFull(img: Dims, R: number, v: CardView, eps = 1e-6): boolean {
  if (v.mode === "whole") return true;
  const g = fillSpec(img, R, v), H = 1 / R, c = Math.cos(-g.a), s = Math.sin(-g.a);
  return [[-0.5, -H / 2], [0.5, -H / 2], [0.5, H / 2], [-0.5, H / 2]].every(([px, py]) => {
    const ix = g.cx + (px * c - py * s) / g.k, iy = g.cy + (px * s + py * c) / g.k;
    return ix >= -eps * img.w && ix <= img.w * (1 + eps) && iy >= -eps * img.h && iy <= img.h * (1 + eps);
  });
}

/** Drag by (dx, dy) screen pixels on a card `width` pixels wide. The photo follows the finger. */
export function moveView(v: CardView, img: Dims, R: number, dx: number, dy: number, width: number): CardView {
  if (v.mode === "whole" || width <= 0) return v;
  const g = fillSpec(img, R, v), c = Math.cos(-g.a), s = Math.sin(-g.a), ux = dx / width, uy = dy / width;
  const ix = (ux * c - uy * s) / g.k, iy = (ux * s + uy * c) / g.k;
  return {
    ...v, k: "own",
    x: g.rx > 0.5 ? round(clamp(v.x - ix / g.rx, 0, 1), 4) : v.x,
    y: g.ry > 0.5 ? round(clamp(v.y - iy / g.ry, 0, 1), 4) : v.y,
  };
}

export function zoomView(v: CardView, f: number): CardView {
  if (v.mode === "whole") return v;
  return { ...v, z: round(clamp(v.z * f, Z_MIN, Z_MAX), 3), k: "own" };
}
export const setZoom = (v: CardView, z: number): CardView => ({ ...v, z: round(clamp(z, Z_MIN, Z_MAX), 3), k: "own" });
export const setTurn = (v: CardView, r: number): CardView => ({ ...v, r: clamp(Math.round(r * 2) / 2, -R_MAX, R_MAX) || 0, k: "own" });

/* ── Auto: the busiest part of the photo ─────────────────────────────────────────────────────────────────────────── */

export const LOOK_N = 48;

/** From an n × n RGBA copy: how much detail each cell has, and the colour of the photo (the drawing's look()). */
export function detailOf(d: ArrayLike<number>, n = LOOK_N): { map: Float64Array; tone: string } {
  const W = new Float64Array(n * n);
  let R = 0, G = 0, B = 0;
  const px = (x: number, y: number) => { const o = (y * n + x) * 4; return [d[o], d[o + 1], d[o + 2]]; };
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      const a = px(x, y), b = px(x + 1, y), e = px(x, y + 1);
      R += a[0]; G += a[1]; B += a[2];
      let w = 0;
      for (let j = 0; j < 3; j++) w += Math.abs(a[j] - b[j]) + Math.abs(a[j] - e[j]);
      const sat = Math.max(...a) - Math.min(...a);
      W[y * n + x] = (w * (1 + sat / 80)) ** 1.3;
    }
  }
  const m = (n - 2) ** 2 * 1.35, h = (v: number) => Math.min(255, Math.floor(v / m)).toString(16).padStart(2, "0");
  return { map: W, tone: `#${h(R)}${h(G)}${h(B)}` };
}

/** The crop that keeps the most detail inside and cuts through the least (the drawing's best()). `ratio` = photo w ÷ h. */
export function bestCrop(W: ArrayLike<number>, ratio: number, R: number, z: number, n = LOOK_N): { x: number; y: number } {
  const fw = Math.min(1, R / ratio) / z, fh = Math.min(1, ratio / R) / z;
  const col = new Float64Array(n), row = new Float64Array(n);
  const scan = (a: Float64Array, len: number) => {
    let top = -1e99, at = 0.5;
    const all = a.reduce((p, c) => p + c, 0) || 1;
    for (let t = 0; t <= 60; t++) {
      const u = t / 60, s = (1 - len) * u * n, e = s + len * n;
      let q = 0;
      for (let j = 0; j < n; j++) {
        if (j >= s && j < e) q += a[j];
        if ((s > 1 && Math.abs(j - s) < 2) || (e < n - 1 && Math.abs(j - e) < 2)) q -= a[j] * 1.4;
      }
      q -= all * (z > 1 ? 0.9 : 0.12) * Math.abs(u - 0.5);
      if (q > top) { top = q; at = u; }
    }
    return at;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) col[x] += W[y * n + x];
  const ox = fw < 0.999 ? scan(col, fw) : 0.5;
  const a = (1 - fw) * ox * n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (x >= a && x < a + fw * n) row[y] += W[y * n + x];
  const oy = fh < 0.999 ? scan(row, fh) : 0.5;
  return { x: ox, y: oy };
}

/** Auto and Close-up of every shape, measured once: what is kept with the photo. */
export function autoOf(W: ArrayLike<number>, ratio: number, tone?: string, n = LOOK_N): CardAuto {
  const s: CardAuto["s"] = {};
  for (const { shape } of CARD_SHAPES) {
    const R = shapeRatio(shape), a = bestCrop(W, ratio, R, 1, n), b = bestCrop(W, ratio, R, NEAR_Z, n);
    s[shape] = [round(a.x, 3), round(a.y, 3), round(b.x, 3), round(b.y, 3)];
  }
  return { s, ...(tone && HEX.test(tone) ? { t: tone } : {}) };
}

/* ── what a card shows ───────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The view to draw for a shape. No saved view = Auto. Auto and Close-up follow the admin's shape: their place is read
 * from the measured points of that shape (the middle while nothing was measured).
 */
export function resolveView(card: CardData | null | undefined, shape: CardShape): CardView {
  const v = card?.view ?? FIRST, pt = card?.auto?.s?.[shape] ?? null;
  if (v.mode !== "fill" || (v.k !== "auto" && v.k !== "near")) return v;
  const near = v.k === "near";
  return { ...v, x: pt ? pt[near ? 2 : 0] : 0.5, y: pt ? pt[near ? 3 : 1] : 0.5 };
}

/** The colour around a whole photo. */
export function backColour(v: CardView, card: CardData | null | undefined): string | null {
  if (v.mode !== "whole" || v.bg === "blur") return null;
  return v.bg === "dark" ? "#0b0b0d" : v.bg === "light" ? "#ffffff" : card?.auto?.t ?? "#444444";
}

/** The six ready views of the drawing, for this photo in this shape. */
export function readyViews(img: Dims, shape: CardShape, card: CardData | null | undefined, bg: CardBg = "blur"): [ViewKind, string, CardView][] {
  const tall = img.w / img.h < shapeRatio(shape);
  const at = (k: ViewKind, more: Partial<CardView> = {}): CardView => resolveView({ ...card, view: { ...FIRST, ...more, k } }, shape);
  return [
    ["auto", "Auto", at("auto")],
    ["a", tall ? "Top" : "Left", at("a", { x: 0, y: 0 })],
    ["mid", "Middle", at("mid")],
    ["b", tall ? "Bottom" : "Right", at("b", { x: 1, y: 1 })],
    ["near", "Close-up", at("near", { z: NEAR_Z })],
    ["whole", "Whole photo", at("whole", { mode: "whole", bg })],
  ];
}

/**
 * The view a new photo starts with: the photographer's remembered kind of view ("use this kind of view for my next
 * photos too"), else Auto. A ready view keeps its kind, so Auto and Close-up are this photo's own.
 */
export function viewForNew(usual: CardView | null | undefined): CardView {
  return usual ? { ...usual } : { ...FIRST };
}

export const sameView = (a: CardView, b: CardView) => (Object.keys(FIRST) as (keyof CardView)[]).every((k) => a[k] === b[k]);
