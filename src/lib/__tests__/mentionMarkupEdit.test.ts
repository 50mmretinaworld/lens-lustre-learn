/**
 * A2 (Owner, 3 Dec 2026: "clicked 'Photographers' to delete, it deleted 'honoured'").
 *
 * The comment box rebuilds its stored text from what the BROWSER did to the textarea,
 * never from react-mentions' remembered caret. Measured before this rule: 33 of 192
 * random edits wrong (spell-check / autocorrect replacements garbled text on staging:
 * "the 5 50mm", "PHOTO and and more more"); after: 0 of 192 (tools/uishot/textbox-stress.mjs).
 *
 *   1  every kind of edit maps exactly (typing, paste, Backspace, Delete, replace, autocorrect)
 *   2  a tag the edit reaches into goes whole; an edit next to a tag leaves it intact
 *   3  ratchet: MentionInput takes the browser's result and places the @ list by measured room
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyPlainEdit, plainChange, plainOf } from "@/lib/mentionMarkupEdit";

const M = "Dear Photographers, honoured by @[Amara Okonkwo](u1) and @[@all](all) today.";
// plain: "Dear Photographers, honoured by Amara Okonkwo and @all today."
const P = plainOf(M);

/** What the browser does to the visible text: replace [a,b) with `ins`, caret after it. */
function browser(plain: string, a: number, b: number, ins: string) {
  return { text: plain.slice(0, a) + ins + plain.slice(b), caret: a + ins.length };
}

describe("1 — the stored text follows the browser exactly", () => {
  it("shows tags as names", () => {
    expect(P).toBe("Dear Photographers, honoured by Amara Okonkwo and @all today.");
  });

  it("deleting a selected word removes THAT word (the Owner's case)", () => {
    const a = P.indexOf("Photographers"), b = a + "Photographers".length;
    const { text, caret } = browser(P, a, b, "");
    const r = applyPlainEdit(M, text, caret);
    expect(r.markup).toBe("Dear , honoured by @[Amara Okonkwo](u1) and @[@all](all) today.");
    expect(r.plain).toBe(text);
  });

  it("a word replaced by spell-check / autocorrect (no select event at all)", () => {
    const a = P.indexOf("honoured"), b = a + "honoured".length;
    const { text, caret } = browser(P, a, b, "selected");
    expect(applyPlainEdit(M, text, caret).markup).toBe("Dear Photographers, selected by @[Amara Okonkwo](u1) and @[@all](all) today.");
  });

  it("typing, Backspace and Delete in the middle, after the tags", () => {
    const at = P.indexOf("today");
    let t = browser(P, at, at, "all of ");
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured by @[Amara Okonkwo](u1) and @[@all](all) all of today.");
    t = browser(P, at - 1, at, ""); // Backspace before "today"
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured by @[Amara Okonkwo](u1) and @[@all](all)today.");
    const del = P.slice(0, at) + P.slice(at + 1); // Delete: caret stays at `at`
    expect(applyPlainEdit(M, del, at).markup).toBe("Dear Photographers, honoured by @[Amara Okonkwo](u1) and @[@all](all) oday.");
  });

  it("multi-line paste with emoji, quotes and tabs lands at the caret", () => {
    const at = P.indexOf("honoured");
    const paste = "“Light & Shadow” 📷\n• Prize:\ta badge\n";
    const t = browser(P, at, at, paste);
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe(M.replace("honoured", paste + "honoured"));
  });

  it("repeated letters: the change sits where the caret is", () => {
    // "ll" in "all": Backspace after the 2nd l
    const s = "small hall";
    const t = browser(s, 9, 10, "");
    expect(plainChange(s, t.text, t.caret)).toEqual({ from: 9, removedEnd: 10, insert: "" });
  });
});

describe("2 — tags", () => {
  it("Backspace at the end of a tag removes the whole tag, nothing else", () => {
    const end = P.indexOf("Amara Okonkwo") + "Amara Okonkwo".length;
    const t = browser(P, end - 1, end, "");
    const r = applyPlainEdit(M, t.text, t.caret);
    expect(r.markup).toBe("Dear Photographers, honoured by  and @[@all](all) today.");
    expect(r.caret).toBe(P.indexOf("Amara"));
  });

  it("typing inside a name removes that tag (it can no longer point at the person)", () => {
    const mid = P.indexOf("Okonkwo");
    const t = browser(P, mid, mid, "X");
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured by X and @[@all](all) today.");
  });

  it("typing right before or right after a tag keeps it", () => {
    const start = P.indexOf("@all");
    let t = browser(P, start, start, "and ");
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured by @[Amara Okonkwo](u1) and and @[@all](all) today.");
    const end = start + "@all".length;
    t = browser(P, end, end, "!");
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured by @[Amara Okonkwo](u1) and @[@all](all)! today.");
  });

  it("a tag at the very start survives an edit after it", () => {
    const m = "@[Amara Okonkwo](u1) hello";
    const p = plainOf(m);
    const t = browser(p, p.length, p.length, "!");
    expect(applyPlainEdit(m, t.text, t.caret).markup).toBe("@[Amara Okonkwo](u1) hello!");
  });

  it("selecting across a tag and deleting removes the tag with the text", () => {
    const a = P.indexOf("by"), b = P.indexOf("and");
    const t = browser(P, a, b, "");
    expect(applyPlainEdit(M, t.text, t.caret).markup).toBe("Dear Photographers, honoured and @[@all](all) today.");
  });
});

describe("3 — ratchet: the one comment box uses this rule", () => {
  const src = readFileSync(join(process.cwd(), "src/components/MentionInput.tsx"), "utf8");
  it("takes the browser's result, not the library's guess", () => {
    expect(src).toMatch(/applyPlainEdit\(value, el\.value, el\.selectionEnd\)/);
    expect(src).toMatch(/el\.value !== plainOf\(value\)/);
  });
  it("opens the @ list upward only where it fits (measured), and clears the caret line downward", () => {
    expect(src).toMatch(/forceSuggestionsAboveCursor=\{listAbove\}/);
    expect(src).not.toMatch(/^\s*forceSuggestionsAboveCursor\s*$/m);
    expect(src).toMatch(/marginTop: listAbove \? 0 : TEXT_LAYER_PX\.lineHeight \+ 4/);
  });
});
