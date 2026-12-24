// "Share your experience" — the store's own review box inside the installed app
// (Owner 8 Dec 2026), via @capawesome/capacitor-app-review (registered as "AppReview").
//
// IMPORTANT: this file must NOT import any @capacitor/* or @capawesome/* package. Those npm packages
// are only installed in the app CI builds (android-build.yml / ios-build.yml), never in the web
// deploy — so we reach the native bridge only through `window.Capacitor` (same rule as appUpdate.ts).
// An app built before the plugin was added has no Plugins.AppReview: everything here is then a
// no-op and the card never shows (reviewSupported() is false).
//
// Google and Apple decide whether their review box actually appears (Google: a quota per member;
// Apple: at most 3 times a year). The app is never told whether the member wrote a review, so the
// card counts a tap on "Write a review" as done. If the box cannot open at all, the store page opens.
//
// Owner 24 Dec 2026 ("In-app box, else store"): on a Play-installed 1.2.68 the tap opened NOTHING — Google
// hid its box (quota / already rated) and still reported success. Google never says whether the box was
// shown, so we watch for it: while the box is up it covers the app (window blur / App "pause"), and
// Android's call only finishes once the member closes it. Not covered long enough and a quick finish =
// the box never appeared → the Play Store page opens instead, so the button always does something.

import { APP_STORE_URL } from "@/lib/native/appLinks";
import { recordTiming } from "@/lib/telemetry";

type AppReviewPlugin = {
  requestReview: () => Promise<void>;
  // iOS: appId (the numeric Apple ID) is required; Android ignores it.
  openAppStore: (options?: { appId?: string }) => Promise<void>;
};

type ListenerHandle = { remove?: () => void };
/** @capacitor/app, only for "the app was covered / came back" (see watchCovered). */
type ReviewAppPlugin = {
  addListener: (event: string, cb: () => void) => ListenerHandle | Promise<ListenerHandle> | void;
};

/** The box was on screen at least this long: a member reading it (a hidden box flashes for well under this). */
export const BOX_SEEN_COVERED_MS = 1500;
/** No cover signal at all, but Google's call took this long: it only waits like that while the box is open. */
export const BOX_SEEN_CALL_MS = 4000;

/** Did Google's box actually appear? coveredMs = how long the app was covered; callMs = how long the call took. */
export const reviewBoxWasShown = (coveredMs: number, callMs: number): boolean =>
  coveredMs >= BOX_SEEN_COVERED_MS || callMs >= BOX_SEEN_CALL_MS;

type CapGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
};

const cap = (): CapGlobal | undefined =>
  (window as unknown as { Capacitor?: CapGlobal }).Capacitor;

const plugin = (): AppReviewPlugin | undefined =>
  cap()?.Plugins?.AppReview as AppReviewPlugin | undefined;

/** The numeric Apple ID, read from the one store address (appLinks.ts), never typed twice. */
export const IOS_APPLE_ID: string = /\/id(\d+)$/.exec(APP_STORE_URL)?.[1] ?? "";

export type ReviewPlatform = "android" | "ios";

/** "android" / "ios" inside an installed app that has the review plugin; null everywhere else. */
export const reviewPlatform = (): ReviewPlatform | null => {
  try {
    if (!cap()?.isNativePlatform?.() || !plugin()) return null;
    const p = cap()?.getPlatform?.();
    return p === "android" || p === "ios" ? p : null;
  } catch {
    return null;
  }
};

export const reviewSupported = (): boolean => reviewPlatform() !== null;

/** The store's name for the card's wording. */
export const reviewStoreName = (platform: ReviewPlatform | null): string =>
  platform === "ios" ? "the App Store" : "Google Play";

/**
 * Measures how long the app is covered (by Google's box) until stop() is called.
 * Window blur/focus + page visibility + @capacitor/app pause/resume — whichever the WebView delivers.
 */
export function watchCovered(now: () => number = Date.now): { stop: () => number } {
  let since: number | null = null;
  let total = 0;
  const away = () => { if (since === null) since = now(); };
  const back = () => { if (since !== null) { total += now() - since; since = null; } };
  const onVisibility = () => (document.visibilityState === "hidden" ? away() : back());
  window.addEventListener("blur", away);
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", onVisibility);
  const handles: Array<ListenerHandle | Promise<ListenerHandle> | void> = [];
  try {
    const app = cap()?.Plugins?.App as ReviewAppPlugin | undefined;
    if (app) {
      handles.push(app.addListener("pause", away));
      handles.push(app.addListener("resume", back));
    }
  } catch {
    // No App plugin: blur + visibility still count.
  }
  return {
    stop: () => {
      back(); // still covered when the call finished: count up to now
      window.removeEventListener("blur", away);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const h of handles) {
        void Promise.resolve(h).then((x) => { try { (x as ListenerHandle | undefined)?.remove?.(); } catch { /* ignore */ } }).catch(() => { /* ignore */ });
      }
      return total;
    },
  };
}

/**
 * Open the store's review box. Returns how it went, for the record:
 * "box" = Google's / Apple's in-app box (Android: seen on screen), "store" = the store page opened instead
 * (the box was hidden by Google, or could not open), "none" = nothing could open.
 */
export async function openReview(): Promise<"box" | "store" | "none"> {
  const p = plugin();
  const platform = reviewPlatform();
  if (!p || !platform) return "none";
  const started = Date.now();
  const openStore = async (metric: string): Promise<"store" | "none"> => {
    try {
      await p.openAppStore(platform === "ios" ? { appId: IOS_APPLE_ID } : undefined);
      recordTiming(metric, Date.now() - started, true);
      return "store";
    } catch {
      recordTiming("app.review.failed", Date.now() - started, false);
      return "none";
    }
  };
  // iOS: Apple's call returns at once, before its box appears, so it cannot be watched this way (and the
  // iPhone app does not show the card — App.tsx). Unchanged there.
  const covered = platform === "android" ? watchCovered() : null;
  try {
    await p.requestReview();
  } catch {
    covered?.stop();
    return openStore("app.review.store");
  }
  const callMs = Date.now() - started;
  if (covered && !reviewBoxWasShown(covered.stop(), callMs)) {
    // Google said OK but showed nothing (its quota, or this account already rated the app).
    return openStore("app.review.hidden");
  }
  recordTiming("app.review.box", callMs, true);
  return "box";
}
