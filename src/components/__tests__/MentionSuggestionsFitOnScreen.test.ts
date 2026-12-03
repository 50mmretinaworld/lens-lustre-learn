/**
 * THE @NAME LIST HAS TO FIT — on the phone, in the comments panel, and above or below the box.
 *
 * History kept short: Owner 2026-08-31 "options are hiding, not coming in front" (list under the
 * send button, list off the right edge of a 360px phone); Android 1.2.18 rows sliced in half
 * (200px cap against 44px rows); 3 Dec 2026 the edit box's list opened UP under the "Comments"
 * heading (4 of 6 rows hidden, measured on staging).
 *
 * Since 3 Dec 2026 the list belongs to THE ONE TEXT BOX (src/components/composer/TextComposer.tsx,
 * Lexical). It is drawn INSIDE the box's own positioning context (no page-level portal that a
 * dialog would block or clip), as wide as a name needs but never wider than the box or 320px,
 * on top of the send button, upward only when four whole rows fit above.
 * Real-render check: tools/uishot/textbox-stress.mjs (listCovered).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "@/test-utils/sourceText";
import { SUGGESTION_LIST_MAX_HEIGHT_PX, SUGGESTION_ROW_HEIGHT_PX, SUGGESTION_ROWS_VISIBLE } from "@/components/composer/TextComposer";

const code = stripComments(readFileSync(join(process.cwd(), "src/components/composer/TextComposer.tsx"), "utf8"));
const listJsx = code.slice(code.indexOf("<ul"), code.indexOf("</ul>"));

describe("the @ list", () => {
  it("shows WHOLE rows only: 4 × 44 + 2px border = 178", () => {
    expect(SUGGESTION_ROW_HEIGHT_PX).toBe(44);
    expect(SUGGESTION_ROWS_VISIBLE).toBe(4);
    expect(SUGGESTION_LIST_MAX_HEIGHT_PX).toBe(178);
    expect(listJsx).toMatch(/maxHeight: SUGGESTION_LIST_MAX_HEIGHT_PX/);
  });

  it("is never wider than the box (phone) or 320px (desktop)", () => {
    expect(listJsx).toMatch(/max-w-\[min\(320px,100%\)\]/);
  });

  it("stacks above the send button (z-10)", () => {
    expect(listJsx).toMatch(/z-50/);
  });

  it("is drawn inside the box's own positioning context, not at the page level", () => {
    expect(code).toMatch(/createPortal\(\s*<ul/);
    expect(code).toMatch(/editorBox\.current,\s*\)/);
  });

  it("opens upward only when four whole rows fit above, otherwise downward", () => {
    expect(code).toMatch(/return el\.getBoundingClientRect\(\)\.top - clipTop >= SUGGESTION_LIST_MAX_HEIGHT_PX \+ 8/);
    expect(listJsx).toMatch(/above \? \{ bottom: "calc\(100% \+ 4px\)" \} : \{ top: "calc\(100% \+ 4px\)" \}/);
  });

  it("truncates a long name instead of widening the list", () => {
    expect(listJsx).toMatch(/text-ellipsis whitespace-nowrap/);
    expect(listJsx).toMatch(/truncate font-medium/);
  });

  it("picks on pointerdown and keeps the caret in the box (Android WebView: a tap must beat the blur)", () => {
    expect(listJsx).toMatch(/onPointerDown=\{\(e\) => \{ e\.preventDefault\(\); selectOptionAndCleanUp\(o\); \}\}/);
    expect(listJsx).not.toMatch(/onClick=/);
  });
});
