/**
 * PUSH CENTRE · where a tapped admin push may open.
 *
 * Two uses, one rule:
 *   · the admin page warns when an address opens the dashboard on apps that
 *     members have today (builds ≤ 1.2.49 ignore the address — Owner bug
 *     16 Nov 2026, "/competitions does not open there");
 *   · the app (from 1.2.50) opens `link` from the push only when it is an
 *     address inside this site.
 *
 * Two copies of the rule, kept identical by src/__tests__/broadcastTapMirror.test.ts:
 *   src/lib/notifications/broadcastTap.ts              — this file (the site and the app)
 *   supabase/functions/_shared/broadcastMessage.ts    — the sender (safeLink,
 *                                                       legacyTapTarget, LEGACY_TAP_PAGES)
 * Plain TypeScript only (no imports), so both runtimes load it.
 */

const SAFE_LINK = /^\/([A-Za-z0-9_-][A-Za-z0-9/_.?=&%#-]*)?$/;

/** An address inside this site ("/…"), or null. Never a full URL, never "//host". */
export function safeAppLink(link: unknown): string | null {
  return typeof link === "string" && link.length <= 300 && SAFE_LINK.test(link) ? link : null;
}

/** First path parts a tap opens on EVERY app build. */
export const TAP_PAGES_EVERY_APP = [
  "/", "/feed", "/post", "/competitions", "/journal", "/courses", "/friends", "/certificates", "/discover",
  "/help-support", "/wallet", "/dashboard",
] as const;

/** Pages that also open one item: "/competitions/<name>". */
const WITH_ITEM = new Set(["competitions", "journal", "courses"]);

/** True when a tap opens this address on every app build; false = dashboard on builds ≤ 1.2.49. */
export function opensOnEveryApp(link: string): boolean {
  const safe = safeAppLink(link);
  if (!safe) return false;
  const seg = safe.split(/[?#]/)[0].split("/").filter(Boolean);
  if (seg.length === 0) return true;
  if (!(TAP_PAGES_EVERY_APP as readonly string[]).includes(`/${seg[0]}`)) return false;
  if (seg[0] === "post") return seg.length === 2;
  if (WITH_ITEM.has(seg[0])) return seg.length <= 2;
  return seg.length === 1;
}

/* ── {name}: each member's own first name in the title and the message (Owner 2 Dec 2026 "go name") ──
 * Two identical copies, kept equal by src/__tests__/broadcastTapMirror.test.ts:
 *   src/lib/notifications/broadcastTap.ts (the admin preview) and
 *   supabase/functions/_shared/broadcastMessage.ts (the sender, one push per phone).
 * Any spelling works: {name}, {Name}, { NAME }. No name on the profile → "there" ("Hi {name}" → "Hi there"),
 * written "There" when {name} starts the text. */
export const NAME_TOKEN = /\{\s*name\s*\}/gi;
export const NAME_FALLBACK = "there";
const NAME_TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "prof", "sri", "shri", "smt"]);

/** True when the text asks for the member's name. */
export function hasNameToken(text: string | null | undefined): boolean {
  return typeof text === "string" && /\{\s*name\s*\}/i.test(text);
}

/** "Dr. Neil Basu" → "Neil"; "" / null → null. At most 30 characters, no control characters. */
export function firstNameOf(fullName: unknown): string | null {
  if (typeof fullName !== "string") return null;
  const words = fullName.replace(/[\u0000-\u001f\u007f]/g, " ").trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && NAME_TITLES.has(words[0].replace(/\.$/, "").toLowerCase())) words.shift();
  const w = (words[0] ?? "").replace(/[{}]/g, "");
  return w ? Array.from(w).slice(0, 30).join("") : null;
}

/** Put the member's first name where {name} is written. */
export function fillName(text: string, firstName: string | null | undefined): string {
  const name = typeof firstName === "string" && firstName.trim() ? firstName.trim() : null;
  return text.replace(NAME_TOKEN, (_m: string, at: number) =>
    name ?? (at === 0 ? NAME_FALLBACK[0].toUpperCase() + NAME_FALLBACK.slice(1) : NAME_FALLBACK));
}
