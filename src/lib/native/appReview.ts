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

import { APP_STORE_URL } from "@/lib/native/appLinks";
import { recordTiming } from "@/lib/telemetry";

type AppReviewPlugin = {
  requestReview: () => Promise<void>;
  // iOS: appId (the numeric Apple ID) is required; Android ignores it.
  openAppStore: (options?: { appId?: string }) => Promise<void>;
};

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
 * Open the store's review box. Returns how it went, for the record:
 * "box" = the in-app box was asked for, "store" = the store page opened instead, "none" = nothing could open.
 */
export async function openReview(): Promise<"box" | "store" | "none"> {
  const p = plugin();
  const platform = reviewPlatform();
  if (!p || !platform) return "none";
  const started = Date.now();
  try {
    await p.requestReview();
    recordTiming("app.review.box", Date.now() - started, true);
    return "box";
  } catch {
    try {
      await p.openAppStore(platform === "ios" ? { appId: IOS_APPLE_ID } : undefined);
      recordTiming("app.review.store", Date.now() - started, true);
      return "store";
    } catch {
      recordTiming("app.review.failed", Date.now() - started, false);
      return "none";
    }
  }
}
