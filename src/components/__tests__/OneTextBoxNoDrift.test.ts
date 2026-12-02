/**
 * A2 — ONE TEXT BOX, AND ITS TWO LAYERS NEVER DRIFT (Owner, 2 Dec 2026:
 * "fixed many times, not solved").
 *
 * The comment box draws its letters on one layer and takes the caret,
 * selection and Backspace on a transparent textarea above it. When the two
 * break lines at different places the member edits text they cannot see.
 * Measured cause 2 Dec: the textarea's desktop scrollbar (1206 vs 1216px).
 *
 *   1  only MentionInput.tsx may use react-mentions (one box, no second copy)
 *   2  no other source file builds a transparent-text overlay textarea
 *   3  both layers take their line-breaking rules from the ONE textLayer()
 *   4  the textarea shows no scrollbar (inline + ::-webkit-scrollbar rule)
 *   5  a used-up @all / @followers is listed with its reason, never dropped
 *
 * Real-render proof: tools/uishot/textbox-drift.mjs (scrollbars ON).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { setGroupMentions, groupMentionOptions, newlyAddedUsedUpGroup, USED_UP_HINT } from "@/lib/groupMentions";

const ROOT = join(__dirname, "..", "..", "..");
const SRC = join(ROOT, "src");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      sourceFiles(p, out);
    } else if (/\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe("A2 — one text box, no drift between its layers", () => {
  const files = sourceFiles(SRC);
  const rel = (p: string) => p.slice(ROOT.length + 1).replace(/\\/g, "/");

  it("1 · only MentionInput.tsx imports react-mentions", () => {
    const users = files.filter((f) => /from\s+["']react-mentions["']/.test(readFileSync(f, "utf8"))).map(rel);
    expect(users).toEqual(["src/components/MentionInput.tsx"]);
  });

  it("2 · no other file hides a textarea's text under a drawn copy", () => {
    const offenders = files
      .filter((f) => !f.endsWith("MentionInput.tsx"))
      .filter((f) => {
        const s = readFileSync(f, "utf8");
        return /caretColor|caret-color/.test(s) && /color:\s*["']transparent["']/.test(s);
      })
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("3 · input and highlighter both spread textLayer(), and nothing re-sets their line-breaking keys", () => {
    const s = read("src/components/MentionInput.tsx");
    const input = s.slice(s.indexOf("input: {"), s.indexOf("highlighter: {"));
    const hl = s.slice(s.indexOf("highlighter: {"), s.indexOf("suggestions: {"));
    for (const block of [input, hl]) {
      expect(block).toContain("...textLayer(showSendButton)");
      expect(block).not.toMatch(/\n\s*(padding|lineHeight|letterSpacing|whiteSpace|wordBreak|overflowWrap|wordWrap|fontSize|fontFamily|fontWeight):/);
    }
    expect(s).toMatch(/scrollbarWidth:\s*"none"/);
  });

  it("4 · the textarea scrollbar is hidden in CSS for every engine", () => {
    const css = read("src/index.css");
    expect(css).toMatch(/\.mention-input-wrapper textarea\s*\{[^}]*scrollbar-width:\s*none/);
    expect(css).toMatch(/\.mention-input-wrapper textarea::-webkit-scrollbar\s*\{[^}]*display:\s*none/);
  });

  describe("5 · @all / @followers when today's allowance is used up", () => {
    beforeEach(() => setGroupMentions({ on: true, canAll: true, allLeft: 0, followersLeft: 2 }));

    it("is still listed, greyed with the reason", () => {
      const all = groupMentionOptions("").find((g) => g.id === "all");
      expect(all?.usedUp).toBe(true);
      expect(all?.hint).toBe(USED_UP_HINT);
      expect(groupMentionOptions("").find((g) => g.id === "followers")?.usedUp).toBeUndefined();
    });

    it("is never inserted (a new used-up tag is caught; one already in an edited comment is not)", () => {
      expect(newlyAddedUsedUpGroup("hi ", "hi @[@all](all) ")).toBe("all");
      expect(newlyAddedUsedUpGroup("hi @[@all](all) ", "hi @[@all](all) x")).toBeNull();
      expect(newlyAddedUsedUpGroup("hi ", "hi @[@followers](followers) ")).toBeNull();
    });

    it("feature off or not verified: @all not offered at all (unchanged)", () => {
      setGroupMentions({ on: false, canAll: true, allLeft: 1, followersLeft: 1 });
      expect(groupMentionOptions("")).toEqual([]);
      setGroupMentions({ on: true, canAll: false, allLeft: 1, followersLeft: 1 });
      expect(groupMentionOptions("").map((g) => g.id)).toEqual(["followers"]);
    });
  });
});
