/**
 * HTML IN, HTML OUT for the rich editor.
 *
 *   $loadHtml      saved HTML → editor blocks (keeps colours and sizes set in the old editor)
 *   $readHtml      editor blocks → clean HTML (no editor classes, no empty wrappers)
 *   wouldLoseContent   true when opening this HTML would drop text or pictures; the page then opens it in HTML view
 */
import { $generateHtmlFromNodes, $generateNodesFromDOM } from "@lexical/html";
import {
  $createParagraphNode, $getRoot, $isDecoratorNode, $isElementNode, $isLineBreakNode, $isTextNode,
  type DOMConversionMap, type LexicalEditor, type LexicalNode,
} from "lexical";
import { AutoLinkNode, LinkNode } from "@lexical/link";
import { ListItemNode, ListNode } from "@lexical/list";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table";
import { HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode";
import { $isColumnNode, $isColumnsNode, BlockNode, ColumnNode, ColumnsNode, GridNode, ImageNode, NoteNode, RawHtmlNode, VideoNode } from "@/components/editor/nodes";
import { htmlToText, sanitizeArticleHtml } from "@/lib/articleHtml";

/** Every kind of block an article can hold. */
export const EDITOR_NODES = [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, AutoLinkNode, TableNode, TableRowNode, TableCellNode, HorizontalRuleNode, ImageNode, GridNode, VideoNode, BlockNode, ColumnsNode, ColumnNode, RawHtmlNode, NoteNode];

const KEPT_STYLES = ["color", "font-size", "background-color"] as const;
/** The old toolbar's <font size="1|3|5|7">. */
const FONT_SIZE: Record<string, string> = { "1": "0.8em", "2": "0.9em", "4": "1.15em", "5": "1.4em", "6": "1.7em", "7": "2em" };

/** Colours are kept when an article is opened, and dropped from anything pasted (Word, other sites). */
let keepStyles = false;

function styleOf(el: HTMLElement): string {
  const out = KEPT_STYLES.map((p) => [p, el.style.getPropertyValue(p)]).filter(([, v]) => v).map(([p, v]) => `${p}: ${v}`);
  if (el.tagName === "FONT") {
    const c = el.getAttribute("color");
    const s = FONT_SIZE[el.getAttribute("size") ?? ""];
    if (c) out.push(`color: ${c}`);
    if (s) out.push(`font-size: ${s}`);
  }
  return out.join("; ");
}

function styled(el: HTMLElement) {
  if (!keepStyles) return null;
  const style = styleOf(el);
  if (!style) return null;
  const bold = /^(bold|[6-9]00)$/.test(el.style.fontWeight);
  const italic = el.style.fontStyle === "italic";
  const deco = el.style.textDecoration;
  return {
    priority: 1 as const,
    conversion: () => ({
      node: null,
      forChild: (child: LexicalNode) => {
        if (!$isTextNode(child)) return child;
        child.setStyle([style, child.getStyle()].filter(Boolean).join("; "));
        if (bold && !child.hasFormat("bold")) child.toggleFormat("bold");
        if (italic && !child.hasFormat("italic")) child.toggleFormat("italic");
        if (/underline/.test(deco) && !child.hasFormat("underline")) child.toggleFormat("underline");
        if (/line-through/.test(deco) && !child.hasFormat("strikethrough")) child.toggleFormat("strikethrough");
        return child;
      },
    }),
  };
}

export const htmlImport: DOMConversionMap = { span: styled, font: styled };

/** Every column holds blocks, and always one line to type on. */
function $tidyColumns(cols: ColumnsNode) {
  for (const col of cols.getChildren()) {
    if (!$isColumnNode(col)) { col.remove(); continue; }
    const kids = $topLevel(col.getChildren());
    col.clear();
    col.append(...(kids.length ? kids : [$createParagraphNode()]));
  }
}

/** Loose text and pictures inside a paragraph become proper top-level blocks. */
export function $topLevel(nodes: LexicalNode[]): LexicalNode[] {
  for (const n of nodes) if ($isColumnsNode(n)) $tidyColumns(n);
  const out: LexicalNode[] = [];
  let loose: LexicalNode[] = [];
  const flush = () => {
    if (loose.some((n) => !$isLineBreakNode(n) && n.getTextContent().trim())) out.push($createParagraphNode().append(...loose));
    loose = [];
  };
  for (const n of nodes) {
    if ($isDecoratorNode(n) && !n.isInline()) { flush(); out.push(n); continue; }
    if (!$isElementNode(n) || n.isInline()) { loose.push(n); continue; }
    flush();
    const kids = n.getChildren();
    if (!kids.some((k) => $isDecoratorNode(k) && !k.isInline())) { out.push(n); continue; }
    // <p>words <img> words</p>: the picture moves out between two paragraphs
    let part: LexicalNode[] = [];
    const flushPart = () => {
      if (part.some((k) => k.getTextContent().trim())) out.push($createParagraphNode().append(...part));
      part = [];
    };
    for (const k of kids) {
      if ($isDecoratorNode(k) && !k.isInline()) { flushPart(); k.remove(); out.push(k); } else part.push(k);
    }
    flushPart();
  }
  flush();
  return out;
}

export function $loadHtml(editor: LexicalEditor, html: string) {
  const dom = new DOMParser().parseFromString(sanitizeArticleHtml(html), "text/html");
  keepStyles = true;
  try {
    const nodes = $topLevel($generateNodesFromDOM(editor, dom));
    const root = $getRoot();
    root.clear();
    root.append(...(nodes.length ? nodes : [$createParagraphNode()]));
  } finally {
    keepStyles = false;
  }
}

/** Remove what only the editor needs: its classes, `white-space` styles, bare spans, trailing empty paragraphs. */
export function cleanHtml(html: string): string {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const el of body.querySelectorAll<HTMLElement>("*")) {
    el.style?.removeProperty("white-space");
    if (el.getAttribute("style") === "") el.removeAttribute("style");
    for (const c of [...el.classList]) if (c.startsWith("ed-")) el.classList.remove(c);
    if (el.getAttribute("class") === "") el.removeAttribute("class");
    if (el.getAttribute("dir") === "ltr") el.removeAttribute("dir");
  }
  for (const s of [...body.querySelectorAll("span")]) if (!s.attributes.length && !s.closest(".a-card")) s.replaceWith(...s.childNodes);
  // The engine writes <b><strong>, <i><em> and numbered bullets; one tag each is enough.
  for (const [outer, inner] of [["b", "strong"], ["i", "em"]] as const) {
    for (const el of [...body.querySelectorAll(outer)]) if (el.childNodes.length === 1 && el.firstElementChild?.localName === inner) el.replaceWith(...el.childNodes);
  }
  for (const li of body.querySelectorAll("ul > li[value]")) li.removeAttribute("value");
  // Tables take their look from article-body.css, not from black borders written into every cell.
  for (const c of body.querySelectorAll("colgroup")) c.remove();
  for (const cell of body.querySelectorAll<HTMLElement>("table, th, td")) {
    for (const p of ["border", "width", "vertical-align", "background-color"]) cell.style.removeProperty(p);
    if (cell.style.textAlign === "start") cell.style.removeProperty("text-align");
    if (!cell.getAttribute("style")) cell.removeAttribute("style");
    const only = cell.children.length === 1 && cell.childNodes.length === 1 ? cell.firstElementChild : null;
    if (only?.localName === "p" && !only.attributes.length) only.replaceWith(...only.childNodes);
  }
  for (let last = body.lastElementChild; last && last.tagName === "P" && !last.textContent?.trim() && !last.querySelector("img"); last = body.lastElementChild) last.remove();
  body.normalize();
  return body.innerHTML;
}

export function $readHtml(editor: LexicalEditor): string {
  return cleanHtml($generateHtmlFromNodes(editor, null));
}

const pictures = (html: string) => new DOMParser().parseFromString(html, "text/html").querySelectorAll("img, iframe, video, audio, svg").length;
const letters = (html: string) => htmlToText(html).replace(/\s/g, "").length;

export function wouldLoseContent(before: string, after: string): boolean {
  const safe = sanitizeArticleHtml(before);
  return letters(after) < letters(safe) || pictures(after) < pictures(safe);
}
