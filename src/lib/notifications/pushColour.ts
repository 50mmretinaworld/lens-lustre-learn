/**
 * 7850 · ADMIN PUSH COLOURS (Owner 6 Dec 2026: "Colour + push into bell").
 *
 * The one client rule for a push colour. The server rule is push_colour_check (SQL 7850) and the
 * send function's copy is pushColour in supabase/functions/_shared/broadcastMessage.ts — all three
 * accept exactly '#rrggbb' and store it lower case; anything else means "normal colour".
 *
 * Where the colours show:
 *   bell (web + app)      a coloured admin push is drawn on a dark card in BOTH themes, so a bright
 *                         green or yellow stays readable on the white light-mode page.
 *   Android phone shade   from the next app build (PushRichNotifier reads data.title_color/body_color).
 *   iPhone / browser push never — those are drawn by the system in its own colours.
 */

export function pushColour(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}

/** The ready-made choices in Admin → Push. "" = normal colour. */
export const PUSH_COLOURS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "Normal" },
  { value: "#22c55e", label: "Bright green" },
  { value: "#facc15", label: "Yellow" },
  { value: "#f97316", label: "Orange" },
  { value: "#ef4444", label: "Red" },
  { value: "#38bdf8", label: "Sky blue" },
  { value: "#e879f9", label: "Pink" },
  { value: "#ffffff", label: "White" },
];

/** The card a coloured push is drawn on (bell + admin preview): dark in both themes. */
export const PUSH_CARD_BG = "#18181b";

/** True when the push carries at least one colour — the bell then uses the dark card. */
export function hasPushColour(title: unknown, body: unknown): boolean {
  return pushColour(title) !== null || pushColour(body) !== null;
}
