/**
 * VID-7 / R-103 · Admin → Features: the pure half (labels, parsing, wording).
 *
 * The database stores a mode as 'off' | 'selected' | 'everyone'. The Owner's
 * words on the screen are "Off" / "Selected members" / "All members" (R-103);
 * this file is the only place the two vocabularies meet.
 *
 * Everything here is display logic. The SERVER decides (feature_set_mode checks
 * admin, refuses copyright_music_check On without the music-API key, writes one
 * audit row); a page that hides a control is never the enforcement.
 */
export type FeatureKey = "video_posts" | "video_ads" | "copyright_music_check" | "personal_feed" | "media_ladder_feed" | "media_private_photos" | "photo_upload_resume"
  | "photo_set_v2" | "competition_fullsize_purge" | "mention_groups" | "mention_all_blocked" | "feed_newest_first" | "floating_footer" | "magazine" | "review_card" | "marketplace" | "saved_login";
export type FeatureMode = "off" | "selected" | "everyone";

export const FEATURE_MODES: ReadonlyArray<{ mode: FeatureMode; label: string }> = [
  { mode: "off", label: "Off" },
  { mode: "selected", label: "Selected members" },
  { mode: "everyone", label: "All members" },
];

/** modeText: this switch's own words under the Off / Selected / All buttons (default: "Nobody can use it." …). */
export const FEATURE_INFO: Record<FeatureKey, { title: string; blurb: string; modeText?: Partial<Record<FeatureMode, string>> }> = {
  video_posts: { title: "Video posts", blurb: "Who can add a video to a post." },
  video_ads: { title: "Video ads", blurb: "Whether admins can add a video to an ad." },
  copyright_music_check: {
    title: "Copyright music check",
    blurb: "Checks the sound of every video before it can be posted. Cannot be switched on until the music-API key is set.",
  },
  personal_feed: {
    title: "Personal feed",
    blurb: "Who gets the new personal feed: friends and follows first, then posts matched to their interests and fair-share posts from less-seen photographers, with \"You're all caught up\". Everyone else keeps today's feed.",
  },
  media_ladder_feed: {
    title: "Light photos (600 / 1080 / 1440)",
    blurb: "Who sees photos as the small server-made copies (never larger than 1440 px) instead of the full original, on every post surface. Zoom and download still open the original. Turn on only when the coverage check is 100 %.",
  },
  media_private_photos: {
    title: "Private delivery for friends-only photos",
    blurb: "Who gets friends-only and only-me photos through the private address that needs a short-lived pass. Needs \"Light photos\" on, and the CDN route set up first.",
  },
  // S5 · the app reads site_settings photo_upload_resume; 20261103_0601 writes it from this switch.
  photo_upload_resume: {
    title: "Upload resume",
    blurb: "Photo and video uploads keep trying on a bad network and continue after the app is closed. Each post is published once.",
  },
  // Photo plan U1a–U4 (20261110_0100): the whole new photo experience, one switch.
  photo_set_v2: {
    title: "New photos (2048 / 1080 / 600 / 320 + camera details)",
    blurb: "Who gets the new photos: new uploads stored as 2048 (with your credit) / 1080 / 600 / 320 copies, camera details under photos, light grids, \"Save mobile data\", no member download (admins and judges keep it on competition entries). Old photos change only after the separate swap step.",
  },
  // Photo plan U6 (20261110_0103): read by the daily database job; only "All members" turns it on.
  competition_fullsize_purge: {
    title: "Delete competition full-size files",
    blurb: "When on (All members), a competition entry's full-size photo is deleted 30 days after the final results are published; the entry keeps its credited 2048 copy. Off = nothing is ever deleted. \"Selected members\" does nothing here.",
  },
  // @all / @followers (20261113_0100): the database decides; this is who may use the tags.
  mention_groups: {
    title: "@all and @followers",
    blurb: "Who can use the tags. @followers tells the writer's followers (any member, 3 times a day). @all tells every member (blue tick members only, once a day; in a comment only on their own post). Counts only when a post or comment is first posted, never on an edit. Members can switch these off in their notification settings.",
  },
  mention_all_blocked: {
    title: "Take @all away from a member",
    blurb: "Choose \"Selected members\" and add a member: that member keeps the blue tick but can no longer use @all. Off = nobody is blocked. Do not choose \"All members\" — that blocks @all for everyone.",
  },
  // Feed order (20261123_4600, Owner 2026-11-23 "Admin switch"): the server decides in get_feed_page.
  feed_newest_first: {
    title: "Feed order: Newest first",
    blurb: "Who gets the For you feed newest first: every post they may see, the newest at the top, nothing mixed in. Off = everyone keeps the Fair mix (the 3 newest posts first, then posts from less-seen photographers). Works in the installed apps too, no update needed.",
    modeText: {
      off: "Everyone gets the Fair mix (today's feed).",
      everyone: "Every member gets the feed newest first.",
    },
  },
  // App footer (20261126_6500, Owner 26 Nov 2026): src/lib/ui/footerStyle.ts reads it; apps only.
  floating_footer: {
    title: "App footer: floating",
    blurb: "Who sees the new footer in the Android and iPhone apps: thin floating bar, big beating 50mm button, smaller while scrolling down. The website never changes. Reaches the apps within a minute, once the app has the update.",
    modeText: {
      off: "Everyone keeps the classic footer.",
      everyone: "Every signed-in member gets the floating footer in the apps.",
    },
  },
  // Magazine (20261201_7400 magazine_open(), Owner 1 Dec 2026): the database hides every issue unless this lets the visitor in.
  magazine: {
    title: "Magazine: who can see it",
    blurb: "Who sees the Magazine menu entry and the published issues. Admins always see everything. \"All members\" here means everyone: members, signed-out visitors and Google. Changes reach the website within a few minutes.",
    modeText: {
      off: "Only admins can see the Magazine.",
      everyone: "Everyone can read published issues: members, signed-out visitors and Google.",
    },
  },
  // Review card (20261208_7900, Owner 8 Dec 2026): src/components/ReviewCardPrompt.tsx reads it; Android and iPhone apps only.
  review_card: {
    title: "Review card: Share your experience",
    blurb: "Who sees the \"Share your experience\" card in the Android and iPhone apps. It shows once, 2 days after a member first opens the app; \"Write a review\" opens Google Play's or Apple's own review box. \"Not now\" brings it back once after 14 days, then never again. Apps built before the card never show it. The website never shows it.",
    modeText: {
      off: "Nobody sees the review card.",
      everyone: "Every signed-in member sees the card once in the apps.",
    },
  },
  // Photo Marketplace (20261224_8000, Owner 24 Dec 2026): mp_seller_apply() and /marketplace/sell read it.
  marketplace: {
    title: "Photo Marketplace: who can see it",
    blurb: "Who sees the shop and its photo pages, and who can apply on \"Sell your photos\" (/marketplace/sell). Buyers pay on the website; the apps show the photos but do not sell. Keep it on Selected members until the lawyer has checked the seller agreement.",
    modeText: {
      off: "Nobody sees the marketplace.",
      everyone: "Everyone sees the shop, visitors too. Every signed-in member can apply to sell.",
    },
  },
  // Saved login (20261230_8400, Owner 30 Dec 2026): LogoutProvider asks, savedLogins.ts re-checks it on every tap.
  saved_login: {
    title: "Saved login: photo, name and one tap",
    blurb: "Who is asked \"Save your login on this device?\" when they log out. Next time they tap their name and are in, with no password. Admins, judges and other staff are never asked and always type the password. Turning it off also stops the logins already saved.",
    modeText: {
      off: "Nobody is asked. Everyone types the password after logging out.",
      everyone: "Every member is asked when they log out.",
    },
  },
};

export const NOTE_MAX = 500;
export const SEARCH_MIN = 2;

export function modeLabel(mode: string | null | undefined): string {
  return FEATURE_MODES.find((m) => m.mode === mode)?.label ?? String(mode ?? "—");
}

export interface FeatureMember { user_id: string; full_name: string | null; username: string | null; avatar_url: string | null; added_at: string; note: string | null }
export interface FeatureHistoryRow { at: string; actor: string | null; action: "mode" | "add" | "remove" | "mix"; old: string | null; new: string | null; user_id: string | null; note: string | null }
export interface FeatureState {
  feature: FeatureKey;
  mode: FeatureMode;
  note: string | null;
  updated_at: string | null;
  /** only meaningful for copyright_music_check */
  key_configured: boolean | null;
  members: FeatureMember[];
  history: FeatureHistoryRow[];
}

const FEATURES = new Set<string>(["video_posts", "video_ads", "copyright_music_check", "personal_feed", "media_ladder_feed", "media_private_photos", "photo_upload_resume",
  "photo_set_v2", "competition_fullsize_purge", "mention_groups", "mention_all_blocked", "feed_newest_first", "floating_footer", "magazine", "review_card", "marketplace", "saved_login"]);
const MODES = new Set<string>(["off", "selected", "everyone"]);

/** feature_admin_state() → cards. Unknown features / modes are dropped, never guessed. */
export function parseFeatureState(raw: unknown): FeatureState[] {
  if (!Array.isArray(raw)) return [];
  const out: FeatureState[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r.feature !== "string" || !FEATURES.has(r.feature)) continue;
    if (typeof r.mode !== "string" || !MODES.has(r.mode)) continue;
    out.push({
      feature: r.feature as FeatureKey,
      mode: r.mode as FeatureMode,
      note: typeof r.note === "string" ? r.note : null,
      updated_at: typeof r.updated_at === "string" ? r.updated_at : null,
      key_configured: typeof r.key_configured === "boolean" ? r.key_configured : null,
      members: Array.isArray(r.members) ? (r.members as FeatureMember[]).filter((m) => m && typeof m.user_id === "string") : [],
      history: Array.isArray(r.history) ? (r.history as FeatureHistoryRow[]).filter((h) => h && typeof h.at === "string") : [],
    });
  }
  return out;
}

/** Can this mode be chosen right now? (The server re-checks.) */
export function modeSelectable(feature: FeatureKey, mode: FeatureMode, keyConfigured: boolean | null): boolean {
  if (feature === "copyright_music_check" && mode !== "off") return keyConfigured === true;
  return true;
}

/** Has the admin changed anything that Save would write? */
export function isDirty(s: Pick<FeatureState, "mode" | "note">, draftMode: FeatureMode, draftNote: string): boolean {
  return s.mode !== draftMode || (s.note ?? "") !== draftNote.trim();
}

/** Server error → words an admin can act on. Codes are from 20261005_0004_vid7_feature_access.sql. */
export function featureErrorMessage(e: { message?: string } | null | undefined): string {
  const m = e?.message ?? "";
  if (m.includes("FEATURE-003")) return "The copyright music check can't be turned on yet — the music-API key isn't set.";
  if (m.includes("FEATURE-001")) return "Only an admin can change this.";
  if (m.includes("FEATURE-002")) return "That change isn't valid.";
  return "Couldn't save — try again.";
}

/** One audit row in plain words. `who` resolves a user id to a name (falls back to a short id). */
export function describeHistory(h: FeatureHistoryRow, who: (id: string | null) => string): string {
  const actor = who(h.actor);
  if (h.action === "mode") return `${actor} changed it from ${modeLabel(h.old)} to ${modeLabel(h.new)}`;
  if (h.action === "add") return `${actor} added ${who(h.user_id)}`;
  // S12-F6: the feed mix (feed_mix_set) — "circle 6 / suggested 2 / fair 2".
  if (h.action === "mix") return `${actor} changed the feed mix from ${h.old ?? "—"} to ${h.new ?? "—"}`;
  return `${actor} removed ${who(h.user_id)}`;
}

export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : "system";
}

/**
 * Two letters for a member's avatar when they have no photo (F-AUD-6): first +
 * last word of the name, else the first two of a one-word name or username,
 * else "?". Never empty — an empty circle reads as a loading glitch.
 */
export function memberInitials(m: { full_name: string | null; username: string | null }): string {
  const words = (m.full_name || m.username || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0];
  return letters.toUpperCase();
}
