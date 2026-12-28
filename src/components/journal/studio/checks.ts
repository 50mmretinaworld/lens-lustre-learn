/** "Ready to publish?" — what is still missing, and the article's headings, both read from the text itself. */
import { htmlToText, textStats } from "@/lib/articleHtml";
import type { ArticleFields } from "@/components/journal/studio/useArticleDraft";

export interface Check {
  id: string;
  ok: boolean;
  /** Without these the article cannot be published. The rest is advice. */
  must?: boolean;
  label: string;
  help: string;
}
export interface Heading { text: string; level: number }

export function articleHeadings(html: string): Heading[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll("h1, h2, h3, h4")].map((h) => ({ text: h.textContent?.trim() || "Empty heading", level: Number(h.tagName[1]) }));
}

export function articleChecks(f: ArticleFields): Check[] {
  const doc = new DOMParser().parseFromString(f.body, "text/html");
  const photos = [...doc.querySelectorAll("img")];
  const noAlt = photos.filter((i) => !i.getAttribute("alt")?.trim()).length;
  const { words } = textStats(f.body);
  const title = (f.seoTitle.trim() || f.title.trim()).length;
  const sum = f.excerpt.trim().length;
  const list: Check[] = [
    { id: "title", must: true, ok: f.title.trim().length > 0, label: "Title", help: "Write a title" },
    { id: "body", must: true, ok: !!htmlToText(f.body) || photos.length > 0, label: "Article text", help: "Write the article" },
    { id: "cover", ok: !!f.coverUrl, label: "Cover photo", help: "Shown in the Journal and when shared" },
    { id: "summary", ok: sum >= 50 && sum <= 160, label: "Summary", help: sum > 160 ? `${sum} characters; Google shows about 160` : "50 to 160 characters, shown in Google" },
    { id: "title-length", ok: title > 0 && title <= 60, label: "Title fits in Google", help: title > 60 ? `${title} characters; Google cuts after about 60` : "Up to 60 characters" },
    { id: "tags", ok: f.tags.length > 0, label: "Tags", help: "Helps readers find it" },
    { id: "length", ok: words >= 300, label: "At least 300 words", help: `${words} now` },
  ];
  if (photos.length) list.push({ id: "alt", ok: noAlt === 0, label: "Photos described", help: `${noAlt} of ${photos.length} without a description` });
  if (words >= 400) list.push({ id: "headings", ok: doc.querySelector("h2, h3") !== null, label: "Headings", help: "Long text reads better with headings" });
  return list;
}
