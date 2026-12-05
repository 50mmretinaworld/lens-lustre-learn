/**
 * RATCHET — ONE way to answer a photo tag (Owner 5 Dec 2026: the ✓ / ✕ on "X tagged you in a photo" become
 * Approve / Remove, the same way friend requests became Confirm / Reject).
 *
 * Every screen that answers a tag (sets post_tags status 'approved' / 'declined' through respondToTag /
 * onRespondTag) must draw <PhotoTagButtons> (central <Button>, "Approve" + "Remove") and no icon buttons of its own.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const ONE = "src/components/social/PhotoTagButtons.tsx";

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

// a screen "answers a tag" when it calls the answer with a decision
const ANSWERS = /\b(respondToTag|onRespondTag!?)\(\s*group\s*,\s*"(approved|declined)"/;

describe("ONE photo-tag answer: Approve + Remove (central Button)", () => {
  it("the one piece uses the central Button, primary Approve + secondary Remove", () => {
    const one = readFileSync(join(ROOT, ONE), "utf8");
    expect(one).toMatch(/from "@\/components\/ui\/button"/);
    expect(one).toMatch(/t\("tag\.approve", "Approve"\)/);
    expect(one).toMatch(/t\("tag\.remove", "Remove"\)/);
    expect(one).toMatch(/variant="secondary"/);
  });

  it("every language has the words", () => {
    for (const lang of ["", ".hi", ".bn", ".gu", ".mr", ".ta", ".te"]) {
      const s = readFileSync(join(SRC, `i18n/translations${lang}.ts`), "utf8");
      for (const k of ["tag.approve", "tag.remove", "notifications.approve_tag", "notifications.remove_tag"]) {
        expect(s, `translations${lang}.ts lacks ${k}`).toContain(`"${k}":`);
      }
    }
  });

  it("every screen that answers a tag draws <PhotoTagButtons>", () => {
    const answering = files.filter((f) => f.rel !== ONE && ANSWERS.test(f.src));
    const rels = answering.map((f) => f.rel);
    // the known places must be found (the detector still works); any NEW one must join the rule below
    for (const known of ["src/components/NotificationBell.tsx", "src/components/notifications/CentreNotificationRow.tsx"]) {
      expect(rels).toContain(known);
    }
    const without = answering.filter((f) => !/<PhotoTagButtons\b/.test(f.src)).map((f) => f.rel);
    expect(without, "these screens answer photo tags with their own buttons").toEqual([]);
  });

  it("no screen wires a tag answer into a hand-made button", () => {
    const own = files.filter((f) => f.rel !== ONE).flatMap((f) =>
      [...f.src.matchAll(/<button[^>]*onClick=\{[^}]*\b(respondToTag|onRespondTag)\b/g)].map((m) => `${f.rel}: ${m[0].slice(0, 90)}`),
    );
    expect(own).toEqual([]);
  });
});
