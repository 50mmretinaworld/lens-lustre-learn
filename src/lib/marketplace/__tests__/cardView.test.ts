import { describe, expect, it } from "vitest";
import {
  asAuto, asView, autoOf, bestCrop, CARD_SHAPES, cardIsFull, detailOf, FIRST, moveView, pictureBox, readyViews, resolveView,
  setTurn, setZoom, shapeRatio, viewForNew, zoomView, type CardView, type Dims, type PicBox,
} from "../cardView";

const RATIOS = [0.25, 0.5, 2 / 3, 0.8, 1, 1.25, 1.5, 16 / 9, 2.4, 4];
const photo = (r: number): Dims => (r >= 1 ? { w: 1200, h: Math.round(1200 / r) } : { w: Math.round(1200 * r), h: 1200 });

/**
 * Independent of fillSpec: put the picture where the browser puts it (left/top %, width/height %, then
 * rotate + translate around its corner) and look whether each corner of the card lands on the picture.
 */
function boxCoversCard(b: PicBox, R: number): boolean {
  const H = 1 / R, we = b.width / 100, he = (b.height / 100) * H, ox = b.left / 100, oy = (b.top / 100) * H;
  const a = (b.rotate * Math.PI) / 180, c = Math.cos(-a), s = Math.sin(-a), tx = (b.tx / 100) * we, ty = (b.ty / 100) * he;
  return [[0, 0], [1, 0], [1, H], [0, H]].every(([px, py]) => {
    const dx = px - ox, dy = py - oy;
    const ex = dx * c - dy * s - tx, ey = dx * s + dy * c - ty;
    return ex >= -1e-6 && ex <= we + 1e-6 && ey >= -1e-6 && ey <= he + 1e-6;
  });
}

describe("card view: never an empty strip", () => {
  it("every shape, every photo shape, every place, zoom and angle fills the card", () => {
    let n = 0;
    for (const { shape } of CARD_SHAPES) {
      const R = shapeRatio(shape);
      for (const ratio of RATIOS) {
        const img = photo(ratio);
        for (const x of [0, 0.25, 0.5, 1]) for (const y of [0, 0.5, 1]) for (const z of [1, 1.5, 4]) for (const r of [-15, -7.5, -0.5, 0, 3, 15]) {
          const v: CardView = { ...FIRST, x, y, z, r, k: "own" };
          expect(cardIsFull(img, R, v), `${shape} ${ratio} ${x},${y} z${z} r${r}`).toBe(true);
          expect(boxCoversCard(pictureBox(img, R, v), R), `box ${shape} ${ratio} ${x},${y} z${z} r${r}`).toBe(true);
          n++;
        }
      }
    }
    expect(n).toBe(7 * RATIOS.length * 4 * 3 * 3 * 6);
  });

  it("random drags, zooms and turns never leave the card", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 400; i++) {
      const { shape } = CARD_SHAPES[i % CARD_SHAPES.length], R = shapeRatio(shape), img = photo(RATIOS[i % RATIOS.length]);
      let v: CardView = { ...FIRST };
      for (let j = 0; j < 12; j++) {
        const t = rnd();
        v = t < 0.5 ? moveView(v, img, R, (rnd() - 0.5) * 2000, (rnd() - 0.5) * 2000, 300)
          : t < 0.75 ? zoomView(v, 0.5 + rnd() * 2) : setTurn(v, (rnd() - 0.5) * 40);
        expect(v.z).toBeGreaterThanOrEqual(1);
        expect(v.z).toBeLessThanOrEqual(4);
        expect(Math.abs(v.r)).toBeLessThanOrEqual(15);
        expect(Number.isInteger(v.r * 2)).toBe(true);
        expect(cardIsFull(img, R, v)).toBe(true);
        expect(boxCoversCard(pictureBox(img, R, v), R)).toBe(true);
      }
    }
  });

  it("the plain view is the same as a covering picture (no zoom, no turn, in the middle)", () => {
    const b = pictureBox({ w: 1200, h: 800 }, 0.8, FIRST);
    // 0.4% larger than the card, so an edge never shows as a thin line
    expect(b).toEqual({ left: 50, top: 50, width: 188.25, height: 100.4, rotate: 0, tx: -50, ty: -50 });
    expect(pictureBox({ w: 1200, h: 800 }, 0.8, { ...FIRST, x: 0 }).tx).toBeCloseTo(-26.6667, 3);
  });

  it("the whole photo sits in the middle, inside the card", () => {
    const b = pictureBox({ w: 1200, h: 800 }, 0.8, { ...FIRST, mode: "whole", k: "whole" });
    expect(b.width).toBe(100);
    expect(b.height).toBeCloseTo(53.3333, 3);
    expect(b.top).toBeCloseTo(23.3333, 3);
  });

  it("a drag moves the photo with the finger: dragging left shows more of the right side", () => {
    const v = moveView(FIRST, { w: 1200, h: 800 }, 0.8, -30, 0, 300);
    expect(v.x).toBeGreaterThan(0.5);
    expect(v.k).toBe("own");
    expect(moveView({ ...FIRST, mode: "whole" }, { w: 1200, h: 800 }, 0.8, -30, 0, 300).x).toBe(0.5);
  });

  it("zoom stays between 1 and 4, straighten between -15 and 15 in half steps", () => {
    expect(zoomView(FIRST, 10).z).toBe(4);
    expect(zoomView(FIRST, 0.1).z).toBe(1);
    expect(setZoom(FIRST, 2.5).z).toBe(2.5);
    expect(setTurn(FIRST, 7.3).r).toBe(7.5);
    expect(setTurn(FIRST, -40).r).toBe(-15);
  });
});

describe("card view: what the database keeps", () => {
  it("takes a good view, puts numbers inside their limits, refuses junk", () => {
    expect(asView({ mode: "fill", x: 2, y: -1, z: 9, r: 7.3, bg: "blur", k: "own" })).toEqual({ mode: "fill", x: 1, y: 0, z: 4, r: 7.5, bg: "blur", k: "own" });
    expect(asView({ ...FIRST, bg: "pink" })).toBeNull();
    expect(asView({ ...FIRST, k: "best" })).toBeNull();
    expect(asView({ ...FIRST, x: "0.5" })).toBeNull();
    expect(asView(null)).toBeNull();
  });
  it("takes only known shapes and points between 0 and 1", () => {
    expect(asAuto({ s: { "4/5": [0.1, 0.2, 0.3, 0.4], "5/4": [0, 0, 0, 0], "1/1": [2, 0, 0, 0] }, t: "#a0b0c0" }))
      .toEqual({ s: { "4/5": [0.1, 0.2, 0.3, 0.4] }, t: "#a0b0c0" });
    expect(asAuto({ s: {}, t: "red" })).toEqual({ s: {} });
  });
});

/** An n × n grey picture with a busy chequered block in one place. */
function busy(n: number, x0: number, y0: number, size: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4, inside = x >= x0 && x < x0 + size && y >= y0 && y < y0 + size;
    const v = inside ? ((x + y) % 2 ? 250 : 10) : 128;
    d[o] = v; d[o + 1] = inside ? 40 : v; d[o + 2] = v; d[o + 3] = 255;
  }
  return d;
}

describe("Auto: the busiest part of the photo", () => {
  it("a wide photo in a tall card goes to the busy right side", () => {
    const { map } = detailOf(busy(48, 36, 18, 10));
    expect(bestCrop(map, 1.5, 0.8, 1).x).toBeGreaterThan(0.7);
  });
  it("a tall photo in a wide card goes to the busy top", () => {
    const { map } = detailOf(busy(48, 18, 2, 10));
    expect(bestCrop(map, 0.6, 16 / 9, 1).y).toBeLessThan(0.3);
  });
  it("is measured once for all seven shapes, with the photo's colour", () => {
    const { map, tone } = detailOf(busy(48, 36, 18, 10));
    const a = autoOf(map, 1.5, tone);
    expect(Object.keys(a.s).sort()).toEqual(CARD_SHAPES.map((s) => s.shape).sort());
    expect(a.t).toMatch(/^#[0-9a-f]{6}$/);
    expect(asAuto(a)).toEqual(a);
  });
});

describe("what a card shows", () => {
  const card = { auto: { s: { "4/5": [0.9, 0.5, 0.8, 0.4] as [number, number, number, number] }, t: "#123456" } };
  it("no saved view = Auto of the admin's shape; the middle while nothing was measured", () => {
    expect(resolveView(card, "4/5")).toEqual({ ...FIRST, x: 0.9, y: 0.5 });
    expect(resolveView(card, "1/1")).toEqual(FIRST);
    expect(resolveView(null, "4/5")).toEqual(FIRST);
  });
  it("Auto and Close-up follow the shape; a view set by hand stays as it is", () => {
    expect(resolveView({ ...card, view: { ...FIRST, k: "near", z: 1.7 } }, "4/5")).toMatchObject({ x: 0.8, y: 0.4, z: 1.7 });
    const own: CardView = { ...FIRST, x: 0.1, y: 0.2, z: 2, k: "own" };
    expect(resolveView({ ...card, view: own }, "4/5")).toEqual(own);
  });
  it("six ready views; Top and Bottom for a photo taller than the card, Left and Right for a wider one", () => {
    expect(readyViews({ w: 800, h: 1200 }, "4/5", card).map(([, l]) => l)).toEqual(["Auto", "Top", "Middle", "Bottom", "Close-up", "Whole photo"]);
    expect(readyViews({ w: 1200, h: 800 }, "4/5", card).map(([, l]) => l)).toEqual(["Auto", "Left", "Middle", "Right", "Close-up", "Whole photo"]);
    expect(readyViews({ w: 1200, h: 800 }, "4/5", card, "dark")[5][2]).toMatchObject({ mode: "whole", bg: "dark" });
  });
  it("a new photo starts with the remembered kind of view, else Auto", () => {
    expect(viewForNew(null)).toEqual(FIRST);
    expect(viewForNew({ ...FIRST, mode: "whole", bg: "light", k: "whole" })).toMatchObject({ mode: "whole", bg: "light" });
  });
});
