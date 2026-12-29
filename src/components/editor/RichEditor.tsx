/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ONE RICH EDITOR for long writing in the admin area (Owner 28 Dec 2026: "every editor in the admin section must
 * be the most advanced"). Articles use it first; courses, featured artist and pages move onto it next.
 *
 * It replaces a contentEditable box driven by document.execCommand (removed from the web standard) with Lexical, the
 * engine the member text box already uses (TextComposer).
 *
 *   writing area looks like the published page   the same .prose-editorial styles
 *   "/" or "+"                                    add a photo, grid, video, heading, table …  (inserts.ts, one list)
 *   select text                                   a small bar with bold, heading, link …
 *   drag the handle beside a block                move it
 *   drop or paste photos                          they upload where they land (PhotoDrop, photoMoves)
 *   paste from Word or Google Docs                comes in clean (pasteClean)
 *   Ctrl+F                                        find and replace (FindBar)
 *   HTML view                                     the saved HTML, editable
 *
 * It stores plain HTML (htmlIo.ts), so nothing that reads an article has to change.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import {
  forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  $createParagraphNode, $createTextNode, $getNearestNodeFromDOMNode, $getSelection, $isElementNode, $isRangeSelection, $isTextNode,
  CAN_REDO_COMMAND, CAN_UNDO_COMMAND, COMMAND_PRIORITY_HIGH, COMMAND_PRIORITY_LOW, FORMAT_ELEMENT_COMMAND, FORMAT_TEXT_COMMAND,
  KEY_DOWN_COMMAND, PASTE_COMMAND, REDO_COMMAND, UNDO_COMMAND,
  type ElementFormatType, type LexicalEditor, type TextFormatType, type TextNode,
} from "lexical";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { ListPlugin } from "@lexical/react/LexicalListPlugin";
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin";
import { TablePlugin } from "@lexical/react/LexicalTablePlugin";
import { TabIndentationPlugin } from "@lexical/react/LexicalTabIndentationPlugin";
import { HorizontalRulePlugin } from "@lexical/react/LexicalHorizontalRulePlugin";
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin";
import { DraggableBlockPlugin_EXPERIMENTAL } from "@lexical/react/LexicalDraggableBlockPlugin";
import { LexicalTypeaheadMenuPlugin, MenuOption, useBasicTypeaheadTriggerMatch } from "@lexical/react/LexicalTypeaheadMenuPlugin";
import { $insertGeneratedNodes } from "@lexical/clipboard";
import { $generateNodesFromDOM } from "@lexical/html";
import { DRAG_DROP_PASTE, $isHeadingNode, $isQuoteNode } from "@lexical/rich-text";
import { ListNode, $isListNode } from "@lexical/list";
import { TOGGLE_LINK_COMMAND, $isLinkNode } from "@lexical/link";
import {
  $deleteTableColumnAtSelection, $deleteTableRowAtSelection, $getTableCellNodeFromLexicalNode,
  $getTableNodeFromLexicalNodeOrThrow, $insertTableColumnAtSelection, $insertTableRowAtSelection,
} from "@lexical/table";
import { $getSelectionStyleValueForProperty, $patchStyleText } from "@lexical/selection";
import { $findMatchingParent, $getNearestNodeOfType, mergeRegister } from "@lexical/utils";
import { BOLD_ITALIC_STAR, BOLD_STAR, HEADING, ITALIC_STAR, LINK, ORDERED_LIST, QUOTE, STRIKETHROUGH, UNORDERED_LIST } from "@lexical/markdown";
import {
  AlignCenter, AlignLeft, AlignRight, Bold, ChevronDown, Code2, Columns2, GripVertical, Heading2, Heading3, Highlighter, ImageIcon, Italic, Link2, Palette,
  Plus, Quote, Redo2, RemoveFormatting, Search, Strikethrough, Table as TableIcon, Trash2, Underline, Undo2, type LucideIcon,
} from "lucide-react";
import { SITE_DISPLAY_HOST } from "@/lib/env";
import { isOwnLink } from "@/lib/ownLink";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import AskDialogs, { type Ask } from "@/components/editor/AskDialogs";
import FindBar from "@/components/editor/FindBar";
import PhotoDrop from "@/components/editor/PhotoDrop";
import ShortcutList from "@/components/editor/ShortcutList";
import { blockViewSet } from "@/components/editor/blockViews";
import { BlockViews, EditorServicesContext, type EditorServices } from "@/components/editor/blockViewsContext";
import { $loadHtml, $readHtml, $topLevel, EDITOR_NODES, htmlImport, wouldLoseContent } from "@/components/editor/htmlIo";
import { $columnsAtCaret, $insertBlock, INSERT_ITEMS, ensureCaret, findInserts, setBlock, type BlockType, type InsertContext, type InsertItem } from "@/components/editor/inserts";
import { $createVideoNode, $isNoteNode } from "@/components/editor/nodes";
import { cleanPaste } from "@/components/editor/pasteClean";
import { insertPhotos } from "@/components/editor/photoMoves";
import { tidyLink } from "@/components/editor/tidyLink";
import { toast } from "@/hooks/core/use-toast";
import { youTubeId } from "@/lib/articleHtml";
import { cn } from "@/lib/utils";
import "@/components/editor/article-body.css";
import "@/components/editor/editor.css";

const LOADED = "html-loaded";
const SHORTCUTS = [HEADING, QUOTE, UNORDERED_LIST, ORDERED_LIST, BOLD_ITALIC_STAR, BOLD_STAR, ITALIC_STAR, STRIKETHROUGH, LINK];
const THEME = {
  text: { underline: "ed-underline", strikethrough: "ed-strike", underlineStrikethrough: "ed-underline-strike" },
  list: { nested: { listitem: "ed-nested" } },
  hr: "ed-hr",
  hrSelected: "ed-hr-on",
  tableSelection: "ed-table-selection",
  tableCellSelected: "ed-cell-on",
};
const BLOCK_LABEL: Record<BlockType, string> = {
  paragraph: "Text", h2: "Heading", h3: "Subheading", h4: "Small heading", quote: "Quote", note: "Tip box", bullet: "Bulleted list", number: "Numbered list",
};
const COLOURS: [string, string][] = [["Red", "#dc2626"], ["Orange", "#c2570c"], ["Green", "#15803d"], ["Blue", "#2563eb"], ["Purple", "#7c3aed"], ["Grey", "#6b7280"]];
const SIZES: [string, string | null][] = [["Small", "0.85em"], ["Normal", null], ["Large", "1.25em"], ["Extra large", "1.6em"]];

export interface RichEditorHandle {
  /** What is on screen now, or null when nothing changed since the last report. */
  takeEdit: () => string | null;
  /** Replace everything (opening an article, restoring a copy). Does not count as an edit. */
  setHtml: (html: string) => void;
  /** Scroll the n-th heading into view. */
  goToHeading: (n: number) => void;
}

export interface RichEditorProps {
  initialHtml: string;
  onChange: (html: string) => void;
  uploadImage: EditorServices["uploadImage"];
  placeholder?: string;
  /** Drawn above the text, inside the same scrolling page (title, cover). */
  before?: ReactNode;
  /** Drawn under the text, inside the same scrolling page. */
  after?: ReactNode;
  /** "page": fills its parent, toolbar fixed on top. "box": a bordered field inside a form. */
  variant?: "page" | "box";
  /** Only the text: no toolbar. The "/" menu, the bar over selected words and every shortcut still work. */
  calm?: boolean;
  ariaLabel: string;
}

/* ── what the toolbar shows ───────────────────────────────────────────────── */

interface Marks {
  block: BlockType;
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; code: boolean; highlight: boolean;
  align: ElementFormatType;
  link: string | null;
  colour: string;
  inTable: boolean;
  inColumns: boolean;
}
const NO_MARKS: Marks = { block: "paragraph", bold: false, italic: false, underline: false, strike: false, code: false, highlight: false, align: "", link: null, colour: "", inTable: false, inColumns: false };

function $readMarks(): Marks | null {
  const s = $getSelection();
  if (!$isRangeSelection(s)) return null;
  const anchor = s.anchor.getNode();
  const top = anchor.getKey() === "root" ? anchor : $findMatchingParent(anchor, (n) => { const p = n.getParent(); return $isElementNode(n) && !n.isInline() && p !== null; }) ?? anchor.getTopLevelElementOrThrow();
  const list = $getNearestNodeOfType(anchor, ListNode);
  const link = $findMatchingParent(anchor, $isLinkNode);
  let block: BlockType = "paragraph";
  if ($isListNode(list)) block = list.getListType() === "number" ? "number" : "bullet";
  else if ($isHeadingNode(top)) block = top.getTag() === "h3" ? "h3" : top.getTag() === "h4" ? "h4" : "h2";
  else if ($isQuoteNode(top)) block = "quote";
  else if ($isNoteNode(top)) block = "note";
  return {
    block,
    bold: s.hasFormat("bold"), italic: s.hasFormat("italic"), underline: s.hasFormat("underline"), strike: s.hasFormat("strikethrough"), code: s.hasFormat("code"), highlight: s.hasFormat("highlight"),
    align: $isElementNode(top) ? top.getFormatType() : "",
    link: $isLinkNode(link) ? link.getURL() : null,
    colour: $getSelectionStyleValueForProperty(s, "color", ""),
    inTable: $getTableCellNodeFromLexicalNode(anchor) !== null,
    inColumns: $columnsAtCaret() !== null,
  };
}

function useMarks(editor: LexicalEditor): Marks {
  const [marks, setMarks] = useState(NO_MARKS);
  useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    const next = editorState.read($readMarks);
    if (next) setMarks((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }), [editor]);
  return marks;
}

function ToolButton({ icon: Icon, label, on, disabled, onClick }: { icon: LucideIcon; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button" title={label} aria-label={label} aria-pressed={on} disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} onClick={onClick}
      className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-35", on ? "bg-primary/15 text-primary" : "text-foreground/75 hover:bg-muted hover:text-foreground")}
    >
      <Icon className="h-[18px] w-[18px]" />
    </button>
  );
}
const Split = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;
const menuTrigger = "inline-flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-foreground/85 transition-colors hover:bg-muted data-[state=open]:bg-muted";

function InsertMenuItems({ onPick }: { onPick: (i: InsertItem) => void }) {
  return (["Media", "Text", "Layout"] as const).map((g, k) => (
    <div key={g}>
      {k > 0 && <DropdownMenuSeparator />}
      <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{g}</DropdownMenuLabel>
      {INSERT_ITEMS.filter((i) => i.group === g).map((i) => (
        <DropdownMenuItem key={i.id} onSelect={() => onPick(i)} className="gap-3">
          <i.icon className="h-4 w-4 text-muted-foreground" /> {i.label}
        </DropdownMenuItem>
      ))}
    </div>
  ));
}

function Toolbar({ ctx, marks, html, onToggleHtml, onLink, onFind }: { ctx: InsertContext; marks: Marks; html: boolean; onToggleHtml: () => void; onLink: () => void; onFind: () => void }) {
  const { editor } = ctx;
  const [undo, setUndo] = useState(false);
  const [redo, setRedo] = useState(false);
  useEffect(() => mergeRegister(
    editor.registerCommand(CAN_UNDO_COMMAND, (v) => { setUndo(v); return false; }, COMMAND_PRIORITY_LOW),
    editor.registerCommand(CAN_REDO_COMMAND, (v) => { setRedo(v); return false; }, COMMAND_PRIORITY_LOW),
  ), [editor]);
  const fmt = (f: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, f);
  const style = (patch: Record<string, string | null>) => editor.update(() => { const s = $getSelection(); if ($isRangeSelection(s)) $patchStyleText(s, patch); });
  const back = (e: Event) => { e.preventDefault(); editor.focus(); };
  const clear = () => editor.update(() => {
    const s = $getSelection();
    if (!$isRangeSelection(s)) return;
    for (const n of s.extract()) if ($isTextNode(n)) { n.setFormat(0); n.setStyle(""); }
  });
  const table = (fn: () => void) => editor.update(fn);

  return (
    <div role="toolbar" aria-label="Formatting" className="relative z-20 shrink-0 border-b border-border bg-background">
      <div className="flex items-center gap-0.5 overflow-x-auto px-2 py-1.5 scrollbar-hide lg:[justify-content:safe_center]">
        {!html && (
          <>
            <ToolButton icon={Undo2} label="Undo (Ctrl+Z)" disabled={!undo} onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)} />
            <ToolButton icon={Redo2} label="Redo (Ctrl+Y)" disabled={!redo} onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)} />
            <Split />
            <DropdownMenu>
              <DropdownMenuTrigger className={cn(menuTrigger, "w-36 justify-between")} aria-label="Text type">
                {BLOCK_LABEL[marks.block]} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" onCloseAutoFocus={back} className="w-52">
                {(Object.keys(BLOCK_LABEL) as BlockType[]).map((b) => (
                  <DropdownMenuItem key={b} onSelect={() => setBlock(editor, b)} className={cn(b === "h2" && "text-lg font-semibold", b === "h3" && "text-base font-semibold", b === "h4" && "font-semibold", b === "quote" && "italic", marks.block === b && "text-primary")}>
                    {BLOCK_LABEL[b]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Split />
            <ToolButton icon={Bold} label="Bold (Ctrl+B)" on={marks.bold} onClick={() => fmt("bold")} />
            <ToolButton icon={Italic} label="Italic (Ctrl+I)" on={marks.italic} onClick={() => fmt("italic")} />
            <ToolButton icon={Underline} label="Underline (Ctrl+U)" on={marks.underline} onClick={() => fmt("underline")} />
            <ToolButton icon={Strikethrough} label="Strikethrough" on={marks.strike} onClick={() => fmt("strikethrough")} />
            <ToolButton icon={Highlighter} label="Highlight" on={marks.highlight} onClick={() => fmt("highlight")} />
            <DropdownMenu>
              <DropdownMenuTrigger className={cn(menuTrigger, "px-2")} aria-label="Colour and size" title="Colour and size">
                <Palette className="h-[18px] w-[18px]" style={marks.colour ? { color: marks.colour } : undefined} />
                <ChevronDown className="h-3.5 w-3.5 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" onCloseAutoFocus={back} className="w-48">
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Colour</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => style({ color: null })} className="gap-3"><span className="h-4 w-4 rounded-full bg-foreground" /> Normal</DropdownMenuItem>
                {COLOURS.map(([label, c]) => (
                  <DropdownMenuItem key={c} onSelect={() => style({ color: c })} className="gap-3"><span className="h-4 w-4 rounded-full" style={{ background: c }} /> {label}</DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Size</DropdownMenuLabel>
                {SIZES.map(([label, v]) => <DropdownMenuItem key={label} onSelect={() => style({ "font-size": v })}>{label}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            <ToolButton icon={Link2} label="Link (Ctrl+K)" on={marks.link !== null} onClick={onLink} />
            <Split />
            <ToolButton icon={AlignLeft} label="Align left" on={marks.align === "left" || marks.align === ""} onClick={() => editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, "left")} />
            <ToolButton icon={AlignCenter} label="Align centre" on={marks.align === "center"} onClick={() => editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, "center")} />
            <ToolButton icon={AlignRight} label="Align right" on={marks.align === "right"} onClick={() => editor.dispatchCommand(FORMAT_ELEMENT_COMMAND, "right")} />
            <ToolButton icon={RemoveFormatting} label="Clear formatting" onClick={clear} />
            <Split />
            <ToolButton icon={ImageIcon} label="Add photos" onClick={ctx.pickPhotos} />
            <DropdownMenu>
              <DropdownMenuTrigger className={menuTrigger} data-testid="editor-insert"><Plus className="h-4 w-4" /> Insert</DropdownMenuTrigger>
              <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()} className="max-h-[70vh] w-56 overflow-y-auto">
                <InsertMenuItems onPick={(i) => { ensureCaret(editor); i.run(ctx); }} />
              </DropdownMenuContent>
            </DropdownMenu>
            {marks.inTable && (
              <DropdownMenu>
                <DropdownMenuTrigger className={cn(menuTrigger, "text-primary")}><TableIcon className="h-4 w-4" /> Table</DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={back} className="w-52">
                  <DropdownMenuItem onSelect={() => table(() => { $insertTableRowAtSelection(false); })}>Row above</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => table(() => { $insertTableRowAtSelection(true); })}>Row below</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => table(() => { $insertTableColumnAtSelection(false); })}>Column on the left</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => table(() => { $insertTableColumnAtSelection(true); })}>Column on the right</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => table($deleteTableRowAtSelection)}>Delete row</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => table($deleteTableColumnAtSelection)}>Delete column</DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive" onSelect={() => table(() => { const s = $getSelection(); if ($isRangeSelection(s)) $getTableNodeFromLexicalNodeOrThrow(s.anchor.getNode()).remove(); })}>
                    <Trash2 className="mr-2 h-4 w-4" /> Delete table
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {marks.inColumns && (
              <DropdownMenu>
                <DropdownMenuTrigger className={cn(menuTrigger, "text-primary")}><Columns2 className="h-4 w-4" /> Columns</DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={back} className="w-56">
                  <DropdownMenuItem onSelect={() => table(() => { const c = $columnsAtCaret(); const last = c?.getLastChild(); if (last) c?.getFirstChild()?.insertBefore(last); })}>Swap left and right</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => table(() => {
                    const c = $columnsAtCaret();
                    for (const col of c?.getChildren() ?? []) if ($isElementNode(col)) for (const k of col.getChildren()) c?.insertBefore(k);
                    c?.remove();
                  })}>One column again</DropdownMenuItem>
                  <DropdownMenuItem className="text-destructive" onSelect={() => table(() => { $columnsAtCaret()?.remove(); })}><Trash2 className="mr-2 h-4 w-4" /> Delete columns</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Split />
            <ToolButton icon={Search} label="Find and replace (Ctrl+F)" onClick={onFind} />
          </>
        )}
        <button type="button" aria-pressed={html} onClick={onToggleHtml} className={cn(menuTrigger, html && "bg-primary/15 text-primary")}>
          <Code2 className="h-4 w-4" /> {html ? "Back to writing" : "HTML"}
        </button>
      </div>
    </div>
  );
}

/* ── the bar over selected text, and the link box ─────────────────────────── */

interface Spot { top: number; left: number; bottom: number }

function selectionSpot(editor: LexicalEditor): Spot | null {
  const sel = window.getSelection();
  const root = editor.getRootElement();
  if (!sel?.rangeCount || !root || !root.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const box = r.width || r.height ? r : (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.getBoundingClientRect();
  return box ? { top: box.top, bottom: box.bottom, left: box.left + box.width / 2 } : null;
}

const place = (s: Spot, width: number, height: number, below = false) => ({
  left: Math.max(8, Math.min(s.left - width / 2, window.innerWidth - width - 8)),
  top: below || s.top - height - 8 < 112 ? Math.min(s.bottom + 8, window.innerHeight - height - 8) : s.top - height - 8,
  width,
});

/** Text only, on screens with a mouse: a phone shows its own copy/paste bar in the same spot. */
function SelectionBar({ editor, marks, onLink, hidden }: { editor: LexicalEditor; marks: Marks; onLink: () => void; hidden: boolean }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    let down = false;
    const read = () => {
      const has = !down && editor.getEditorState().read(() => {
        const s = $getSelection();
        return $isRangeSelection(s) && !s.isCollapsed() && s.getTextContent().trim() !== "";
      });
      setSpot(has && window.matchMedia("(min-width: 768px) and (pointer: fine)").matches ? selectionSpot(editor) : null);
    };
    const onDown = () => { down = true; };
    const onUp = () => { down = false; window.setTimeout(read, 0); };
    const off = editor.registerUpdateListener(read);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointerup", onUp);
    window.addEventListener("scroll", read, true);
    return () => {
      off();
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerup", onUp);
      window.removeEventListener("scroll", read, true);
    };
  }, [editor]);
  if (!spot || hidden) return null;
  const fmt = (f: TextFormatType) => editor.dispatchCommand(FORMAT_TEXT_COMMAND, f);
  const toggle = (b: BlockType) => setBlock(editor, marks.block === b ? "paragraph" : b);
  return createPortal(
    <div data-testid="editor-selection-bar" onPointerDown={(e) => e.stopPropagation()} className="fixed z-40 flex items-center justify-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-lg" style={place(spot, 336, 46)}>
      <ToolButton icon={Bold} label="Bold" on={marks.bold} onClick={() => fmt("bold")} />
      <ToolButton icon={Italic} label="Italic" on={marks.italic} onClick={() => fmt("italic")} />
      <ToolButton icon={Underline} label="Underline" on={marks.underline} onClick={() => fmt("underline")} />
      <ToolButton icon={Highlighter} label="Highlight" on={marks.highlight} onClick={() => fmt("highlight")} />
      <ToolButton icon={Link2} label="Link" on={marks.link !== null} onClick={onLink} />
      <Split />
      <ToolButton icon={Heading2} label="Heading" on={marks.block === "h2"} onClick={() => toggle("h2")} />
      <ToolButton icon={Heading3} label="Subheading" on={marks.block === "h3"} onClick={() => toggle("h3")} />
      <ToolButton icon={Quote} label="Quote" on={marks.block === "quote"} onClick={() => toggle("quote")} />
    </div>,
    document.body,
  );
}

function LinkBox({ editor, spot, current, onClose }: { editor: LexicalEditor; spot: Spot; current: string | null; onClose: () => void }) {
  const [url, setUrl] = useState(current ?? "");
  const [bad, setBad] = useState(false);
  const done = (value: string | null) => {
    // A double-click on Windows also takes the space after the word; the link must not.
    if (value) editor.update(() => {
      const s = $getSelection();
      if (!$isRangeSelection(s) || s.isCollapsed()) return;
      const end = s.isBackward() ? s.anchor : s.focus;
      if (end.type !== "text") return;
      const text = end.getNode().getTextContent().slice(0, end.offset);
      const spaces = text.length - text.trimEnd().length;
      if (spaces && spaces < s.getTextContent().length) end.set(end.key, end.offset - spaces, "text");
    }, { discrete: true });
    editor.dispatchCommand(TOGGLE_LINK_COMMAND, value ? { url: value, ...(/^https?:/.test(value) && !isOwnLink(value) ? { target: "_blank", rel: "noopener noreferrer" } : { target: null, rel: null }) } : null);
    onClose();
    editor.focus();
  };
  const apply = () => { const v = tidyLink(url); if (v) done(v); else setBad(true); };
  return createPortal(
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div role="dialog" aria-label="Link" className="fixed z-50 rounded-lg border border-border bg-popover p-2 shadow-lg" style={place(spot, Math.min(380, window.innerWidth - 16), 56, true)}>
        <div className="flex items-center gap-2">
          <Input autoFocus value={url} onChange={(e) => { setUrl(e.target.value); setBad(false); }} placeholder="Paste a link" aria-label="Link address" aria-invalid={bad}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } if (e.key === "Escape") onClose(); }} className="h-9" />
          <Button type="button" size="sm" onClick={apply}>Apply</Button>
          {current !== null && <Button type="button" size="sm" variant="ghost" onClick={() => done(null)}>Remove</Button>}
        </div>
        {bad && <p className="px-1 pt-2 text-sm text-destructive">This is not a web address. Example: {SITE_DISPLAY_HOST}/journal</p>}
      </div>
    </>,
    document.body,
  );
}

/* ── "/" menu, "+" and the drag handle ────────────────────────────────────── */

class SlashOption extends MenuOption {
  item: InsertItem;
  constructor(item: InsertItem) { super(item.id); this.item = item; }
}

function SlashMenu({ ctx }: { ctx: InsertContext }) {
  const { editor } = ctx;
  const [query, setQuery] = useState<string | null>(null);
  const trigger = useBasicTypeaheadTriggerMatch("/", { minLength: 0, maxLength: 20 });
  const options = useMemo(() => findInserts(query ?? "").map((i) => new SlashOption(i)), [query]);
  const pick = useCallback((o: SlashOption, typed: TextNode | null, close: () => void) => {
    editor.update(() => {
      // Enter can come before the menu has seen the last letter: then the "/" itself is still in front
      const before = typed && !typed.getTextContent().startsWith("/") ? typed.getPreviousSibling() : null;
      if ($isTextNode(before)) {
        const rest = before.getTextContent().replace(/\/[^\s/]*$/, "");
        if (rest) before.setTextContent(rest); else before.remove();
      }
      typed?.remove();
      close();
    }, { discrete: true });
    o.item.run(ctx);
  }, [editor, ctx]);
  return (
    <LexicalTypeaheadMenuPlugin<SlashOption>
      onQueryChange={setQuery} onSelectOption={pick} triggerFn={trigger} options={options} commandPriority={COMMAND_PRIORITY_HIGH} preselectFirstItem
      menuRenderFn={(anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        !anchor.current || options.length === 0 ? null : createPortal(
          <ul role="listbox" data-testid="editor-slash" className="absolute left-0 top-7 z-40 max-h-80 w-72 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 font-sans shadow-xl">
            {options.map((o, i) => (
              <li
                key={o.key} ref={o.setRefElement} role="option" aria-selected={selectedIndex === i}
                onMouseEnter={() => setHighlightedIndex(i)} onPointerDown={(e) => { e.preventDefault(); selectOptionAndCleanUp(o); }}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5", selectedIndex === i && "bg-muted")}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background"><o.item.icon className="h-4 w-4" /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">{o.item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{o.item.hint}</span>
                </span>
              </li>
            ))}
          </ul>,
          anchor.current,
        )}
    />
  );
}

function BlockHandle({ anchor }: { anchor: HTMLElement }) {
  const [editor] = useLexicalComposerContext();
  const menu = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState<HTMLElement | null>(null);
  const add = () => {
    if (!over) return;
    editor.update(() => {
      const n = $getNearestNodeFromDOMNode(over);
      if (!n) return;
      const slash = $createTextNode("/");
      const p = $createParagraphNode().append(slash);
      n.getTopLevelElementOrThrow().insertAfter(p);
      slash.select(1, 1);
    });
    editor.focus();
  };
  return (
    <DraggableBlockPlugin_EXPERIMENTAL
      anchorElem={anchor} menuRef={menu} targetLineRef={line} onElementChanged={setOver}
      isOnMenu={(el) => !!el.closest("[data-block-handle]")}
      menuComponent={
        <div ref={menu} data-block-handle className="ed-handle absolute left-0 top-0 hidden items-center opacity-0 md:flex">
          <button type="button" title="Add below" aria-label="Add a block below" onClick={add} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Plus className="h-4 w-4" /></button>
          <span title="Drag to move" className="cursor-grab rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"><GripVertical className="h-4 w-4" /></span>
        </div>
      }
      targetLineComponent={<div ref={line} className="pointer-events-none absolute left-0 top-0 h-1 rounded-full bg-primary opacity-0" />}
    />
  );
}

/* ── the editor ───────────────────────────────────────────────────────────── */

type BodyProps = RichEditorProps & { onRefused: () => void };

const Body = forwardRef<RichEditorHandle, BodyProps>(function Body({ initialHtml, onChange, placeholder, before, after, variant = "page", calm = false, ariaLabel, onRefused }, ref) {
  const [editor] = useLexicalComposerContext();
  const { uploadImage } = useContext(EditorServicesContext);
  const marks = useMarks(editor);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [linkAt, setLinkAt] = useState<Spot | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [finding, setFinding] = useState(false);
  const [keys, setKeys] = useState(false);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const emit = useRef(onChange);
  emit.current = onChange;
  const sourceRef = useRef<string | null>(null);
  const waiting = useRef(false);
  sourceRef.current = source;

  const read = useCallback(() => sourceRef.current ?? editor.getEditorState().read(() => $readHtml(editor), { editor }), [editor]);
  const load = useCallback((html: string) => {
    editor.update(() => $loadHtml(editor, html), { discrete: true, tag: ["history-merge", LOADED] });
    const lost = html.trim() !== "" && wouldLoseContent(html, editor.getEditorState().read(() => $readHtml(editor), { editor }));
    setSource(lost ? html : null);
    if (lost) onRefused();
  }, [editor, onRefused]);

  useImperativeHandle(ref, () => ({
    takeEdit: () => {
      if (!waiting.current) return null;
      window.clearTimeout(timer.current);
      waiting.current = false;
      return read();
    },
    setHtml: load,
    goToHeading: (n) => editor.getRootElement()?.querySelectorAll("h1, h2, h3, h4")[n]?.scrollIntoView({ behavior: "smooth", block: "center" }),
  }), [read, load, editor]);

  const first = useRef(initialHtml);
  useEffect(() => { load(first.current); }, [load]);

  // Tell the page about an edit a moment after typing stops; building the HTML on every key would slow a long article.
  useEffect(() => {
    const off = editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => {
      if (tags.has(LOADED) || (!dirtyElements.size && !dirtyLeaves.size)) return;
      window.clearTimeout(timer.current);
      waiting.current = true;
      timer.current = window.setTimeout(() => { waiting.current = false; emit.current(read()); }, 300);
    });
    return () => { off(); window.clearTimeout(timer.current); };
  }, [editor, read]);

  const openLink = useCallback(() => {
    const s = selectionSpot(editor);
    if (s) setLinkAt(s);
  }, [editor]);
  const pickPhotos = useCallback(() => file.current?.click(), []);
  const ctx = useMemo<InsertContext>(() => ({ editor, pickPhotos, ask: setAsk }), [editor, pickPhotos]);

  useEffect(() => mergeRegister(
    editor.registerCommand(DRAG_DROP_PASTE, (files) => {
      const photos = files.filter((f) => f.type.startsWith("image/"));
      if (photos.length) void insertPhotos(editor, photos, uploadImage);
      return photos.length > 0;
    }, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(PASTE_COMMAND, (e) => {
      const data = e instanceof ClipboardEvent ? e.clipboardData : null;
      const raw = data?.getData("text/html") ?? "";
      // text copied inside this editor keeps its own format; a web address alone is handled below
      if (!raw || !data || data.types.includes("application/x-lexical-editor") || youTubeId(data.getData("text/plain").trim())) return false;
      const s = $getSelection();
      if (!$isRangeSelection(s)) return false;
      e.preventDefault();
      const { html, photos, lost } = cleanPaste(raw);
      const nodes = $topLevel($generateNodesFromDOM(editor, new DOMParser().parseFromString(html, "text/html")));
      if (nodes.length) $insertGeneratedNodes(editor, nodes, s);
      if (photos.length) window.setTimeout(() => void insertPhotos(editor, photos, uploadImage), 0);
      if (lost) toast({ title: lost === 1 ? "1 photo could not be copied" : `${lost} photos could not be copied`, description: "Drag them in from your computer." });
      return true;
    }, COMMAND_PRIORITY_HIGH),
    // A YouTube link pasted on its own becomes the video.
    editor.registerCommand(PASTE_COMMAND, (e) => {
      const text = e instanceof ClipboardEvent ? e.clipboardData?.getData("text/plain").trim() ?? "" : "";
      const id = /^https?:\/\/\S+$/.test(text) ? youTubeId(text) : null;
      if (!id) return false;
      const s = $getSelection();
      if (!$isRangeSelection(s) || !s.isCollapsed() || s.anchor.getNode().getTopLevelElement()?.getTextContent().trim()) return false;
      e.preventDefault();
      $insertBlock($createVideoNode(id));
      return true;
    }, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(KEY_DOWN_COMMAND, (e) => {
      if (!(e.ctrlKey || e.metaKey)) return false;
      const key = e.key.toLowerCase();
      const type = e.altKey ? ({ Digit0: "paragraph", Digit2: "h2", Digit3: "h3", Digit4: "h4" } as Record<string, BlockType>)[e.code] : undefined;
      if (type) setBlock(editor, type);
      else if (key === "k") openLink();
      else return false;
      e.preventDefault();
      return true;
    }, COMMAND_PRIORITY_HIGH),
  ), [editor, uploadImage, openLink]);

  // Ctrl+F and Ctrl+/ work anywhere in the editor's own area, also from the title above the text.
  const onKeys = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if (e.key.toLowerCase() === "f" && source === null) { e.preventDefault(); setFinding(true); }
    if (e.key === "/") { e.preventDefault(); setKeys(true); }
  };

  const toggleHtml = () => {
    setFinding(false);
    if (source === null) { setSource(read()); return; }
    const typed = source;
    load(typed);
  };

  const page = variant === "page";
  return (
    <div onKeyDown={onKeys} className={cn("flex min-w-0 flex-col", page ? "min-h-0 flex-1" : "overflow-hidden rounded-xl border border-border bg-background focus-within:ring-2 focus-within:ring-ring")}>
      {!calm && <Toolbar ctx={ctx} marks={marks} html={source !== null} onToggleHtml={toggleHtml} onLink={openLink} onFind={() => setFinding(true)} />}
      {finding && <FindBar editor={editor} onClose={() => setFinding(false)} />}
      <div ref={setArea} className={cn(page && "min-h-0 flex-1 overflow-y-auto")} data-testid="editor-scroll">
        <div className={cn("mx-auto w-full", page ? "max-w-[848px] px-4 pb-40 pt-6 md:px-16 md:pt-10" : "max-h-[560px] overflow-y-auto px-4 py-4 md:px-16")}>
          {before}
          {source !== null && (
            <textarea
              value={source} onChange={(e) => { setSource(e.target.value); emit.current(e.target.value); }} aria-label="HTML" spellCheck={false}
              className="min-h-[420px] w-full rounded-lg border border-input bg-muted/40 p-4 font-mono text-sm leading-6 text-foreground outline-none focus:ring-2 focus:ring-ring"
            />
          )}
          {/* The 56px on the left is the room for "+" and the drag handle, so they never sit on the text. */}
          <div ref={setAnchor} className={cn("relative md:-ml-14 md:pl-14", source !== null && "hidden")}>
            <RichTextPlugin
              contentEditable={
                <ContentEditable
                  aria-label={ariaLabel} data-testid="editor-body"
                  className={cn("prose-editorial max-w-none outline-none", page && !after ? "min-h-[320px]" : page ? "min-h-[120px]" : "min-h-[200px]")}
                  aria-placeholder={placeholder ?? ""}
                  placeholder={<div className="prose-editorial pointer-events-none absolute inset-x-0 top-0 text-muted-foreground/70 md:left-14">{placeholder}</div>}
                />
              }
              ErrorBoundary={LexicalErrorBoundary}
            />
            {anchor && <BlockHandle anchor={anchor} />}
          </div>
          {after}
        </div>
      </div>
      <input
        ref={file} type="file" accept="image/*" multiple className="hidden" data-testid="editor-file"
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void insertPhotos(editor, f, uploadImage, null, true); }}
      />
      <HistoryPlugin />
      <ListPlugin />
      <LinkPlugin validateUrl={(u) => tidyLink(u) !== null} />
      <TablePlugin hasCellMerge={false} hasCellBackgroundColor={false} />
      <TabIndentationPlugin maxIndent={3} />
      <HorizontalRulePlugin />
      <MarkdownShortcutPlugin transformers={SHORTCUTS} />
      <SlashMenu ctx={ctx} />
      <SelectionBar editor={editor} marks={marks} onLink={openLink} hidden={linkAt !== null || source !== null} />
      {linkAt && <LinkBox editor={editor} spot={linkAt} current={marks.link} onClose={() => setLinkAt(null)} />}
      <PhotoDrop area={area} uploadImage={uploadImage} off={source !== null} />
      <AskDialogs editor={editor} what={ask} onClose={() => setAsk(null)} />
      {keys && <ShortcutList onClose={() => setKeys(false)} />}
    </div>
  );
});

const RichEditor = forwardRef<RichEditorHandle, RichEditorProps>(function RichEditor(props, ref) {
  const [refused, setRefused] = useState(false);
  const config = useMemo(() => ({
    namespace: "rich-editor",
    theme: THEME,
    nodes: EDITOR_NODES,
    html: { import: htmlImport },
    onError: (e: Error) => { throw e; },
  }), []);
  const services = useMemo<EditorServices>(() => ({ uploadImage: props.uploadImage }), [props.uploadImage]);
  const onRefused = useCallback(() => setRefused(true), []);
  return (
    <BlockViews.Provider value={blockViewSet}>
      <EditorServicesContext.Provider value={services}>
        <LexicalComposer initialConfig={config}>
          <Body
            {...props} ref={ref} onRefused={onRefused}
            before={
              <>
                {props.before}
                {refused && (
                  <p role="status" className="mb-6 rounded-lg bg-muted px-4 py-3 text-sm text-foreground">
                    This text uses special HTML that the writing view cannot show in full, so it is open in HTML view and nothing is lost.
                  </p>
                )}
              </>
            }
          />
        </LexicalComposer>
      </EditorServicesContext.Provider>
    </BlockViews.Provider>
  );
});

export default RichEditor;
