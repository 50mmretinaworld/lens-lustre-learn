/**
 * The article editor's rules that no picture shows: every block must survive save → open → save without a change (else an
 * article opens in HTML view), saved HTML is safe, and the link checker never looks inside a private network.
 */
import { createEditor } from "lexical";
import { describe, expect, it } from "vitest";
import { findInserts } from "@/components/editor/inserts";
import { $loadHtml, $readHtml, EDITOR_NODES, htmlImport, wouldLoseContent } from "@/components/editor/htmlIo";
import { tidyLink } from "@/components/editor/tidyLink";
import { instagramRef, sanitizeArticleHtml, youTubeId } from "@/lib/articleHtml";
import { ownPath } from "@/lib/ownLink";
import { relatedFirst } from "@/lib/relatedArticles";
import { parseBodyHtml } from "@/lib/generateArticlePdf";
import { publicAddress, stateFor } from "../../supabase/functions/_shared/linkCheck";
import { keysInText } from "../../supabase/functions/_shared/referenceSet";

function openAndSave(html: string): string {
  const editor = createEditor({ nodes: EDITOR_NODES, html: { import: htmlImport }, onError: (e) => { throw e; } });
  editor.update(() => $loadHtml(editor, html), { discrete: true });
  return editor.getEditorState().read(() => $readHtml(editor), { editor });
}
const P = "https://cdn.example/a.webp";

const BLOCKS: Record<string, string> = {
  text: '<p>Plain, <strong>bold</strong>, <em>italic</em> and <a href="/courses">a link</a></p><h2>Head</h2><h3>Sub</h3><blockquote>Said</blockquote><p class="a-note">Tip</p>',
  lists: "<ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol>",
  photo: `<figure class="a-img"><img src="${P}" alt="A river" loading="lazy"><figcaption>At dawn</figcaption></figure>`,
  "small photo": `<figure class="a-img a-img--50 a-img--left"><img src="${P}" alt="" loading="lazy"></figure>`,
  "photo of any size": `<figure class="a-img a-img--w" style="--w: 62%"><img src="${P}" alt="" loading="lazy"></figure>`,
  grid: `<div class="a-grid a-grid--3"><img src="${P}" alt="" loading="lazy"><img src="${P}?2" alt="" loading="lazy"><img src="${P}?3" alt="" loading="lazy"></div>`,
  "before and after": `<div class="a-compare"><img src="${P}" alt="Before" loading="lazy"><img src="${P}?2" alt="After" loading="lazy"><p class="a-cap">Same place</p></div>`,
  button: '<div class="a-btn"><a href="/courses">See</a></div><div class="a-btn a-btn--line"><a href="https://example.org/" target="_blank" rel="noopener noreferrer">Out</a></div>',
  questions: '<div class="a-faq"><details><summary>Why?</summary><p>One.</p><p>Two.</p></details></div>',
  contents: '<div class="a-toc"></div><h2>Head</h2>',
  card: `<div class="a-card"><a href="/courses/x"><img src="${P}" alt="" loading="lazy"><span><strong>Street</strong><span>Course</span></span></a></div>`,
  "card with no photo": '<div class="a-card"><a href="/courses/x"><span><strong>Street</strong></span></a></div>',
  columns: `<div class="a-cols"><div class="a-col"><p>Left</p></div><div class="a-col"><figure class="a-img"><img src="${P}" alt="" loading="lazy"></figure></div></div>`,
  table: "<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>",
};

describe("article blocks", () => {
  it.each(Object.entries(BLOCKS))("%s: opened and saved again, nothing changes", (_, html) => {
    const once = openAndSave(html);
    expect(wouldLoseContent(html, once)).toBe(false);
    expect(openAndSave(once)).toBe(once);
    for (const cls of html.match(/a-[a-z]+(?:--\w+)?/g) ?? []) expect(once).toContain(cls);
  });
  it("a YouTube video and an Instagram post stay; any other frame, script or handler goes", () => {
    const yt = '<div class="a-video"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe></div>';
    const ig = '<div class="a-insta"><iframe src="https://www.instagram.com/p/Cabc123/embed"></iframe></div>';
    expect(openAndSave(yt + ig)).toMatch(/dQw4w9WgXcQ[\s\S]*Cabc123/);
    const safe = sanitizeArticleHtml('<iframe src="https://evil.example/"></iframe><p onclick="x()">a</p><script>x()</script><a href="javascript:x()">b</a>');
    expect(safe).not.toMatch(/iframe|onclick|script/i);
  });
});

describe("what a person types", () => {
  it('"/table" and "/columns" put the block of that name first', () => {
    expect(findInserts("table")[0].id).toBe("table");
    expect(findInserts("columns")[0].id).toBe("columns");
    expect(findInserts("youtube")[0].id).toBe("video");
    expect(findInserts("zzz")).toHaveLength(0);
  });
  it("links", () => {
    expect(tidyLink("50mmretina.com/courses")).toBe("https://50mmretina.com/courses");
    expect(tidyLink("/courses")).toBe("/courses");
    expect(tidyLink("javascript:alert(1)")).toBeNull();
    expect(youTubeId("https://youtu.be/dQw4w9WgXcQ?t=3")).toBe("dQw4w9WgXcQ");
    expect(instagramRef("https://www.instagram.com/reels/Cabc123/?x=1")).toBe("reel/Cabc123");
  });
});

it("the PDF keeps the words of every block apart, and says where a button goes", () => {
  const text = (k: string) => parseBodyHtml(BLOCKS[k]).map((b) => (b.kind === "img" ? "[photo]" : b.text));
  expect(text("questions")).toEqual(["Why?", "One.", "Two."]);
  expect(text("table")).toEqual(["A  |  B", "1  |  2"]);
  expect(text("button")).toEqual([expect.stringMatching(/^See: .+\/courses$/), "Out: example.org/"]);
  expect(text("card")).toEqual([expect.stringMatching(/^Street — Course: .+\/courses\/x$/)]);
  expect(text("before and after")).toEqual(["[photo]", "[photo]", "Same place"]);
  expect(text("columns")).toEqual(["Left", "[photo]"]);
  expect(text("contents")).toEqual(["Head"]);
});

it("a photo inside an article, or inside a kept version of one, counts as used", () => {
  const body = '<p>a</p><img src="https://cdn.example/journal-images/u/1.webp?v=2" alt="it&apos;s"><img src="https://elsewhere.example/x.jpg">';
  expect(keysInText(body)).toEqual(["journal-images/u/1.webp"]);
  expect(keysInText({ body, photo_gallery: ["https://cdn.example/journal-images/u/2.webp"] })).toEqual(["journal-images/u/1.webp", "journal-images/u/2.webp"]);
  expect(keysInText(null)).toEqual([]);
});

it("related articles: most tags in common first, then the newest, five at most", () => {
  const a = (id: string, ...tags: string[]) => ({ id, tags });
  expect(relatedFirst([a("new"), a("one", "Street"), a("two", "street", "Light"), a("b"), a("c"), a("d")], ["Street", "light"]).map((x) => x.id)).toEqual(["two", "one", "new", "b", "c"]);
});

describe("link checker", () => {
  it("knows our own links from others", () => {
    expect(["/journal/x", "#head", "https://www.50mmretina.com/courses?a=1", "http://50mmretina.com", "https://50mmretina.com/"].map(ownPath)).toEqual(["/journal/x", "#head", "/courses?a=1", "/", "/"]);
    for (const u of ["", "//evil.example", "https://50mmretina.com.evil.example/x", "https://example.org/50mmretina.com", "mailto:a@b.example", "journal"]) expect(ownPath(u), u).toBeNull();
  });
  it("asks only the open internet", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "2002:7f00:1::", "64:ff9b::a00:1"]) expect(publicAddress(ip), ip).toBe(false);
    for (const ip of ["8.8.8.8", "172.32.0.1", "104.16.1.1", "2606:4700::1111"]) expect(publicAddress(ip), ip).toBe(true);
  });
  it('only "gone" counts as broken', () => {
    expect([200, 404, 410, 403, 429, 500].map(stateFor)).toEqual(["ok", "broken", "broken", "unknown", "unknown", "unknown"]);
  });
});
