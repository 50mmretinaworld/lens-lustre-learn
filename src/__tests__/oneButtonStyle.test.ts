import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * ONE BUTTON STYLE (Owner 30 Nov 2026: "button somewhere round corner somewhere sharp corner?? central policy one
 * button style"). On the account pages every button is the shared <Button> (components/ui/button: rounded-md, one
 * height scale) or the shared chip style `chipCls` (components/settings/SettingsSection). No spaced capital-letter
 * labels and no square corners.
 *
 * This is a ratchet: a file listed here may never go back. Add a page to COVERED when it is moved onto the shared
 * pieces; never remove one.
 */
const COVERED = [
  "src/pages/Dashboard.tsx",
  "src/pages/EditProfile.tsx",
  "src/components/account/AccountHome.tsx",
  "src/components/settings/SettingsSection.tsx",
  "src/components/settings/AppPreferencesSettings.tsx",
  "src/components/settings/SaveMobileDataSetting.tsx",
  "src/components/settings/BlockedUsersSection.tsx",
  "src/components/settings/DeleteAccountSection.tsx",
  "src/components/ActiveDevices.tsx",
  "src/components/profile/ProfileAnalytics.tsx",
  "src/components/ProfileCompletionBar.tsx",
];

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("one button style on the account pages", () => {
  for (const file of COVERED) {
    const src = strip(readFileSync(file, "utf8"));
    const classes = [...src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{cn\(([^)]*)\)\})/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");

    it(`${file}: no spaced capitals, no square corners`, () => {
      const bad = classes.filter((c) => /\buppercase\b|tracking-\[|\brounded-sm\b|\brounded-none\b/.test(c));
      expect(bad).toEqual([]);
    });

    it(`${file}: a hand-drawn bordered button must use the shared Button or chipCls`, () => {
      // A raw <button …> whose own class list draws a bordered, padded box is a home-made button.
      // The opening tag can hold `() =>` in onClick, so take everything up to the button's own text/children:
      // from `<button` to the first `>` that ends a line (or `</button>`), capped at 800 chars.
      const raw = [...src.matchAll(/<button\b[\s\S]{0,800}?(?:>\s*\n|<\/button>)/g)].map((m) => m[0]);
      const homeMade = raw.filter((tag) => {
        const cls = /className="([^"]*)"/.exec(tag)?.[1] ?? /className=\{`([^`]*)`\}/.exec(tag)?.[1] ?? "";
        return /\bborder\b/.test(cls) && /\bpx-\d/.test(cls) && !/chipCls\(/.test(tag);
      });
      expect(homeMade).toEqual([]);
    });
  }
});
