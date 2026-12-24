// @vitest-environment jsdom
/**
 * "Write a review" must always do something (Owner 24 Dec 2026, "In-app box, else store"):
 * Google's box when Google shows it, otherwise the Play Store page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const timings: string[] = [];
vi.mock("@/lib/telemetry", () => ({ recordTiming: (m: string) => { timings.push(m); } }));

import { BOX_SEEN_CALL_MS, BOX_SEEN_COVERED_MS, openReview, reviewBoxWasShown } from "@/lib/native/appReview";

type Listener = () => void;
let appListeners: Record<string, Listener[]>;
let requestReview: ReturnType<typeof vi.fn>;
let openAppStore: ReturnType<typeof vi.fn>;

const install = (platform: "android" | "ios", withApp = true) => {
  appListeners = {};
  (window as unknown as { Capacitor: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => platform,
    Plugins: {
      AppReview: { requestReview, openAppStore },
      ...(withApp ? { App: { addListener: (e: string, cb: Listener) => { (appListeners[e] ??= []).push(cb); return { remove: () => { appListeners[e] = appListeners[e].filter((x) => x !== cb); } }; } } } : {}),
    },
  };
};
const fire = (e: string) => (appListeners[e] ?? []).forEach((cb) => cb());
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 24));
  timings.length = 0;
  requestReview = vi.fn(async () => {});
  openAppStore = vi.fn(async () => {});
});
afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe("reviewBoxWasShown", () => {
  it("covered long enough, or a long call, means the box was on screen", () => {
    expect(reviewBoxWasShown(BOX_SEEN_COVERED_MS, 0)).toBe(true);
    expect(reviewBoxWasShown(0, BOX_SEEN_CALL_MS)).toBe(true);
    expect(reviewBoxWasShown(BOX_SEEN_COVERED_MS - 1, BOX_SEEN_CALL_MS - 1)).toBe(false);
  });
});

describe("openReview on Android", () => {
  it("Google hides its box (call returns at once, nothing covered the app) → Play Store page opens", async () => {
    install("android");
    expect(await openReview()).toBe("store");
    expect(openAppStore).toHaveBeenCalledTimes(1);
    expect(openAppStore).toHaveBeenCalledWith(undefined);
    expect(timings).toEqual(["app.review.hidden"]);
  });

  it("a hidden box that only flashes (short pause) still opens the Play Store page", async () => {
    install("android");
    requestReview.mockImplementation(async () => { fire("pause"); wait(200); fire("resume"); });
    expect(await openReview()).toBe("store");
    expect(openAppStore).toHaveBeenCalledTimes(1);
  });

  it("Google's box shown (window blur while the member reads it) → no store page", async () => {
    install("android");
    requestReview.mockImplementation(async () => { window.dispatchEvent(new Event("blur")); wait(3000); window.dispatchEvent(new Event("focus")); });
    expect(await openReview()).toBe("box");
    expect(openAppStore).not.toHaveBeenCalled();
    expect(timings).toEqual(["app.review.box"]);
  });

  it("Google's box shown (App pause, call finishes before resume) → no store page", async () => {
    install("android");
    requestReview.mockImplementation(async () => { fire("pause"); wait(2500); });
    expect(await openReview()).toBe("box");
    expect(openAppStore).not.toHaveBeenCalled();
  });

  it("no cover signal at all but a long call (member was in the box) → no store page", async () => {
    install("android", false);
    requestReview.mockImplementation(async () => { wait(BOX_SEEN_CALL_MS + 500); });
    expect(await openReview()).toBe("box");
    expect(openAppStore).not.toHaveBeenCalled();
  });

  it("the box cannot open at all → Play Store page", async () => {
    install("android");
    requestReview.mockRejectedValue(new Error("no play services"));
    expect(await openReview()).toBe("store");
    expect(timings).toEqual(["app.review.store"]);
  });

  it("removes its listeners afterwards", async () => {
    install("android");
    await openReview();
    expect(appListeners.pause).toEqual([]);
    expect(appListeners.resume).toEqual([]);
  });
});

describe("openReview on iOS (unchanged: Apple's call returns before its box appears)", () => {
  it("never opens the store after a successful call", async () => {
    install("ios");
    expect(await openReview()).toBe("box");
    expect(openAppStore).not.toHaveBeenCalled();
  });
});
