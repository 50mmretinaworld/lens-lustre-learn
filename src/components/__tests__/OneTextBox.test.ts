/**
 * THE ONE TEXT BOX — central control (Owner, 3 Dec 2026: "like Meta, exactly, all over the site,
 * one single method … you always build without central control, that is why it always breaks").
 *
 *   1  the old two-layer box (react-mentions) is gone — not imported, not installed
 *   2  only TextComposer creates a text box; every other screen USES TextComposer. The one other engine is RichEditor
 *      (articles: headings, photos, tables; Owner order 28 Dec 2026), and it too is made in one place only
 *   3  no screen builds a transparent-text overlay box (the two-layer design) again
 *   4  a tag is ONE block (token mode): the caret can never stand inside a name
 *   5  the stored text keeps its format: what goes in comes out unchanged
 *   6  the comment screens (new, reply, edit) use the one box
 *
 * Real-render walk: tools/uishot/textbox-stress.mjs (12 kinds of random member action).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { piecesToStored, storedToPieces, storedToVisible } from "@/lib/composerMarkup";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "__tests__" || n === "uiharness" ? [] : files(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const rel = (p: string) => relative(ROOT, p).replace(/\\/g, "/");
const ALL = files(SRC).map((p) => ({ path: rel(p), text: readFileSync(p, "utf8") }));

describe("1 — the old two-layer box is gone", () => {
  it("nothing imports react-mentions", () => {
    expect(ALL.filter((f) => /from ["']react-mentions["']/.test(f.text)).map((f) => f.path)).toEqual([]);
  });
  it("it is not installed", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty("react-mentions");
  });
});

describe("2 — one editor, used everywhere", () => {
  it("only TextComposer creates a text box, and only RichEditor an article editor", () => {
    const makers = ALL.filter((f) => /<LexicalComposer\b|createEditor\(/.test(f.text)).map((f) => f.path);
    expect(makers).toEqual(["src/components/composer/TextComposer.tsx", "src/components/editor/RichEditor.tsx"]);
  });
});

describe("3 — no overlay text box is ever built again", () => {
  it("no source draws transparent text over a textarea", () => {
    const off = ALL.filter((f) => /<textarea|<Textarea/.test(f.text) && /color:\s*["']transparent["']/.test(f.text)).map((f) => f.path);
    expect(off).toEqual([]);
  });
});

describe("4 — a tag is one block", () => {
  const node = readFileSync(join(SRC, "components/composer/TagNode.ts"), "utf8");
  it("token mode, no typing before/after inside it", () => {
    expect(node).toMatch(/setMode\("token"\)/);
    expect(node).toMatch(/canInsertTextBefore\(\): boolean \{\s*return false;/);
    expect(node).toMatch(/canInsertTextAfter\(\): boolean \{\s*return false;/);
  });
});

describe("5 — the stored text keeps its format", () => {
  const samples = [
    "",
    "plain",
    "Dear @[Amara Okonkwo](u1), and @[@all](all) and @[@followers](followers)!",
    "line one\nline two\n\n• item\t(tab) 😊 “quotes” — dash",
    "@[A](x)@[B](y) touching tags",
  ];
  for (const s of samples) {
    it(`round-trips: ${JSON.stringify(s).slice(0, 40)}`, () => {
      expect(piecesToStored(storedToPieces(s))).toBe(s);
    });
  }
  it("shows tags as names", () => {
    expect(storedToVisible("hi @[Amara Okonkwo](u1) @[@all](all)")).toBe("hi Amara Okonkwo @all");
  });
});

describe("6 — every comment, post and message box uses the one box", () => {
  for (const f of ["src/components/comments/CommentComposer.tsx", "src/components/comments/CommentThread.tsx", "src/components/WallPosts.tsx", "src/components/post/PostCard.tsx", "src/components/post/EditScheduledPostDialog.tsx", "src/components/video/VideoPostComposer.tsx", "src/components/messages/ChatPane.tsx", "src/components/messages/GroupChatPane.tsx"]) {
    it(f, () => {
      const t = readFileSync(join(ROOT, f), "utf8");
      // TextComposer, or LazyTextComposer (the same box, loaded on demand on first-download screens)
      expect(t).toMatch(/from "@\/components\/composer\/(Lazy)?TextComposer"/);
      expect(t).toMatch(/<(Lazy)?TextComposer\b/);
      // and no plain caption/comment box beside it
      expect(t).not.toMatch(/<Textarea[^>]*aria-label="Caption"/);
    });
  }
});
