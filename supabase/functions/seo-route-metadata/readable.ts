/**
 * SEO plan step B (Owner 2026-11-09: "50mm posts must be fetched anywhere on
 * searching"). AI answer robots (ChatGPT, Perplexity, Claude) do not run the
 * app's JavaScript, so a page they fetch was ~70 characters: the site name.
 *
 * This builds the READABLE PAGE: plain HTML with the same facts the member
 * sees — photographer, caption, hashtags, date, photo, counts — which the Pages
 * middleware puts inside <div id="root">. People never see it: the brand loader
 * covers the screen and React replaces #root's content when the app starts.
 * Robots that do not run JavaScript read it. Same content, so not cloaking.
 *
 * Only PUBLIC content ever reaches this file (callers check privacy first).
 */

import { captionHashtagKeys } from "../_shared/hashtagRule.ts";

export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A caption's first words, for a title or an alt text. */
export function snippet(text: string | null | undefined, max: number): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1).replace(/\s+\S*$/, "").trim() + "…";
}

/** Hashtags in a caption — THE hashtag rule (_shared/hashtagRule.ts = public.extract_hashtags). */
export function captionTags(text: string | null | undefined): string[] {
  return captionHashtagKeys(text);
}

export interface ReadablePost {
  url: string;            // canonical, absolute
  path: string;           // site path of the post
  author: string;         // display name
  authorUrl?: string;     // absolute profile URL
  caption: string;
  image?: string;
  date: string;           // ISO
  likes: number;
  comments: number;
  tags: string[];
}

const fmtDate = (iso: string) => {
  try { return new Date(iso).toISOString().slice(0, 10); } catch { return ""; }
};

/** The post page, as a robot that does not run JavaScript should read it. */
export function postBody(p: ReadablePost, site: string): string {
  const alt = p.caption ? `${snippet(p.caption, 120)} — photo by ${p.author}` : `Photo by ${p.author}`;
  let h = `<main data-seo-readable="post"><article>`;
  h += `<h1>Photo by ${esc(p.author)}</h1>`;
  if (p.image) h += `<img src="${esc(p.image)}" alt="${esc(alt)}" loading="lazy">`;
  if (p.caption) h += `<p>${esc(p.caption)}</p>`;
  if (p.tags.length) {
    h += `<p>Hashtags: ${p.tags.map((t) => `<a href="${esc(`${site}/hashtag/${encodeURIComponent(t)}`)}">#${esc(t)}</a>`).join(" ")}</p>`;
  }
  h += `<p>Posted ${esc(fmtDate(p.date))} on 50mm Retina World · ${p.likes} likes · ${p.comments} comments</p>`;
  if (p.authorUrl) h += `<p><a href="${esc(p.authorUrl)}">More photographs by ${esc(p.author)}</a></p>`;
  h += `</article><nav><a href="${esc(site)}/">50mm Retina World — photography community, competitions and courses</a></nav></main>`;
  return h;
}

/**
 * AEO (Owner 2026-11-10): the /help answer pages, as robots read them — the
 * same Owner-approved text the app shows (_shared/answers.ts). `items` is one
 * answer (its own page) or all of them (/help); `others` are linked below.
 */
export interface ReadableAnswer { slug: string; question: string; answer: string[]; links: Array<[string, string]> }
export function answersBody(heading: string, intro: string, items: ReadableAnswer[], others: ReadableAnswer[], site: string): string {
  const one = items.length === 1 && !intro;
  let h = `<main data-seo-readable="answers">`;
  if (!one) h += `<h1>${esc(heading)}</h1>${intro ? `<p>${esc(intro)}</p>` : ""}`;
  for (const a of items) {
    h += `<section id="${esc(a.slug)}">`;
    h += one ? `<h1>${esc(a.question)}</h1>` : `<h2><a href="${esc(`${site}/help/${a.slug}`)}">${esc(a.question)}</a></h2>`;
    for (const p of a.answer) h += `<p>${esc(p)}</p>`;
    if (a.links.length) h += `<p>${a.links.map(([label, to]) => `<a href="${esc(site + to)}">${esc(label)}</a>`).join(" · ")}</p>`;
    h += `</section>`;
  }
  if (others.length) {
    h += `<nav><h2>More questions</h2><ul>`;
    for (const a of others) h += `<li><a href="${esc(`${site}/help/${a.slug}`)}">${esc(a.question)}</a></li>`;
    h += `</ul></nav>`;
  }
  h += `<nav><a href="${esc(site)}/">50mm Retina World — photography community, competitions and courses</a></nav></main>`;
  return h;
}

/** The site's main sections, linked from every page a robot reads (S3: no page is a dead end). */
export const SITE_SECTIONS: Array<[string, string]> = [
  ["Photo feed", "/feed"], ["Competitions", "/competitions"], ["Winners", "/winners"], ["Journal", "/journal"],
  ["Courses", "/courses"], ["Premium Members", "/premium-members"], ["Discover photographers", "/discover"], ["Help and answers", "/help"],
];

/**
 * S3 (item 22): a plain page — heading, its paragraphs (empty ones dropped), its own links, then the site's main
 * sections. Used for detail pages (competition, article, course, featured artist, managed page) and as the floor
 * for every indexable page that had nothing for a robot to read.
 */
export function pageBody(kind: string, heading: string, paras: string[], links: Array<[string, string]>, site: string): string {
  let h = `<main data-seo-readable="${esc(kind)}"><article><h1>${esc(heading)}</h1>`;
  for (const p of paras) if (p && p.trim()) h += `<p>${esc(p.trim())}</p>`;
  if (links.length) h += `<p>${links.map(([label, to]) => `<a href="${esc(site + to)}">${esc(label)}</a>`).join(" · ")}</p>`;
  h += `</article><nav><ul>${SITE_SECTIONS.map(([label, to]) => `<li><a href="${esc(site + to)}">${esc(label)}</a></li>`).join("")}</ul>`;
  h += `<a href="${esc(site)}/">50mm Retina World — photography community, competitions and courses</a></nav></main>`;
  return h;
}

export interface ReadableItem { url: string; title: string; image?: string }

function itemList(items: ReadableItem[]): string {
  if (!items.length) return "";
  let h = `<ul>`;
  for (const it of items) {
    h += `<li><a href="${esc(it.url)}">${esc(it.title)}</a>`;
    if (it.image) h += ` <img src="${esc(it.image)}" alt="${esc(it.title)}" loading="lazy">`;
    h += `</li>`;
  }
  return h + `</ul>`;
}

/**
 * A list page (profile, hashtag, the competitions / journal / courses lists): heading, intro, links to its items,
 * then `related` site links (on-page 7 Dec: each list page points to the answers about it).
 */
export function listBody(kind: string, heading: string, intro: string, items: ReadableItem[], site: string, related: Array<[string, string]> = []): string {
  let h = `<main data-seo-readable="${esc(kind)}"><h1>${esc(heading)}</h1>`;
  if (intro) h += `<p>${esc(intro)}</p>`;
  h += itemList(items);
  if (related.length) h += `<p>${related.map(([label, to]) => `<a href="${esc(site + to)}">${esc(label)}</a>`).join(" · ")}</p>`;
  h += `<nav><a href="${esc(site)}/">50mm Retina World — photography community, competitions and courses</a></nav></main>`;
  return h;
}

export interface HomeSection { heading: string; paras?: string[]; items?: ReadableItem[]; links?: Array<[string, string]> }

/**
 * On-page 7 Dec (Owner: "complete on-page full work so AI, SEO and GEO show the result"): the home page as a robot
 * that does not run JavaScript reads it. Was 57 words (title + description). Every sentence comes from the
 * Owner-approved answers (_shared/answers.ts); the lists are the public competitions, articles and courses.
 */
export function homeBody(heading: string, lead: string, sections: HomeSection[], site: string): string {
  let h = `<main data-seo-readable="home"><h1>${esc(heading)}</h1><p>${esc(lead)}</p>`;
  for (const s of sections) {
    const body = (s.paras ?? []).filter((p) => p && p.trim()).map((p) => `<p>${esc(p.trim())}</p>`).join("") + itemList(s.items ?? []) +
      ((s.links ?? []).length ? `<p>${s.links!.map(([label, to]) => `<a href="${esc(/^https?:/.test(to) ? to : site + to)}">${esc(label)}</a>`).join(" · ")}</p>` : "");
    if (body) h += `<section><h2>${esc(s.heading)}</h2>${body}</section>`;
  }
  h += `<nav><ul>${SITE_SECTIONS.map(([label, to]) => `<li><a href="${esc(site + to)}">${esc(label)}</a></li>`).join("")}</ul></nav></main>`;
  return h;
}
