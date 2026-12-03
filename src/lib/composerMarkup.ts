/**
 * The stored text of the ONE text box (src/components/composer/TextComposer.tsx), as pieces.
 *
 * Stored text is what the database has always held: plain text with tags written as
 * `@[Name](member-id)` or `@[@all](all)` / `@[@followers](followers)`. Parsing goes through the
 * ONE tag parser (parseMemberText, src/lib/memberText.ts); writing back is the inverse below.
 * Pure — no editor, no DOM — so every rule here is unit-tested.
 */
import { parseMemberText } from "@/lib/memberText";

export type ComposerPiece =
  | { kind: "text"; text: string }
  | { kind: "tag"; id: string; name: string };

/** Stored text → pieces. A group tag shows as "@all" / "@followers"; a member tag as the name in the text. */
export function storedToPieces(stored: string): ComposerPiece[] {
  return parseMemberText(stored).map((p) =>
    p.kind === "text" ? { kind: "text", text: p.text }
      : p.kind === "group" ? { kind: "tag", id: p.group, name: `@${p.group}` }
        : { kind: "tag", id: p.id, name: p.storedName },
  );
}

/** Pieces → stored text. A `]` or `)` in a name would break the tag, so they are dropped from the name. */
export function piecesToStored(pieces: ComposerPiece[]): string {
  return pieces.map((p) => (p.kind === "text" ? p.text : `@[${p.name.replace(/[\]\[()]/g, "")}](${p.id})`)).join("");
}

/** What the member sees (tags as names). */
export function storedToVisible(stored: string): string {
  return storedToPieces(stored).map((p) => (p.kind === "text" ? p.text : p.name)).join("");
}
