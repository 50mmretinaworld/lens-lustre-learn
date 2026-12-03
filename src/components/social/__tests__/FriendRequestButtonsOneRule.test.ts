/**
 * RATCHET — ONE way to answer a friend request (Owner 3 Dec 2026: "Confirm and Reject button — as per central
 * button style", after the bell still showed ✓ / ✕ icons).
 *
 * Every screen that can ACCEPT a received friend request must draw <FriendRequestButtons> (central <Button>,
 * "Confirm" + "Reject") and nothing else: no ✓/✕ icon buttons, no "Accept" pills of its own.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const ONE = "src/components/social/FriendRequestButtons.tsx";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "__tests__" || name === "node_modules") continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}
const files = walk(SRC).map((p) => ({ rel: relative(ROOT, p).replace(/\\/g, "/"), src: readFileSync(p, "utf8") }));

// a screen "answers a request" when it calls an accept action
const ACCEPTS = /\b(acceptFriend|acceptFriendRequest|acceptRequest|handleAccept)\b|handleFriendAction\([^)]*"accept"|onAnswerFriendRequest!?\(/;

describe("ONE friend-request answer: Confirm + Reject (central Button)", () => {
  it("the one piece uses the central Button, primary Confirm + secondary Reject", () => {
    const one = readFileSync(join(ROOT, ONE), "utf8");
    expect(one).toMatch(/from "@\/components\/ui\/button"/);
    expect(one).toMatch(/t\("dash\.accept", "Confirm"\)/);
    expect(one).toMatch(/t\("dash\.decline", "Reject"\)/);
    expect(one).toMatch(/variant="secondary"/);
  });

  it("English words are Confirm / Reject", () => {
    const en = readFileSync(join(SRC, "i18n/translations.ts"), "utf8");
    expect(en).toMatch(/"dash\.accept": "Confirm"/);
    expect(en).toMatch(/"dash\.decline": "Reject"/);
  });

  it("every screen that accepts a request draws <FriendRequestButtons>", () => {
    const answering = files.filter((f) => f.rel !== ONE && ACCEPTS.test(f.src));
    // the known places must all be found (the detector still works); any NEW one must join the rule below
    const rels = answering.map((f) => f.rel);
    for (const known of [
      "src/components/FriendFollowActions.tsx",
      "src/components/NotificationBell.tsx",
      "src/components/ReactorFriendAction.tsx",
      "src/components/discover/DiscoverCard.tsx",
      "src/components/notifications/CentreNotificationRow.tsx",
      "src/pages/Dashboard.tsx",
      "src/pages/Friends.tsx",
    ]) expect(rels).toContain(known);
    const without = answering.filter((f) => !/<FriendRequestButtons\b/.test(f.src)).map((f) => f.rel);
    expect(without, "these screens answer friend requests with their own buttons").toEqual([]);
  });

  it("no screen draws its own accept/decline control", () => {
    const own = files.filter((f) => f.rel !== ONE).flatMap((f) => {
      const hits: string[] = [];
      // an accept/decline call wired straight into a hand-made button
      for (const m of f.src.matchAll(/<button[^>]*onClick=\{[^}]*\b(acceptFriend|declineFriend|acceptFriendRequest|acceptRequest|declineRequest|handleAccept)\b[\s\S]{0,40}?>/g)) hits.push(`${f.rel}: ${m[0].slice(0, 90)}`);
      if (/t\("dash\.(accept|decline)"\)/.test(f.src)) hits.push(`${f.rel}: uses the Confirm/Reject words outside the one piece`);
      return hits;
    });
    expect(own).toEqual([]);
  });

  it("a request with a notification row is answered ON the row; the bell box only lists the rest", () => {
    const row = readFileSync(join(SRC, "components/notifications/CentreNotificationRow.tsx"), "utf8");
    expect(row).toMatch(/group\.type === "friend_request" && !!actorId && friendRequestPending/);
    const bell = readFileSync(join(SRC, "components/NotificationBell.tsx"), "utf8");
    expect(bell).toMatch(/friendRequests\.filter\(\(fr\) => !rowIds\.has\(fr\.requester_id\)\)/);
  });
});
