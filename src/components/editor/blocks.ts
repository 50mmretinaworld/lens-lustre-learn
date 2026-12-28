/**
 * THE SMART BLOCKS — before/after, button, questions, contents, Instagram, site card.
 *
 * One editor node (nodes.tsx BlockNode) carries them all. Each kind says here what it holds, the HTML it writes and how
 * that HTML is read back; how it looks while writing is in smartBlockViews.tsx. The outer element is always
 * <div class="a-…">, so an article shows sensibly even where no script runs.
 */
import { instagramEmbedUrl, instagramRef } from "@/lib/articleHtml";

export interface CompareData { before: string; after: string; caption: string }
export interface ButtonData { label: string; url: string; look: "solid" | "line" }
export interface FaqData { items: { q: string; a: string }[] }
export type TocData = Record<string, never>;
export interface InstagramData { ref: string }
export interface CardData { href: string; title: string; sub: string; image: string }

export interface BlockDataMap {
  compare: CompareData;
  button: ButtonData;
  faq: FaqData;
  toc: TocData;
  instagram: InstagramData;
  card: CardData;
}
export type BlockKind = keyof BlockDataMap;

interface Kind<D> {
  cls: string;
  empty: D;
  /** null = nothing worth saving yet (an empty button, a photo still uploading). */
  write: (d: D, box: HTMLElement) => boolean;
  read: (box: HTMLElement) => D | null;
}

const add = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, attrs: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  to.append(el);
  return el;
};
const textOf = (el: Element | null) => el?.textContent?.trim() ?? "";
const stored = (src: string) => !!src && !src.startsWith("blob:");

export const isOwnLink = (url: string) => /^(\/(?!\/)|#|https?:\/\/(www\.)?50mmretina\.com(\/|$))/i.test(url);
export const linkAttrs = (url: string): Record<string, string> => (/^https?:/i.test(url) && !isOwnLink(url) ? { href: url, target: "_blank", rel: "noopener noreferrer" } : { href: url });

export const KINDS: { [K in BlockKind]: Kind<BlockDataMap[K]> } = {
  compare: {
    cls: "a-compare",
    empty: { before: "", after: "", caption: "" },
    write: (d, box) => {
      if (!stored(d.before) || !stored(d.after)) return false;
      add(box, "img", { src: d.before, alt: "Before", loading: "lazy" });
      add(box, "img", { src: d.after, alt: "After", loading: "lazy" });
      if (d.caption.trim()) add(box, "p", { class: "a-cap" }, d.caption.trim());
      return true;
    },
    read: (box) => {
      const [a, b] = box.querySelectorAll("img");
      return a && b ? { before: a.getAttribute("src") ?? "", after: b.getAttribute("src") ?? "", caption: textOf(box.querySelector(".a-cap")) } : null;
    },
  },
  button: {
    cls: "a-btn",
    empty: { label: "", url: "", look: "solid" },
    write: (d, box) => {
      if (!d.label.trim() || !d.url) return false;
      if (d.look === "line") box.classList.add("a-btn--line");
      add(box, "a", linkAttrs(d.url), d.label.trim());
      return true;
    },
    read: (box) => {
      const a = box.querySelector("a");
      return a ? { label: textOf(a), url: a.getAttribute("href") ?? "", look: box.classList.contains("a-btn--line") ? "line" : "solid" } : null;
    },
  },
  faq: {
    cls: "a-faq",
    empty: { items: [{ q: "", a: "" }] },
    write: (d, box) => {
      const items = d.items.filter((i) => i.q.trim() || i.a.trim());
      for (const i of items) {
        const row = add(box, "details");
        add(row, "summary", {}, i.q.trim());
        for (const part of i.a.trim().split(/\n+/)) add(row, "p", {}, part);
      }
      return items.length > 0;
    },
    read: (box) => ({
      items: [...box.querySelectorAll("details")].map((r) => ({ q: textOf(r.querySelector("summary")), a: [...r.querySelectorAll("p")].map(textOf).join("\n") })),
    }),
  },
  toc: {
    // Filled in from the headings wherever the article is shown (articleEnhance.ts), so it can never be out of date.
    cls: "a-toc",
    empty: {},
    write: () => true,
    read: () => ({}),
  },
  instagram: {
    cls: "a-insta",
    empty: { ref: "" },
    write: (d, box) => {
      if (!d.ref) return false;
      add(box, "iframe", { src: instagramEmbedUrl(d.ref), title: "Instagram post", loading: "lazy" });
      return true;
    },
    read: (box) => {
      const ref = instagramRef(box.querySelector("iframe")?.getAttribute("src") ?? "");
      return ref ? { ref } : null;
    },
  },
  card: {
    cls: "a-card",
    empty: { href: "", title: "", sub: "", image: "" },
    write: (d, box) => {
      if (!d.href || !d.title) return false;
      const a = add(box, "a", { href: d.href });
      if (d.image) add(a, "img", { src: d.image, alt: "", loading: "lazy" });
      const words = add(a, "span");
      add(words, "strong", {}, d.title);
      if (d.sub) add(words, "span", {}, d.sub);
      return true;
    },
    read: (box) => {
      const a = box.querySelector("a");
      return a ? { href: a.getAttribute("href") ?? "", title: textOf(a.querySelector("strong")), sub: textOf(a.querySelector("span > span")), image: a.querySelector("img")?.getAttribute("src") ?? "" } : null;
    },
  },
};

export const kindOf = (el: HTMLElement): BlockKind | null => (Object.keys(KINDS) as BlockKind[]).find((k) => el.classList.contains(KINDS[k].cls)) ?? null;
