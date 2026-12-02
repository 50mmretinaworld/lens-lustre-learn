/**
 * THE SEND BUTTON HAS TO BE BIG ENOUGH TO HIT.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS WRONG, measured on production 2026-08-03
 *
 * The owner reported that sending a comment in the installed app "is not working
 * fully". I typed into the real comment box on 50mmretina.com and measured the
 * button's bounding box:
 *
 *     tap target   24 x 24 px      (16 px icon + 4 px padding)
 *     icon         16 x 16 px
 *
 * Android's minimum touch target is 48 dp. iOS's is 44 pt. WCAG 2.5.5 (AAA) asks
 * for 44 x 44 CSS px; WCAG 2.2's 2.5.8 (AA) sets the absolute floor at 24 x 24 —
 * so the button was sitting EXACTLY on the legal minimum and at half of what
 * Android asks for, 8 px from the edge of a 36 px pill.
 *
 * An adult thumb contact patch is roughly 45 px across. People were not
 * mis-tapping through carelessness; the target was smaller than their finger.
 *
 * Two further defects in the same eight lines:
 *
 *   - no `type` attribute, so it defaulted to `type="submit"`. Harmless today
 *     because no comment box sits inside a <form> — a latent page reload the
 *     first time one does.
 *   - `onClick` only. This codebase already knows the Android WebView can fail
 *     to deliver a click after a tap that dismisses the keyboard — GlobalSearch
 *     uses `pointerdown` for exactly that reason. This button never got it.
 *
 * One component, MentionInput, backs all eight comment boxes in the app (feed,
 * post comments, replies, image engagement), so one fix covers every one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * This test reads the source rather than rendering, deliberately: jsdom reports
 * every element as 0 x 0, so a render-based assertion on size would be
 * meaningless and would pass no matter how small the button got.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "@/test-utils/sourceText";

const src = readFileSync(join(process.cwd(), "src/components/MentionInput.tsx"), "utf8");

/** The send button's JSX, comments stripped so a mention in prose cannot satisfy a check. */
const buttonJsx = (() => {
  const start = src.indexOf("showSendButton && value.trim()");
  expect(start, "the send button block moved — update this test").toBeGreaterThan(-1);
  return stripComments(src.slice(start, src.indexOf("</button>", start)));
})();

/** Tailwind h-11/w-11 = 2.75rem = 44px. h-4/w-4 = 1rem = 16px. */
const REM = 4; // px per Tailwind unit
const sizeOf = (cls: "h" | "w") => {
  const m = buttonJsx.match(new RegExp(`\\b${cls}-(\\d+)\\b`));
  return m ? Number(m[1]) * REM : 0;
};

describe("the comment send button is reachable with a thumb", () => {
  it("is at least 44px in both directions", () => {
    // 44 = iOS minimum and WCAG 2.5.5 AAA. Android asks 48dp; 44 is the
    // compromise that still sits cleanly on a 36px input pill.
    expect(sizeOf("h"), "send button height").toBeGreaterThanOrEqual(44);
    expect(sizeOf("w"), "send button width").toBeGreaterThanOrEqual(44);
  });

  it("is VISIBLY a button — a filled disc, not a bare icon", () => {
    // 2026-08-03, owner's verdict on the invisible-target fix: "button size
    // same as it was before." He was right — growing the tap zone while
    // leaving the picture identical is indistinguishable from doing nothing.
    // The affordance must be seen. Instagram draws a filled circle; so do we.
    expect(buttonJsx).toMatch(/rounded-full bg-primary/);
    expect(buttonJsx).toMatch(/<Send className="h-4 w-4/);
  });

  it("the visible disc is smaller than the tap target — the disc is looks, the 44px is touch", () => {
    // If someone ever makes the disc itself the button, 30px is back below
    // every platform minimum and the whole regression returns wearing paint.
    const disc = buttonJsx.match(/h-\[(\d+)px\] w-\[(\d+)px\]/);
    expect(disc, "expected an explicit disc size inside the button").not.toBeNull();
    expect(Number(disc![1])).toBeLessThan(44);
    expect(Number(disc![1])).toBe(Number(disc![2])); // a circle, not an oval
  });

  it("is type=button, so it can never submit a surrounding form", () => {
    expect(buttonJsx).toMatch(/type="button"/);
  });

  it("fires on pointerdown as well as click, for the Android WebView", () => {
    expect(buttonJsx).toMatch(/onPointerDown=/);
    expect(buttonJsx).toMatch(/onClick=/);
  });

  it("cannot post the same comment twice when both events arrive", () => {
    // The two handlers must share a guard. Without it, pointerdown + click on a
    // desktop browser would post a comment twice.
    const body = stripComments(src).replace(/\/\/.*$/gm, "");
    expect(body).toMatch(/sentRef/);
    expect(body).toMatch(/onSubmit\(\)/);
  });

  it("does not let typed text run underneath the button", () => {
    // Right padding on the input must clear the 44px button. react-mentions
    // overlays `input` and `highlighter`, so the two paddings must be identical
    // or every @mention pill drifts out of alignment.
    // Since A2 (2 Dec 2026) both layers spread the ONE textLayer(), so they
    // cannot differ; the right padding is TEXT_LAYER_PX.padRightWithSend.
    expect([...src.matchAll(/\.\.\.textLayer\(showSendButton\)/g)], "input and highlighter both use textLayer()").toHaveLength(2);
    const right = Number(src.match(/padRightWithSend:\s*(\d+)/)?.[1]);
    expect(right).toBeGreaterThanOrEqual(sizeOf("w"));
  });
});

describe("the box is multi-line, the way Instagram's is", () => {
  it("is a textarea, not a single-line input", () => {
    // react-mentions renders <input type="text"> when `singleLine` is set and
    // <textarea> when it is not. Instagram, Facebook and WhatsApp all use a
    // textarea for comments. Owner's decision, 2026-08-03.
    const body = stripComments(src).replace(/\/\/.*$/gm, "");
    expect(body).not.toMatch(/^\s*singleLine\s*$/m);
  });

  it("pins lineHeight identically on the input and the highlighter", () => {
    // THE TRAP. react-mentions overlays the textarea on the highlighter, and
    // the highlighter — being in normal flow — is what sets the box height.
    // Before this change lineHeight was set on the highlighter ONLY. On one
    // line that is invisible; the moment the text wraps, every @mention pill
    // drifts out of alignment and the measured height is wrong.
    // Since A2 (2 Dec 2026): ONE lineHeight in textLayer(), spread into both.
    expect(src).toMatch(/lineHeight:\s*`\$\{TEXT_LAYER_PX\.lineHeight\}px`/);
    expect([...src.matchAll(/\.\.\.textLayer\(showSendButton\)/g)]).toHaveLength(2);
  });

  it("caps its height so a long comment cannot push the composer off screen", () => {
    // The field accepts 2200 characters. Uncapped, that is a very tall box.
    //
    // Scoped to the style block BEFORE `suggestions:` on purpose — the @mention
    // dropdown has its own maxHeight and is a different thing. An earlier draft
    // of this test scooped that up and failed for the wrong reason.
    const boxStyles = src.slice(
      src.indexOf("control: {"),
      src.indexOf("suggestions: {"),
    );
    const caps = [...boxStyles.matchAll(/maxHeight:\s*"(\d+)px"/g)].map((m) => Number(m[1]));
    expect(caps.length, "expected a cap on the control and on the highlighter").toBe(2);
    expect(new Set(caps).size, "the two caps must agree or the overlay drifts").toBe(1);
  });

  it("centres the disc on the LAST LINE — the -4px is arithmetic, not taste", () => {
    // pill = 8+20+8 = 36px; last-line centre = 18px from the bottom at every
    // height. The 44px button's centre sits at bottom+22, so bottom must be
    // -4px for the disc to land at 18. `bottom-0` put it 4px high and its edge
    // poked out of a one-line pill — the owner caught it on sight.
    expect(buttonJsx).toMatch(/bottom-\[-4px\]/);
    expect(buttonJsx).not.toMatch(/bottom-0[^-]/);
    expect(buttonJsx).not.toMatch(/top-1\/2/); // centred-on-box floats into a paragraph when tall
  });

  it("anchors the button to the FIELD, not to the wrapper", () => {
    // CAUGHT IN A RENDERED SCREENSHOT, not by reading the code.
    //
    // The wrapper contains the field AND the character counter. While
    // `relative` sat on the wrapper, `bottom-0` resolved to the bottom of the
    // whole wrapper, so the send button hung outside the pill, below its
    // bottom-right corner. It looked broken and no unit test noticed, because
    // jsdom has no layout.
    //
    // The fix is a `relative` div wrapping ONLY the field. These assertions pin
    // that structure.
    const body = stripComments(src).replace(/\/\/.*$/gm, "");

    // the outer wrapper must NOT be the positioning context
    expect(body).toMatch(/className=\{`flex-1 mention-input-wrapper \$\{className\}`\}/);
    expect(body).not.toMatch(/className=\{`relative flex-1 mention-input-wrapper/);

    // ...and a relative box must sit between the wrapper and the field
    const wrapperAt = body.indexOf("mention-input-wrapper");
    const relativeAt = body.indexOf('<div className="relative">', wrapperAt);
    const fieldAt = body.indexOf("<MentionsInput", wrapperAt);
    expect(relativeAt, "expected a relative div after the wrapper").toBeGreaterThan(wrapperAt);
    expect(relativeAt, "the relative div must come BEFORE the field").toBeLessThan(fieldAt);

    // the counter must live OUTSIDE that relative box, or it is inside the
    // button's positioning context again
    const counterAt = body.indexOf("/ {maxLength}");
    const closeAt = body.lastIndexOf("</div>", counterAt);
    expect(closeAt, "the relative box must close before the counter").toBeGreaterThan(fieldAt);
  });
});

describe("the keyboard behaves like Instagram's", () => {
  /**
   * ⚠ THIS RULE WAS TIGHTENED, NOT DROPPED. (2026-08-28.)
   *
   * It used to read `expect(body).not.toMatch(/enterKeyHint/)` — the attribute
   * banned outright. The reasoning behind the ban was right and still is:
   * enterKeyHint="send" was correct while the box was single-line and the 24px
   * button was unusable, and once Enter began inserting a new line on touch
   * (2026-08-03) a key labelled "Send" would lie about what it does.
   *
   * But "never set it" also forbids setting it CORRECTLY. Absent means the
   * platform picks a label of its own, which is a guess rather than a fact, and
   * the owner asked on 2026-08-28 for the key to say what it does. So the
   * attribute is now derived from the same `(pointer: coarse)` state
   * handleKeyDown reads: "send" only where Enter really posts.
   *
   * What must never come back is the unconditional literal. That is what this
   * asserts now — the lie, not the attribute.
   */
  it("never labels the return key 'Send' where Enter does not send", () => {
    const body = stripComments(src).replace(/\/\/.*$/gm, "");

    // The banned shape: a flat "send" that ignores the device.
    expect(body, "a hardcoded Send label lies on every phone")
      .not.toMatch(/enterKeyHint="send"/);
    expect(body).not.toMatch(/enterKeyHint=\{"send"\}/);

    // The required shape: chosen by the same test the key handler uses.
    expect(body).toMatch(/enterKeyHint=\{coarse \? "enter" : "send"\}/);
  });

  it("reads the key label from the SAME media query as the key handler", () => {
    // If these two ever consult different things, the keyboard and the code
    // start disagreeing — which is the whole failure this pair prevents.
    const body = stripComments(src).replace(/\/\/.*$/gm, "");
    expect(body).toMatch(/matchMedia\("\(pointer: coarse\)"\)/);
    expect(body).toMatch(/setCoarse\(mq\.matches\)/);
  });

  it("capitalises the first letter of a comment", () => {
    expect(src).toMatch(/autoCapitalize="sentences"/);
  });

  it("only submits on Enter when the pointer is not a finger", () => {
    // Phones have no Shift key. If Enter posted on touch, a member could never
    // write a second line — which would defeat the whole point of the change.
    const body = stripComments(src).replace(/\/\/.*$/gm, "");
    expect(body).toMatch(/\(pointer:\s*coarse\)/);
    expect(body).toMatch(/if\s*\(isTouch\(\)\)\s*return/);
    expect(body).toMatch(/if\s*\(e\.shiftKey\)\s*return/);
  });
});
