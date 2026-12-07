// App first (Owner order 2026-11-12): every 50mmretina.com link — e-mail, push,
// WhatsApp, Gmail, a shared post — opens INSIDE the installed Android app, and
// the same link opens the website when the app is not installed.
//
// ONE LAYER, THREE PARTS (no second link type to keep in sync):
//   1. public/.well-known/assetlinks.json proves to Android that the app owns
//      https://www.50mmretina.com (Play app-signing key + upload key).
//   2. The Android build adds a verified (autoVerify) https intent-filter for
//      www.50mmretina.com (.github/workflows/android-build.yml).
//   3. This file turns the opened link into an in-app route. AppLinkGate hands
//      that route to the SAME openNotificationTarget() push taps use, so a mail
//      link, a push tap and the bell all land the same way.
//
// The apex 50mmretina.com 301-redirects to www, and Android does not follow
// redirects when it verifies a domain, so only www is claimed. Apex links are
// still accepted here in case another app hands one over.
//
// Web side: androidAppIntentUrl() builds the "Login via App" link for Android
// phone browsers — opens the app when installed, the Play Store when not;
// computers get "Get the App" (Play Store page). See appOfferForThisDevice().
//
// IMPORTANT: no @capacitor/* import (same rule as authDeepLink.ts) — the native
// bridge is reached through window.Capacitor only, so the web build stays clean.

import { SITE_APEX_HOST, SITE_HOST } from "@/lib/env";

export const APP_PACKAGE = "com.fiftymmretina.app";
export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${APP_PACKAGE}`;
/** The iPhone / iPad app's App Store page (Premium Members "Join via App", Owner 26 Nov 2026). */
export const APP_STORE_URL = "https://apps.apple.com/app/id6809751061";

/** Hosts whose links the app opens: this lane's site host (the one Android
 *  verifies) and its apex. From env.ts — no host literal in src/, so a staging
 *  bundle never carries the production domain (isolation guard R8). */
export const APP_LINK_HOSTS: readonly string[] = [SITE_HOST, SITE_APEX_HOST].filter(Boolean);

/**
 * Paths that are files for robots/browsers, not app screens. If one of these
 * ever reaches the app it is ignored (the app stays where it is).
 */
const NOT_A_SCREEN = /^\/(\.well-known\/|api\/|assets\/|images\/|cdn-cgi\/|sitemap|robots\.txt|llms)/;

export interface AppLinkTarget {
  /** In-app route: path + query (+ hash only when it carries no tokens). */
  route: string;
  /** Sign-in tokens from an e-mail confirm / reset link (URL fragment). */
  tokens: { access_token: string; refresh_token: string } | null;
  /** The link carried an auth error (expired / used link). */
  authError: boolean;
  /** Push receipt id from a rich push tap (?pn=<id>), already removed from `route`. */
  pushReceipt?: string | null;
}

/**
 * Turn an opened https link into an in-app route. Returns null for links that
 * are not ours (other hosts, the OAuth custom scheme, robot files).
 */
export function appLinkTarget(url: string): AppLinkTarget | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !APP_LINK_HOSTS.includes(u.hostname)) return null;
  const path = u.pathname || "/";
  if (NOT_A_SCREEN.test(path)) return null;

  const frag = new URLSearchParams(u.hash.startsWith("#") ? u.hash.slice(1) : u.hash);
  const access_token = frag.get("access_token");
  const refresh_token = frag.get("refresh_token");
  const tokens = access_token && refresh_token ? { access_token, refresh_token } : null;
  const authError = frag.has("error") || frag.has("error_description");

  // Keep a recovery marker so /reset-password still knows it was a reset link;
  // never keep tokens in the in-app URL.
  const keepHash = tokens
    ? frag.get("type") === "recovery" ? "#type=recovery" : ""
    : authError ? "" : u.hash;

  // PUSH CENTRE PN4: a rich push tap opens origin + link + "?pn=<receipt>" so the
  // open is counted (PushRichNotifier.open). The receipt never stays in the route.
  const pnRaw = u.searchParams.get("pn");
  const pushReceipt = pnRaw && /^[1-9][0-9]{0,15}$/.test(pnRaw) ? pnRaw : null;
  let search = u.search; // untouched unless it carries pn — never re-encode an ordinary link
  if (u.searchParams.has("pn")) {
    u.searchParams.delete("pn");
    const rest = u.searchParams.toString();
    search = rest ? `?${rest}` : "";
  }

  const route = (path === "/" ? "/feed" : path) + search + keepHash;
  return { route: authError ? "/login" : route, tokens, authError, pushReceipt };
}

/**
 * The "Login via App" link for an Android phone browser. Chrome opens the app
 * at `path` when it is installed (and verified for www), otherwise the Play
 * Store. Other browsers that do not understand intent: links are not shown it
 * — see appOfferForThisDevice().
 */
export function androidAppIntentUrl(path = "/login"): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return (
    `intent://${SITE_HOST}${clean}#Intent;scheme=https;package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(PLAY_STORE_URL)};end`
  );
}

/**
 * The store page for this device's "Get App": iPhone / iPad (iPadOS Safari says
 * "Macintosh" + touch) → App Store; everything else → Google Play.
 * Store URLs live only in this file (central control; ratchet in
 * src/__tests__/storeLinksOneSource.test.ts).
 */
export function storeUrlForThisDevice(
  ua: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
  touchPoints: number = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0,
): string {
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return APP_STORE_URL;
  return PLAY_STORE_URL;
}

/**
 * Which app button the web Login / Join page shows on this device
 * (Owner 2026-11-12: "Get the App — no QR code, open the Play Store"):
 *   "android" — Android phone browser: "Login via App" opens the app (intent link).
 *   "desktop" — computer browser: "Get the App" opens the Play Store page.
 *   null      — inside the app, iPhone / iPad (no iPhone app yet), other phones.
 */
export function appOfferForThisDevice(
  ua: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
  isNativeApp = false,
  touchPoints: number = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0,
): "android" | "desktop" | null {
  if (isNativeApp) return null;
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod|Mobile/i.test(ua)) return null;
  // iPadOS Safari says "Macintosh" — a Mac with a touch screen is an iPad.
  if (/Macintosh/i.test(ua) && touchPoints > 1) return null;
  return "desktop";
}

/**
 * "Join via App" on a phone / tablet browser (Premium Members, Part 4b):
 *   Android → the intent link: the installed app opens `path`, else the Play Store.
 *   iPhone / iPad (iPadOS Safari says "Macintosh" + touch) → the App Store page.
 *   anything else → null (no app button; "Continue on website" still works).
 */
export function joinViaAppUrl(
  path: string,
  ua: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
  touchPoints: number = typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0,
): string | null {
  if (/Android/i.test(ua)) return androidAppIntentUrl(path);
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return APP_STORE_URL;
  return null;
}
