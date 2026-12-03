/**
 * Tests drive THE ONE TEXT BOX (TextComposer, a Lexical editor) the way the browser does:
 * through the editor, not by poking a textarea's `.value` (there is no textarea any more).
 */
import { act } from "@testing-library/react";
import { $createParagraphNode, $createTextNode, $getRoot, type LexicalEditor } from "lexical";

function editorOf(el: HTMLElement): LexicalEditor {
  const ed = (el as unknown as { __lexicalEditor?: LexicalEditor }).__lexicalEditor;
  if (!ed) throw new Error("not a TextComposer box (no Lexical editor on this element)");
  return ed;
}

/** Replace the box's text, as a member typing it would (plain text, caret at the end). */
export async function setComposerText(el: HTMLElement, text: string): Promise<void> {
  const ed = editorOf(el);
  await act(async () => {
    ed.update(() => {
      const root = $getRoot();
      root.clear();
      const p = $createParagraphNode();
      if (text) p.append($createTextNode(text));
      root.append(p);
      root.selectEnd();
    }, { discrete: true });
  });
}

/** What the box shows (tags as names). */
export function composerText(el: HTMLElement): string {
  return editorOf(el).getEditorState().read(() => $getRoot().getTextContent());
}
