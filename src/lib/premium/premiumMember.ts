/** What a Premium Member card shows, worked out once (PremiumMemberCard reads these). */
import { memberPhotoSrc } from "@/lib/photoProtection";
import { photoSetMarker } from "@/lib/imageLadder";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 2026" from the honour date (UTC); null when there is none or it is not a date. */
export function honouredLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The tick card (Owner-approved wording, web and app — keep VERBATIM). */
export const VERIFIED_CARD_TITLE = "Verified Photographer";
export const VERIFIED_CARD_LINK_TEXT = "See all Verified Photographers";
export const PREMIUM_MEMBERS_PATH = "/premium-members";

/** "{Name} was honoured by the 50mm Retina World curators in {Mon YYYY}. This tick cannot be requested or bought." — the date clause left out when unknown. */
export function verifiedTickMessage(name: string, assignedAt: string | null | undefined): string {
  const when = honouredLabel(assignedAt);
  return `${name} was honoured by the 50mm Retina World curators${when ? ` in ${when}` : ""}. This tick cannot be requested or bought.`;
}

/**
 * The feed's "Meet our Premium Members" row turns by one place every day
 * (Owner 11 Dec 2026: "Fix both"), so each Premium Member gets a day at the
 * front instead of the newest honours always leading. Same order for everyone
 * on the same day (UTC); the /premium-members page keeps honour-date order.
 */
export function rotateDaily<T>(list: readonly T[], now: Date = new Date()): T[] {
  const n = list.length;
  if (n < 2) return [...list];
  const day = Math.floor(now.getTime() / 86_400_000);
  const start = ((day % n) + n) % n;
  return [...list.slice(start), ...list.slice(0, start)];
}

/** The card's photo: a set photo's 600 copy; an old photo's stored thumbnail, else the photo itself. */
export function premiumPhotoSrc(m: { photo_url: string | null; thumb_url: string | null }): string | null {
  const p = m.photo_url;
  if (p && photoSetMarker(p)) return memberPhotoSrc(p, 600);
  return m.thumb_url ?? p;
}
