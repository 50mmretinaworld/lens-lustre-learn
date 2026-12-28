/**
 * THE RICH EDITOR'S OWN BLOCKS: photo, photo grid, YouTube video, note, columns, the smart blocks (blocks.ts), and
 * "kept HTML".
 *
 * Each block writes plain HTML (the classes in article-body.css) and reads the same HTML back. A photo that is still
 * uploading has a blob: address and is never written out. "Kept HTML" holds anything an older article contains that the
 * editor has no block for, so opening and saving an article cannot lose it.
 */
import { useContext, type ReactNode } from "react";
import {
  $applyNodeReplacement, $createParagraphNode, DecoratorNode, ElementNode, ParagraphNode,
  type DOMConversionMap, type DOMExportOutput, type EditorConfig, type LexicalNode, type NodeKey, type RangeSelection,
  type SerializedElementNode, type SerializedLexicalNode, type SerializedParagraphNode, type Spread,
} from "lexical";
import { BlockViews } from "@/components/editor/blockViewsContext";
import { KINDS, kindOf, type BlockDataMap, type BlockKind } from "@/components/editor/blocks";
import { settledPhoto } from "@/components/editor/pendingPhotos";
import { youTubeEmbedUrl, youTubeId } from "@/lib/articleHtml";

/** Percent of the text column, 25 to 100. */
export type ImageWidth = number;
export type ImageAlign = "left" | "center" | "right";
export interface ImageData {
  src: string;
  alt: string;
  caption: string;
  width: ImageWidth;
  align: ImageAlign;
  /** "Canon EOS R5, 50mm, f/2.8 …", read from the photo file. */
  exif: string;
  showExif: boolean;
}
export const NEW_IMAGE: Omit<ImageData, "src"> = { alt: "", caption: "", width: 100, align: "center", exif: "", showExif: true };

/** Draws a block through the views the editor supplies, so this file holds data and HTML only. */
function View({ pick }: { pick: (v: NonNullable<React.ContextType<typeof BlockViews>>) => ReactNode }) {
  const views = useContext(BlockViews);
  return views ? <>{pick(views)}</> : null;
}

function host(): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-block";
  return el;
}

/* ── photo ───────────────────────────────────────────────────────────────── */

type SerializedImage = Spread<ImageData, SerializedLexicalNode>;

export const toWidth = (n: number): ImageWidth => (Number.isFinite(n) ? Math.min(100, Math.max(25, Math.round(n))) : 100);

function readImage(img: HTMLImageElement, box: HTMLElement | null): ImageData | null {
  const src = img.getAttribute("src");
  if (!src) return null;
  const cls = box?.className ?? "";
  const styled = parseInt(img.style.width || img.style.maxWidth || "100", 10);
  const free = parseFloat(box?.style.getPropertyValue("--w") ?? "");
  const width: ImageWidth = cls.includes("a-img--50") ? 50 : cls.includes("a-img--75") ? 75 : !Number.isNaN(free) ? toWidth(free) : toWidth(Number.isNaN(styled) || /px/.test(img.style.width) ? 100 : styled);
  const align: ImageAlign = cls.includes("a-img--left") || img.style.float === "left" ? "left" : cls.includes("a-img--right") || img.style.float === "right" ? "right" : "center";
  return { src, alt: img.getAttribute("alt") ?? "", caption: box?.querySelector("figcaption")?.textContent?.trim() ?? "", width, align,
    exif: box?.querySelector(".a-exif")?.textContent?.trim() || box?.dataset.exif || "", showExif: !box?.dataset.exif,
  };
}

export const imageClass = (width: ImageWidth, align: ImageAlign) =>
  ["a-img", width !== 100 && (width === 50 || width === 75 ? `a-img--${width}` : "a-img--w"), width !== 100 && align !== "center" && `a-img--${align}`].filter(Boolean).join(" ");

export class ImageNode extends DecoratorNode<ReactNode> {
  __data: ImageData;
  static getType() { return "article-image"; }
  static clone(n: ImageNode) { return new ImageNode(n.__data, n.__key); }
  constructor(data?: ImageData, key?: NodeKey) {
    super(key);
    this.__data = data ?? { src: "", ...NEW_IMAGE };
  }
  static importJSON(s: { type?: string } & Partial<ImageData>) {
    const { src = "", alt = "", caption = "", width = 100, align = "center", exif = "", showExif = true } = s;
    return $createImageNode({ src, alt, caption, width, align, exif, showExif });
  }
  exportJSON(): SerializedImage {
    return { ...super.exportJSON(), ...this.__data };
  }
  static importDOM(): DOMConversionMap | null {
    return {
      figure: (el) => {
        const imgs = el.querySelectorAll("img");
        if (imgs.length !== 1) return null;
        return {
          priority: 2,
          conversion: () => {
            const data = readImage(imgs[0], el);
            return { node: data ? $createImageNode(data) : null, forChild: () => null, after: () => [] };
          },
        };
      },
      img: () => ({
        priority: 1,
        conversion: (el) => {
          const data = readImage(el as HTMLImageElement, null);
          return { node: data ? $createImageNode(data) : null };
        },
      }),
    };
  }
  exportDOM(): DOMExportOutput {
    const { alt, caption, width, align, exif, showExif } = this.__data;
    const src = settledPhoto(this.__data.src);
    if (!src || src.startsWith("blob:")) return { element: null };
    const fig = document.createElement("figure");
    fig.className = imageClass(width, align);
    if (width !== 100 && width !== 50 && width !== 75) fig.setAttribute("style", `--w: ${width}%`);
    if (exif && !showExif) fig.dataset.exif = exif;
    const img = document.createElement("img");
    img.setAttribute("src", src);
    img.setAttribute("alt", alt);
    img.setAttribute("loading", "lazy");
    fig.append(img);
    if (caption.trim()) {
      const cap = document.createElement("figcaption");
      cap.textContent = caption.trim();
      fig.append(cap);
    }
    if (exif && showExif) {
      const line = document.createElement("p");
      line.className = "a-exif";
      line.textContent = exif;
      fig.append(line);
    }
    return { element: fig };
  }
  createDOM(_c: EditorConfig) { return host(); }
  updateDOM() { return false; }
  isInline(): false { return false; }
  getData() { return this.getLatest().__data; }
  setData(patch: Partial<ImageData>) {
    const w = this.getWritable();
    w.__data = { ...w.__data, ...patch };
  }
  decorate() { return <View pick={(v) => <v.Image nodeKey={this.__key} data={this.__data} />} />; }
}
export const $createImageNode = (d: Partial<ImageData> & { src: string }) =>
  $applyNodeReplacement(new ImageNode({ ...NEW_IMAGE, ...d }));
export const $isImageNode = (n: LexicalNode | null | undefined): n is ImageNode => n instanceof ImageNode;

/* ── photo grid ──────────────────────────────────────────────────────────── */

export interface GridImage { src: string; alt: string; caption?: string }
type SerializedGrid = Spread<{ images: GridImage[]; columns: 2 | 3 }, SerializedLexicalNode>;

export class GridNode extends DecoratorNode<ReactNode> {
  __images: GridImage[];
  __columns: 2 | 3;
  static getType() { return "article-grid"; }
  static clone(n: GridNode) { return new GridNode(n.__images, n.__columns, n.__key); }
  constructor(images: GridImage[] = [], columns: 2 | 3 = 3, key?: NodeKey) {
    super(key);
    this.__images = images;
    this.__columns = columns;
  }
  static importJSON(s: { type?: string; images?: GridImage[]; columns?: 2 | 3 }) { return $createGridNode(s.images ?? [], s.columns ?? 3); }
  exportJSON(): SerializedGrid { return { ...super.exportJSON(), images: this.__images, columns: this.__columns }; }
  static importDOM(): DOMConversionMap | null {
    return {
      div: (el) =>
        el.classList.contains("a-grid")
          ? {
              priority: 3,
              conversion: () => ({
                node: $createGridNode([...el.querySelectorAll("img")].map((i) => ({ src: i.getAttribute("src") ?? "", alt: i.getAttribute("alt") ?? "", ...(i.dataset.caption ? { caption: i.dataset.caption } : {}) })), el.classList.contains("a-grid--3") ? 3 : 2),
                forChild: () => null,
                after: () => [],
              }),
            }
          : null,
    };
  }
  exportDOM(): DOMExportOutput {
    const ready = this.__images.map((i) => ({ ...i, src: settledPhoto(i.src) })).filter((i) => i.src && !i.src.startsWith("blob:"));
    if (!ready.length) return { element: null };
    const box = document.createElement("div");
    box.className = `a-grid a-grid--${this.__columns}`;
    for (const i of ready) {
      const img = document.createElement("img");
      img.setAttribute("src", i.src);
      img.setAttribute("alt", i.alt);
      img.setAttribute("loading", "lazy");
      if (i.caption) img.dataset.caption = i.caption;
      box.append(img);
    }
    return { element: box };
  }
  createDOM() { return host(); }
  updateDOM() { return false; }
  isInline(): false { return false; }
  getImages() { return this.getLatest().__images; }
  setImages(images: GridImage[]) { this.getWritable().__images = images; }
  setColumns(c: 2 | 3) { this.getWritable().__columns = c; }
  decorate() { return <View pick={(v) => <v.Grid nodeKey={this.__key} images={this.__images} columns={this.__columns} />} />; }
}
export const $createGridNode = (images: GridImage[], columns: 2 | 3 = 3) => $applyNodeReplacement(new GridNode(images, columns));
export const $isGridNode = (n: LexicalNode | null | undefined): n is GridNode => n instanceof GridNode;

/* ── YouTube video ───────────────────────────────────────────────────────── */

type SerializedVideo = Spread<{ videoId: string }, SerializedLexicalNode>;

export class VideoNode extends DecoratorNode<ReactNode> {
  __videoId: string;
  static getType() { return "article-video"; }
  static clone(n: VideoNode) { return new VideoNode(n.__videoId, n.__key); }
  constructor(videoId = "", key?: NodeKey) {
    super(key);
    this.__videoId = videoId;
  }
  static importJSON(s: { type?: string; videoId?: string }) { return $createVideoNode(s.videoId ?? ""); }
  exportJSON(): SerializedVideo { return { ...super.exportJSON(), videoId: this.__videoId }; }
  static importDOM(): DOMConversionMap | null {
    return {
      iframe: (el) => {
        const id = youTubeId(el.getAttribute("src") ?? "");
        return id ? { priority: 3, conversion: () => ({ node: $createVideoNode(id) }) } : null;
      },
    };
  }
  exportDOM(): DOMExportOutput {
    const box = document.createElement("div");
    box.className = "a-video";
    const f = document.createElement("iframe");
    f.setAttribute("src", youTubeEmbedUrl(this.__videoId));
    f.setAttribute("title", "Video");
    f.setAttribute("loading", "lazy");
    f.setAttribute("allowfullscreen", "");
    box.append(f);
    return { element: box };
  }
  createDOM() { return host(); }
  updateDOM() { return false; }
  isInline(): false { return false; }
  decorate() { return <View pick={(v) => <v.Video nodeKey={this.__key} videoId={this.__videoId} />} />; }
}
export const $createVideoNode = (id: string) => $applyNodeReplacement(new VideoNode(id));

/* ── the smart blocks (blocks.ts) ─────────────────────────────────────────── */

type SerializedBlock = Spread<{ kind: BlockKind; data: BlockDataMap[BlockKind] }, SerializedLexicalNode>;

export class BlockNode extends DecoratorNode<ReactNode> {
  __kind: BlockKind;
  __data: BlockDataMap[BlockKind];
  static getType() { return "article-block"; }
  static clone(n: BlockNode) { return new BlockNode(n.__kind, n.__data, n.__key); }
  constructor(kind: BlockKind = "toc", data?: BlockDataMap[BlockKind], key?: NodeKey) {
    super(key);
    this.__kind = kind;
    this.__data = data ?? KINDS[kind].empty;
  }
  static importJSON(s: { type?: string; kind?: BlockKind; data?: BlockDataMap[BlockKind] }) { return $applyNodeReplacement(new BlockNode(s.kind, s.data)); }
  exportJSON(): SerializedBlock { return { ...super.exportJSON(), kind: this.__kind, data: this.__data }; }
  static importDOM(): DOMConversionMap | null {
    return {
      div: (el) => {
        const kind = kindOf(el);
        if (!kind) return null;
        return {
          priority: 3,
          conversion: () => {
            const data = KINDS[kind].read(el);
            return { node: data ? $applyNodeReplacement(new BlockNode(kind, data)) : null, forChild: () => null, after: () => [] };
          },
        };
      },
    };
  }
  exportDOM(): DOMExportOutput {
    const box = document.createElement("div");
    box.className = KINDS[this.__kind].cls;
    const data = this.__kind === "compare" ? { ...(this.__data as BlockDataMap["compare"]) } : this.__data;
    if (this.__kind === "compare") {
      const c = data as BlockDataMap["compare"];
      c.before = settledPhoto(c.before);
      c.after = settledPhoto(c.after);
    }
    return { element: (KINDS[this.__kind].write as (d: unknown, b: HTMLElement) => boolean)(data, box) ? box : null };
  }
  createDOM() { return host(); }
  updateDOM() { return false; }
  isInline(): false { return false; }
  getKind() { return this.__kind; }
  getData() { return this.getLatest().__data; }
  setData(patch: Partial<BlockDataMap[BlockKind]>) {
    const w = this.getWritable();
    w.__data = { ...w.__data, ...patch } as BlockDataMap[BlockKind];
  }
  decorate() { return <View pick={(v) => <v.Block nodeKey={this.__key} kind={this.__kind} data={this.__data} />} />; }
}
export const $createBlockNode = <K extends BlockKind>(kind: K, data?: BlockDataMap[K]) => $applyNodeReplacement(new BlockNode(kind, data));
export const $isBlockNode = (n: LexicalNode | null | undefined): n is BlockNode => n instanceof BlockNode;

/* ── columns: text or a photo side by side ────────────────────────────────── */

const divWith = (cls: string) => { const el = document.createElement("div"); el.className = cls; return el; };

export class ColumnsNode extends ElementNode {
  static getType() { return "article-columns"; }
  static clone(n: ColumnsNode) { return new ColumnsNode(n.__key); }
  static importJSON(s: SerializedElementNode) { return $createColumnsNode().updateFromJSON(s); }
  static importDOM(): DOMConversionMap | null {
    return { div: (el) => (el.classList.contains("a-cols") ? { priority: 3, conversion: () => ({ node: $createColumnsNode() }) } : null) };
  }
  createDOM() { return divWith("a-cols"); }
  updateDOM() { return false; }
  canBeEmpty(): false { return false; }
  isShadowRoot() { return false; }
}
export class ColumnNode extends ElementNode {
  static getType() { return "article-column"; }
  static clone(n: ColumnNode) { return new ColumnNode(n.__key); }
  static importJSON(s: SerializedElementNode) { return $createColumnNode().updateFromJSON(s); }
  static importDOM(): DOMConversionMap | null {
    return { div: (el) => (el.classList.contains("a-col") ? { priority: 3, conversion: () => ({ node: $createColumnNode() }) } : null) };
  }
  createDOM() { return divWith("a-col"); }
  updateDOM() { return false; }
  /** Typing, Enter and Backspace stay inside the column. */
  isShadowRoot() { return true; }
}
export const $createColumnsNode = () => $applyNodeReplacement(new ColumnsNode());
export const $createColumnNode = () => $applyNodeReplacement(new ColumnNode());
export const $isColumnsNode = (n: LexicalNode | null | undefined): n is ColumnsNode => n instanceof ColumnsNode;
export const $isColumnNode = (n: LexicalNode | null | undefined): n is ColumnNode => n instanceof ColumnNode;

/* ── kept HTML ───────────────────────────────────────────────────────────── */

type SerializedRaw = Spread<{ html: string }, SerializedLexicalNode>;
/** Tags the editor has no block for. Their whole HTML is kept as it is. */
const KEPT_TAGS = ["audio", "video", "details", "svg", "form", "object"] as const;

export class RawHtmlNode extends DecoratorNode<ReactNode> {
  __html: string;
  static getType() { return "article-raw"; }
  static clone(n: RawHtmlNode) { return new RawHtmlNode(n.__html, n.__key); }
  constructor(html = "", key?: NodeKey) {
    super(key);
    this.__html = html;
  }
  static importJSON(s: { type?: string; html?: string }) { return new RawHtmlNode(s.html ?? ""); }
  exportJSON(): SerializedRaw { return { ...super.exportJSON(), html: this.__html }; }
  static importDOM(): DOMConversionMap | null {
    return Object.fromEntries(
      KEPT_TAGS.map((tag) => [tag, (el: HTMLElement) => ({
        priority: 4 as const,
        conversion: () => ({ node: $applyNodeReplacement(new RawHtmlNode(el.outerHTML)), forChild: () => null, after: () => [] }),
      })]),
    );
  }
  exportDOM(): DOMExportOutput {
    const t = document.createElement("template");
    t.innerHTML = this.__html;
    return { element: t.content.firstElementChild as HTMLElement | null };
  }
  createDOM() { return host(); }
  updateDOM() { return false; }
  isInline(): false { return false; }
  decorate() { return <View pick={(v) => <v.Raw nodeKey={this.__key} html={this.__html} />} />; }
}

/* ── note (a tinted paragraph) ───────────────────────────────────────────── */

export class NoteNode extends ParagraphNode {
  static getType() { return "article-note"; }
  static clone(n: NoteNode) { return new NoteNode(n.__key); }
  static importJSON(s: SerializedParagraphNode) { return $createNoteNode().updateFromJSON(s); }
  static importDOM(): DOMConversionMap | null {
    return { p: (el) => (el.classList.contains("a-note") ? { priority: 2, conversion: () => ({ node: $createNoteNode() }) } : null) };
  }
  createDOM(config: EditorConfig) {
    const el = super.createDOM(config);
    el.classList.add("a-note");
    return el;
  }
  /** Enter leaves the note and starts normal text. */
  insertNewAfter(_s: RangeSelection, restoreSelection?: boolean) {
    const p = $createParagraphNode();
    this.insertAfter(p, restoreSelection);
    return p;
  }
}
export const $createNoteNode = () => $applyNodeReplacement(new NoteNode());
export const $isNoteNode = (n: LexicalNode | null | undefined): n is NoteNode => n instanceof NoteNode;
