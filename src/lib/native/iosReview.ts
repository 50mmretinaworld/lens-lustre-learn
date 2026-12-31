/**
 * App Store review (3.1.1 payments, 5.1.2(i) privacy) — the rules the iOS
 * build follows, in one place so the bell, the notifications page, push links
 * and the server's send-push all agree.
 *
 * Web and Android are untouched: every caller gates on isNativeIOSApp().
 */
import { isNativeIOSApp } from "./authDeepLink";

/**
 * Apple 5.1.2(i), rejected again on 4 Nov 2026 (version 1.0 (21)): a cookie box
 * in the app is read as tracking, however it is worded. So the iOS app runs no
 * third-party analytics or ad scripts and asks nothing. This is the one rule:
 * useCookieConsent, AdZone and the screens that offer cookie choices follow it.
 */
export function noThirdPartyTracking(): boolean {
  return isNativeIOSApp();
}

/**
 * Notification types about money: deposits, withdrawals, gift credits,
 * referral earnings, vote rewards, any wallet_* event and any shop_* event of
 * the Photo Marketplace ("Your photo is sold"). The iOS app never shows these
 * (no wallet and no shop there). Keep in step with WALLET_TYPE_RE in
 * supabase/functions/send-push/index.ts.
 */
const WALLET_NOTIFICATION_RE = /^(deposit_|withdrawal_|gift_|referral_|wallet_|shop_)|^vote_reward$/;

export function isWalletNotificationType(type: string | null | undefined): boolean {
  return WALLET_NOTIFICATION_RE.test(type ?? "");
}

/** A page of the Photo Marketplace. The iPhone app has none of them, so its menu drops these addresses. */
export function isShopPath(path: string | null | undefined): boolean {
  return /^\/(marketplace|licence)(\/|$)/.test(path ?? "");
}

/**
 * A course that costs money. Read defensively: a row that does not say it is
 * free counts as paid unless its price is explicitly 0, so a list that forgot
 * to select `price` hides a paid course rather than showing it.
 */
export function isPaidCourse(course: { is_free?: boolean | null; price?: number | string | null }): boolean {
  if (course.is_free === true) return false;
  if (course.price === null || course.price === undefined) return true;
  return Number(course.price) > 0;
}

/**
 * Lesson videos play from YouTube's privacy-enhanced domain on every platform:
 * youtube.com/embed/<id> and youtu.be/<id> become
 * https://www.youtube-nocookie.com/embed/<id> (query string kept), and so do the other links people paste. Anything
 * else is returned unchanged.
 */
export function toYouTubeNoCookie(url: string): string {
  const embed = /^(?:https?:)?\/\/(?:www\.|m\.)?youtube\.com\/embed\/([^?#/]+)([?#].*)?$/i.exec(url.trim());
  if (embed) return `https://www.youtube-nocookie.com/embed/${embed[1]}${embed[2] ?? ""}`;
  const short = /^(?:https?:)?\/\/youtu\.be\/([^?#/]+)([?#].*)?$/i.exec(url.trim());
  if (short) return `https://www.youtube-nocookie.com/embed/${short[1]}${short[2] ?? ""}`;
  // The link from the address bar (watch?v=), a Short, a live video, or a link without https: YouTube shows none of them in a frame.
  const page = /^(?:(?:https?:)?\/\/)?(?:(?:[a-z]+\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{6,20})/i.exec(url.trim());
  if (page) return `https://www.youtube-nocookie.com/embed/${page[1]}`;
  return url;
}

/**
 * Free text from the database (a competition's prize line) that talks about
 * money. The iOS app hides such a line rather than show "$500" or "wallet
 * credits"; a prize line without money ("Certificate + feature") still shows.
 */
export function hasMoneyText(text: string | null | undefined): boolean {
  return /[$₹€£]|\b(usd|inr|cash|wallet|credits?|rupees?|dollars?)\b/i.test(text ?? "");
}
