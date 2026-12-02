// @followers and @all (Owner 2026-11-12, plan PLAN-2026-11-12-mention-all-followers.md).
//
// ONE list of group tags, offered by BOTH @mention lists — the caption box
// (useCaptionMentions) and the comment box (MentionInput) — so they can never
// offer different things. The app only OFFERS the tags: the server reads the
// saved text and decides (verified rule, daily limits, once per post). A
// hacked app that writes "@all" without the right gets nothing.
//
// Stored like a person mention: @[@all](all), @[@followers](followers).
// "all" / "followers" are reserved names, never a member id.

export type GroupMentionId = "all" | "followers";

export interface GroupMention {
  id: GroupMentionId;
  /** What is inserted and shown, with its "@". */
  display: string;
  /** One line under the tag in the list. */
  hint: string;
  group: true;
  avatar_url: null;
  /** Today's allowance is used up: shown greyed with the reason, never inserted. */
  usedUp?: boolean;
}

/** The hint a used-up tag shows instead of its normal one (Owner 2 Dec: a tag that silently vanished read as a bug). */
export const USED_UP_HINT = "Used today · again tomorrow";

export const GROUP_MENTIONS: readonly GroupMention[] = [
  { id: "followers", display: "@followers", hint: "Tag your followers", group: true, avatar_url: null },
  { id: "all", display: "@all", hint: "Tag everyone", group: true, avatar_url: null },
];

let state = { on: false, canAll: false, allLeft: 0, followersLeft: 0 };

/** Set from mention_groups_me() (groupMentionsLoad.ts). Off = no group tags offered. */
export function setGroupMentions(next: { on: boolean; canAll: boolean; allLeft: number; followersLeft: number }): void {
  state = { ...next };
}

/** Group tags matching what was typed after "@" ("" = just "@"). @all only for a verified member.
 *
 *  A tag with none left today is STILL LISTED, greyed with USED_UP_HINT, and can never be inserted
 *  (both lists check `usedUp` on pick). It used to be dropped from the list silently, so after one
 *  @all in a day the Owner saw it "missing on edit and on a first post" (2 Dec, A2) — the rule was
 *  right, hiding it was not. The server still refuses at save time either way. */
export function groupMentionOptions(query: string): GroupMention[] {
  if (!state.on) return [];
  const q = query.trim().toLowerCase().replace(/^@/, "");
  return GROUP_MENTIONS.filter((g) => g.id.startsWith(q) && (g.id !== "all" || state.canAll)).map((g) => {
    const left = g.id === "all" ? state.allLeft : state.followersLeft;
    return left > 0 ? g : { ...g, usedUp: true, hint: USED_UP_HINT };
  });
}

/** A group tag that is used up today and appears more often in `next` (stored markup) than in `prev`. */
export function newlyAddedUsedUpGroup(prev: string, next: string): GroupMentionId | null {
  for (const g of groupMentionOptions("")) {
    if (!g.usedUp) continue;
    const tag = `@[${g.display}](${g.id})`;
    if (next.split(tag).length > prev.split(tag).length) return g.id;
  }
  return null;
}

export const isGroupMention = (s: { group?: boolean } | null | undefined): s is GroupMention => s?.group === true;

/** "all" / "followers" in a stored mention @[..](id) — a group tag, not a member id. */
export const isGroupMentionId = (id: string): boolean => id === "all" || id === "followers";
