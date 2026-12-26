/**
 * "Sign in to buy" brings the buyer back to the photo (Owner 26 Dec 2026).
 *
 * A marketplace page remembers its own address in this tab, then opens /login. Login and Signup ask takeReturnPath()
 * where to go; without an answer they go where they always went (/feed, /dashboard). It works through Google sign-in
 * and e-mail sign-up too, because the tab keeps its sessionStorage while it is away.
 *
 * SAFE BY DESIGN: the address never comes from the link or the page's URL parameters, and only a /marketplace address
 * on this site is ever returned. So no link can send a member to another website after signing in.
 */
const KEY = "mp_return_to";
const MAX_AGE_MS = 15 * 60_000;
const OURS = /^(?!.*\.\.)\/marketplace(?:\/[A-Za-z0-9_%.~-]+)*(?:\?[A-Za-z0-9_%.~=&+-]*)?$/;

export function rememberReturnPath(path: string, now = Date.now()): void {
  try {
    if (OURS.test(path) && path.length <= 300) sessionStorage.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch { /* storage is blocked: sign-in lands on the usual page */ }
}

/** The remembered page, once; null when there is none, it is too old, or it is not a marketplace page. */
export function takeReturnPath(now = Date.now()): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { path?: unknown; at?: unknown };
    const fresh = typeof v.at === "number" && now >= v.at && now - v.at <= MAX_AGE_MS;
    return fresh && typeof v.path === "string" && OURS.test(v.path) ? v.path : null;
  } catch {
    return null;
  }
}
