/**
 * EVERYTHING A PERSON CAN ADD — one list, used by the toolbar's Insert menu, the "/" menu and the "+" beside a block.
 * A new block type is added here once and appears in all three.
 */
import {
  $createParagraphNode, $getSelection, $isElementNode, $isParagraphNode, $isRangeSelection, $isRootNode,
  type ElementNode, type LexicalEditor, type LexicalNode,
} from "lexical";
import { $setBlocksType } from "@lexical/selection";
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text";
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND } from "@lexical/list";
import { INSERT_TABLE_COMMAND } from "@lexical/table";
import { INSERT_HORIZONTAL_RULE_COMMAND } from "@lexical/react/LexicalHorizontalRuleNode";
import { $insertNodeToNearestRoot } from "@lexical/utils";
import {
  Columns2, Grid3X3, Heading2, Heading3, Heading4, IdCard, ImageIcon, Images, Instagram, Lightbulb, List, ListOrdered, ListTree, MessageCircleQuestion, Minus, Pilcrow, Quote, SplitSquareHorizontal, SquareMousePointer, Table, Youtube, type LucideIcon,
} from "lucide-react";
import type { BlockKind } from "@/components/editor/blocks";
import { $createBlockNode, $createColumnNode, $createColumnsNode, $createGridNode, $createNoteNode, $isColumnNode, $isColumnsNode, type ColumnsNode } from "@/components/editor/nodes";

export type BlockType = "paragraph" | "h2" | "h3" | "h4" | "quote" | "note" | "bullet" | "number";

export function setBlock(editor: LexicalEditor, type: BlockType) {
  if (type === "bullet") return void editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
  if (type === "number") return void editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
  editor.update(() => {
    const make = (): ElementNode =>
      type === "paragraph" ? $createParagraphNode() : type === "quote" ? $createQuoteNode() : type === "note" ? $createNoteNode() : $createHeadingNode(type);
    $setBlocksType($getSelection(), make);
  });
}

/**
 * Put a photo, grid or video into the article WITHOUT splitting the sentence the cursor is in:
 * on an empty line it takes that line, at the very start of a block it goes above it, otherwise below it.
 */
export function $insertBlock(node: LexicalNode) {
  const s = $getSelection();
  const at = $isRangeSelection(s) ? s.focus.getNode() : s?.getNodes().at(-1);
  let top: LexicalNode | null = at ?? null;
  // inside a column the block stays in that column
  while (top && !$isRootNode(top.getParent()) && !$isColumnNode(top.getParent())) top = top.getParent();
  if (!top) { $insertNodeToNearestRoot(node); return; }
  if ($isParagraphNode(top) && top.isEmpty()) top.replace(node);
  else if ($isRangeSelection(s) && s.isCollapsed() && s.anchor.offset === 0 && $isElementNode(top) && (top.is(at) || top.getFirstDescendant()?.is(at))) top.insertBefore(node);
  else top.insertAfter(node);
  const next = node.getNextSibling();
  if ($isElementNode(next)) next.selectStart();
  else { const p = $createParagraphNode(); node.insertAfter(p); p.select(); }
}

export interface InsertContext {
  editor: LexicalEditor;
  pickPhotos: () => void;
  /** The pop-ups of the blocks that need something chosen first. */
  ask: (what: "video" | "instagram" | "card" | "photo") => void;
}
export interface InsertItem {
  id: string;
  label: string;
  hint: string;
  words: string;
  icon: LucideIcon;
  group: "Text" | "Media" | "Layout";
  run: (c: InsertContext) => void;
}

const smart = (kind: BlockKind) => ({ editor }: InsertContext) => editor.update(() => { $insertBlock($createBlockNode(kind)); });

export function $insertColumns() {
  const cols = $createColumnsNode();
  const [a, b] = [0, 1].map(() => $createColumnNode().append($createParagraphNode()));
  cols.append(a, b);
  $insertBlock(cols);
  a.selectStart();
}
/** The columns around the caret, or null. */
export function $columnsAtCaret(): ColumnsNode | null {
  const s = $getSelection();
  let n: LexicalNode | null = $isRangeSelection(s) ? s.anchor.getNode() : null;
  while (n && !$isColumnsNode(n)) n = n.getParent();
  return $isColumnsNode(n) ? n : null;
}

export const INSERT_ITEMS: InsertItem[] = [
  { id: "photo", label: "Photo", hint: "Upload one or more", words: "image picture upload", icon: ImageIcon, group: "Media", run: (c) => c.pickPhotos() },
  { id: "grid", label: "Photo grid", hint: "Photos side by side", words: "gallery images columns", icon: Grid3X3, group: "Media", run: ({ editor }) => editor.update(() => { $insertBlock($createGridNode([])); }) },
  { id: "site-photo", label: "Photo from the site", hint: "Already uploaded", words: "library existing media reuse", icon: Images, group: "Media", run: (c) => c.ask("photo") },
  { id: "compare", label: "Before and after", hint: "A slider over two photos", words: "compare edit slider", icon: SplitSquareHorizontal, group: "Media", run: smart("compare") },
  { id: "video", label: "YouTube video", hint: "Paste a link", words: "youtube movie embed", icon: Youtube, group: "Media", run: (c) => c.ask("video") },
  { id: "instagram", label: "Instagram post", hint: "Paste a link", words: "embed reel social", icon: Instagram, group: "Media", run: (c) => c.ask("instagram") },
  { id: "h2", label: "Heading", hint: "Starts a section", words: "title h2", icon: Heading2, group: "Text", run: ({ editor }) => setBlock(editor, "h2") },
  { id: "h3", label: "Subheading", hint: "Inside a section", words: "h3", icon: Heading3, group: "Text", run: ({ editor }) => setBlock(editor, "h3") },
  { id: "h4", label: "Small heading", hint: "Smallest heading", words: "h4", icon: Heading4, group: "Text", run: ({ editor }) => setBlock(editor, "h4") },
  { id: "text", label: "Text", hint: "Normal paragraph", words: "paragraph body", icon: Pilcrow, group: "Text", run: ({ editor }) => setBlock(editor, "paragraph") },
  { id: "bullet", label: "Bulleted list", hint: "Points", words: "ul unordered", icon: List, group: "Text", run: ({ editor }) => setBlock(editor, "bullet") },
  { id: "number", label: "Numbered list", hint: "Steps", words: "ol ordered", icon: ListOrdered, group: "Text", run: ({ editor }) => setBlock(editor, "number") },
  { id: "quote", label: "Quote", hint: "A line that stands out", words: "blockquote pull", icon: Quote, group: "Text", run: ({ editor }) => setBlock(editor, "quote") },
  { id: "note", label: "Tip box", hint: "Tinted note", words: "note callout info", icon: Lightbulb, group: "Layout", run: ({ editor }) => setBlock(editor, "note") },
  { id: "columns", label: "Two columns", hint: "Text or photo side by side", words: "layout split beside", icon: Columns2, group: "Layout", run: ({ editor }) => editor.update($insertColumns) },
  { id: "button", label: "Button", hint: "Links to any page", words: "link call action", icon: SquareMousePointer, group: "Layout", run: smart("button") },
  { id: "faq", label: "Questions and answers", hint: "Tap a question to open it", words: "faq accordion fold toggle", icon: MessageCircleQuestion, group: "Layout", run: smart("faq") },
  { id: "toc", label: "Contents list", hint: "Made from your headings", words: "table of contents index toc", icon: ListTree, group: "Layout", run: smart("toc") },
  { id: "card", label: "Card from the site", hint: "Member, course or competition", words: "profile link member course competition", icon: IdCard, group: "Layout", run: (c) => c.ask("card") },
  { id: "table", label: "Table", hint: "3 columns, 3 rows", words: "grid cells", icon: Table, group: "Layout", run: ({ editor }) => { editor.dispatchCommand(INSERT_TABLE_COMMAND, { columns: "3", rows: "3", includeHeaders: { rows: true, columns: false } }); } },
  { id: "line", label: "Divider", hint: "Short line", words: "hr separator rule", icon: Minus, group: "Layout", run: ({ editor }) => { editor.dispatchCommand(INSERT_HORIZONTAL_RULE_COMMAND, undefined); } },
];

/** What "/word" finds, best first: the block's own name, then a word that starts so, then a word that contains it. */
export function findInserts(typed: string): InsertItem[] {
  const q = typed.trim().toLowerCase();
  if (!q) return INSERT_ITEMS;
  const rank = (i: InsertItem) => {
    const name = i.label.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(` ${q}`)) return 1;
    if (i.words.split(" ").some((w) => w.startsWith(q))) return 2;
    return `${name} ${i.words}`.includes(q) ? 3 : 9;
  };
  return INSERT_ITEMS.filter((i) => rank(i) < 9).sort((a, b) => rank(a) - rank(b));
}

/** A table or divider command needs a caret; put one at the end when the person has not clicked in the text yet. */
export function ensureCaret(editor: LexicalEditor) {
  editor.update(() => {
    if (!$isRangeSelection($getSelection())) editor.focus();
  }, { discrete: true });
}
