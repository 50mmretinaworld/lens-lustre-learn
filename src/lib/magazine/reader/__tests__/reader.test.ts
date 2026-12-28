import { describe, expect, it } from "vitest";
import { bookSlots, bookmarkAction, pageLabel, slotOfPage, spreadSlots, visiblePages } from "../spreads";
import { pageMinutes, progressAt, progressWords, wordCount } from "../progress";
import {
  ago,
  isBookmarked,
  loadReadingState,
  readPref,
  removeBookmark,
  saveReadingState,
  stateKey,
  toggleBookmark,
  withLast,
  writePref,
  type KeyValueStore,
} from "../readingState";
import { fitBook, marginFor, pickPageSize, showsTwoPages } from "../fit";
import { clampPan, doubleTapZoom, dragIntent, isDoubleTap, NO_ZOOM, settle, swipeTurn, zoomAround } from "../gestures";
import { searchPages } from "../search";

const memStore = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe("pairing: the book shows exactly the uploaded pages", () => {
  it("even count: cover alone, (2,3)…, back cover alone, no blank", () => {
    const s = bookSlots(8);
    expect(s).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(visiblePages(s, 0, true)).toEqual([1]);
    expect(visiblePages(s, 1, true)).toEqual([2, 3]);
    expect(visiblePages(s, 2, true)).toEqual([2, 3]);
    expect(visiblePages(s, 5, true)).toEqual([6, 7]);
    expect(visiblePages(s, 7, true)).toEqual([8]);
  });

  it("odd count: ONE blank inside-back page, last page stays the back cover", () => {
    const s = bookSlots(5);
    expect(s).toEqual([1, 2, 3, 4, null, 5]);
    expect(s.filter((x) => x === null)).toHaveLength(1);
    expect(spreadSlots(3, s.length, true)).toEqual([3, 4]);
    expect(visiblePages(s, 3, true)).toEqual([4]); // page 4 faces the blank
    expect(visiblePages(s, 5, true)).toEqual([5]);
    expect(bookSlots(15).length).toBe(16);
  });

  it("tiny issues: 1 and 2 pages are never padded", () => {
    expect(bookSlots(1)).toEqual([1]);
    expect(bookSlots(2)).toEqual([1, 2]);
    expect(visiblePages(bookSlots(2), 1, true)).toEqual([2]);
    expect(bookSlots(0)).toEqual([]);
  });

  it("one page at a time shows the current slot only", () => {
    const s = bookSlots(6);
    expect(visiblePages(s, 3, false)).toEqual([4]);
  });

  it("slot of a page, with clamping", () => {
    const s = bookSlots(5);
    expect(slotOfPage(s, 5)).toBe(5);
    expect(slotOfPage(s, 4)).toBe(3);
    expect(slotOfPage(s, 0)).toBe(0);
    expect(slotOfPage(s, 99)).toBe(5);
  });

  it("page counter label", () => {
    expect(pageLabel([12, 13], 48)).toBe("12–13 / 48");
    expect(pageLabel([5], 48)).toBe("5 / 48");
  });
});

describe("bookmark with two pages open asks which page", () => {
  it("one page → toggle that page; spread → choose; blank-only → nothing", () => {
    expect(bookmarkAction([7])).toEqual({ kind: "toggle", page: 7 });
    expect(bookmarkAction([12, 13])).toEqual({ kind: "choose", pages: [12, 13] });
    expect(bookmarkAction([])).toEqual({ kind: "none" });
  });

  it("the right-hand page of a spread can be bookmarked", () => {
    const s = bookSlots(16);
    const v = visiblePages(s, slotOfPage(s, 13), true);
    expect(v).toEqual([12, 13]);
    const a = bookmarkAction(v);
    expect(a.kind === "choose" && a.pages.includes(13)).toBe(true);
  });
});

describe("progress and minutes left", () => {
  it("counts words at 200 a minute plus photo time", () => {
    expect(wordCount("  a b  c ")).toBe(3);
    expect(pageMinutes("")).toBeCloseTo(0.12);
    const long = Array(400).fill("w").join(" ");
    expect(pageMinutes(long)).toBeCloseTo(2.05);
  });

  it("percent by the last page on screen; minutes after it", () => {
    const mins = [1, 1, 1, 1];
    expect(progressAt(1, mins)).toEqual({ pct: 25, minutesLeft: 3, finished: false });
    expect(progressAt(4, mins)).toEqual({ pct: 100, minutesLeft: 0, finished: true });
    expect(progressWords(progressAt(4, mins))).toBe("finished");
    expect(progressWords({ pct: 50, minutesLeft: 0, finished: false })).toBe("under a minute left");
    expect(progressWords(progressAt(2, mins))).toBe("about 2 min left");
    expect(progressAt(1, [])).toEqual({ pct: 0, minutesLeft: 0, finished: false });
  });
});

describe("reading state on the device", () => {
  it("starts empty; remembers last page and bookmarks, newest first", () => {
    const st = memStore();
    let { state } = loadReadingState(st, "i1", "v1", 20);
    expect(state).toEqual({ v: "v1", last: 1, bms: [] });
    state = toggleBookmark(state, 5, 1000);
    state = toggleBookmark(state, 20, 2000);
    state = withLast(state, 20);
    saveReadingState(st, "i1", state);
    const again = loadReadingState(st, "i1", "v1", 20);
    expect(again.state.last).toBe(20);
    expect(again.state.bms.map((b) => b.p)).toEqual([20, 5]);
    expect(isBookmarked(again.state, 5)).toBe(true);
    expect(removeBookmark(again.state, 5).bms.map((b) => b.p)).toEqual([20]);
    expect(toggleBookmark(again.state, 20).bms.map((b) => b.p)).toEqual([5]);
  });

  it("a shorter new version drops bookmarks past the end and moves the last page", () => {
    const st = memStore();
    saveReadingState(st, "i1", { v: "v1", last: 30, bms: [{ p: 28, t: 2 }, { p: 3, t: 1 }] });
    const r = loadReadingState(st, "i1", "v2", 24);
    expect(r.removed).toEqual([28]);
    expect(r.state).toEqual({ v: "v2", last: 24, bms: [{ p: 3, t: 1 }] });
    expect(JSON.parse(st.data.get(stateKey("i1"))!).v).toBe("v2");
  });

  it("broken or blocked storage never throws", () => {
    const st = memStore();
    st.data.set(stateKey("i1"), "{not json");
    expect(loadReadingState(st, "i1", null, 10).state.last).toBe(1);
    const throwing: KeyValueStore = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(loadReadingState(throwing, "i1", null, 10).state.bms).toEqual([]);
    expect(() => saveReadingState(throwing, "i1", { v: null, last: 2, bms: [] })).not.toThrow();
    expect(loadReadingState(null, "i1", null, 10).state.last).toBe(1);
  });

  it("choices (view, music…) are remembered and validated", () => {
    const st = memStore();
    const isView = (v: unknown): v is "book" | "single" | "scroll" => v === "book" || v === "single" || v === "scroll";
    expect(readPref(st, "view", "book", isView)).toBe("book");
    writePref(st, "view", "scroll");
    expect(readPref(st, "view", "book", isView)).toBe("scroll");
    writePref(st, "view", "sideways");
    expect(readPref(st, "view", "book", isView)).toBe("book");
  });

  it("ago()", () => {
    expect(ago(0, 20_000)).toBe("just now");
    expect(ago(0, 5 * 60_000)).toBe("5 min ago");
    expect(ago(0, 3 * 3_600_000)).toBe("3 h ago");
    expect(ago(0, 86_400_000)).toBe("1 day ago");
  });
});

describe("visual-viewport fit: the page fills the screen", () => {
  const R = 900 / 1230;

  it("phone upright: one page edge to edge, centred in the whole screen, bars float (and hide) over it", () => {
    const f = fitBook({ width: 390, height: 844 }, R, showsTwoPages("book", { width: 390, height: 844 }));
    expect(f.two).toBe(false);
    expect(f.pageW).toBe(390);
    expect(marginFor({ width: 390, height: 844 })).toBe(0);
    expect(f.overlayBars).toBe(true);
    expect(Math.abs(f.top - (844 - f.bookH) / 2)).toBeLessThanOrEqual(1); // same band above and below
  });

  it("phone sideways: two pages, full height, bars float over the page", () => {
    const area = { width: 844, height: 390 };
    expect(showsTwoPages("book", area)).toBe(true);
    const f = fitBook(area, R, true);
    expect(f.overlayBars).toBe(true);
    expect(f.bookH).toBeGreaterThanOrEqual(390 - 2 * marginFor(area) - 1);
    expect(f.bookW).toBe(f.pageW * 2);
    expect(f.left).toBeGreaterThan(0);
  });

  it("computer: two pages with the bars in their own rows", () => {
    const f = fitBook({ width: 1280, height: 900 }, R, true);
    expect(f.overlayBars).toBe(false);
    expect(f.top + f.bookH).toBeLessThanOrEqual(900 - 56);
  });

  it("Single page and Scroll views never pair; tablet upright shows one page", () => {
    expect(showsTwoPages("single", { width: 1280, height: 900 })).toBe(false);
    expect(showsTwoPages("book", { width: 768, height: 1024 })).toBe(false);
    expect(showsTwoPages("book", { width: 1024, height: 768 })).toBe(true);
  });

  it("never larger than the area; a bad ratio falls back", () => {
    const f = fitBook({ width: 300, height: 200 }, Number.NaN, false);
    expect(f.pageW).toBeLessThanOrEqual(300);
    expect(f.pageH).toBeLessThanOrEqual(200);
  });

  it("sharp picture only when it shows", () => {
    expect(pickPageSize(374, 3, 900, 1230)).toBe("l");
    expect(pickPageSize(300, 1, 900, 1230)).toBe("m");
  });
});

describe("swipe and pinch decisions", () => {
  it("a mostly sideways drag is a page turn; a mostly vertical one is not", () => {
    expect(dragIntent(3, 2)).toBeNull();
    expect(dragIntent(-30, 8)).toBe("horizontal");
    expect(dragIntent(10, 40)).toBe("vertical");
  });

  it("swipe left = next, right = previous; short slow drags fall back", () => {
    expect(swipeTurn(-80, 5, 400, 380)).toBe("next");
    expect(swipeTurn(80, 5, 400, 380)).toBe("prev");
    expect(swipeTurn(-30, 0, 50, 380)).toBe("next"); // flick
    expect(swipeTurn(-20, 0, 600, 380)).toBe("cancel");
    expect(swipeTurn(-40, 60, 100, 380)).toBe("cancel");
  });

  it("zoom keeps the pinched point still and never shows an empty edge", () => {
    const z = zoomAround(NO_ZOOM, 2, 100, 0, 400, 600);
    expect(z.scale).toBe(2);
    expect(z.x).toBe(-100); // the point 100 px right of centre stays put
    const far = clampPan({ scale: 2, x: 999, y: -999 }, 400, 600);
    expect(far).toEqual({ scale: 2, x: 200, y: -300 });
    expect(zoomAround(NO_ZOOM, 9, 0, 0, 400, 600).scale).toBe(4);
  });

  it("double-tap toggles; small pinches snap back to fit", () => {
    const z = doubleTapZoom(NO_ZOOM, 0, 0, 400, 600);
    expect(z.scale).toBe(2.5);
    expect(doubleTapZoom(z, 0, 0, 400, 600)).toEqual(NO_ZOOM);
    expect(settle({ scale: 1.03, x: 4, y: 4 })).toEqual(NO_ZOOM);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, 250, 10, 10)).toBe(true);
    expect(isDoubleTap({ t: 0, x: 0, y: 0 }, 400, 10, 10)).toBe(false);
    expect(isDoubleTap(null, 10, 0, 0)).toBe(false);
  });
});

describe("search this issue", () => {
  const pages = [
    { page: 1, story: "Cover", text: "", description: "A misty ridge at dawn" },
    { page: 2, story: "Monsoon Streets", text: "Kolkata after the rain, shot from the tram line.", description: "" },
  ];
  it("needs 2 letters; finds text, descriptions and story names", () => {
    expect(searchPages(pages, "a")).toBeNull();
    expect(searchPages(pages, "misty")!.map((h) => h.page)).toEqual([1]);
    const h = searchPages(pages, "TRAM")!;
    expect(h[0].match).toBe("tram");
    expect(searchPages(pages, "monsoon")!.map((x) => x.page)).toEqual([2]);
    expect(searchPages(pages, "zebra")).toEqual([]);
  });
});
