/**
 * ARTICLE HTML — the one rule for the HTML the rich editor writes and the reader page shows.
 *
 * The editor (src/components/editor) stores plain HTML. This file says what that HTML may contain, so the writing
 * screen, the preview and the published article can never disagree:
 *   sanitizeArticleHtml  DOMPurify in its own instance, plus YouTube players from youtube-nocookie.com and Instagram
 *                        posts (the only two hosts the site's CSP frame-src allows for an article)
 *   ensureHtmlBody       turns the first articles' "[img:URL]" plain text into HTML
 *   youTubeId            the video id in any YouTube link a person pastes
 */
import DOMPurify from "dompurify";

const YT_EMBED = /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{6,20}(?:\?[\w=&-]*)?$/;

const IG_EMBED = /^https:\/\/www\.instagram\.com\/(?:p|reel|tv)\/[\w-]{5,40}\/embed\/?$/;

type Purifier = ReturnType<typeof DOMPurify>;
let purifier: Purifier | null = null;

/** Our own instance: a hook added to the shared DOMPurify would change every other screen. */
function getPurifier(): Purifier {
  if (purifier) return purifier;
  const p = DOMPurify(window);
  p.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName !== "iframe") return;
    const el = node as Element;
    const src = el.getAttribute("src") ?? "";
    if (!YT_EMBED.test(src) && !IG_EMBED.test(src)) el.remove();
  });
  purifier = p;
  return p;
}

export function sanitizeArticleHtml(html: string): string {
  return getPurifier().sanitize(html, { ADD_TAGS: ["iframe"], ADD_ATTR: ["allowfullscreen", "loading"] });
}

export function youTubeId(url: string): string | null {
  const m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,20})/.exec(url.trim());
  return m ? m[1] : null;
}

export const youTubeEmbedUrl = (id: string) => `https://www.youtube-nocookie.com/embed/${id}`;

/** "p/ABC" or "reel/ABC" from any link to an Instagram post. */
export function instagramRef(url: string): string | null {
  const m = /instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]{5,40})/.exec(url.trim());
  return m ? `${m[1] === "reels" ? "reel" : m[1]}/${m[2]}` : null;
}
export const instagramEmbedUrl = (ref: string) => `https://www.instagram.com/${ref}/embed`;

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function ensureHtmlBody(raw: string): string {
  if (!raw) return "";
  if (/<[a-z][\s\S]*>/i.test(raw)) return raw;
  return raw
    .split("\n\n")
    .map((part) => {
      const t = part.trim();
      if (!t) return "";
      const img = /^\[img:(.*?)\]$/.exec(t);
      return img ? `<figure class="a-img"><img src="${escapeAttr(img[1])}" alt="Article image" loading="lazy"></figure>` : `<p>${t}</p>`;
    })
    .filter(Boolean)
    .join("\n");
}

/** Visible text of an HTML body, one space between blocks. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html.replace(/<\/(p|h[1-6]|li|blockquote|figcaption|td|th|div)>|<br\s*\/?>/gi, "$& "), "text/html");
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

export interface TextStats {
  words: number;
  minutes: number;
}

/** 220 words a minute, the same number the reader page uses. */
export function textStats(html: string): TextStats {
  const text = htmlToText(html);
  const words = text ? text.split(" ").length : 0;
  return { words, minutes: Math.max(1, Math.round(words / 220)) };
}
