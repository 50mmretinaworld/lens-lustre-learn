/**
 * PASTING FROM WORD, GOOGLE DOCS AND WEB PAGES. Keeps headings, lists, links, tables, bold and italic; drops fonts,
 * colours and hidden code. Word writes its lists as plain paragraphs with a typed bullet; they become real lists here.
 * Photos: one that travels inside the text is uploaded; one that only points at another site cannot be kept.
 */
export interface Pasted {
  html: string;
  /** Photos found inside the text, to be uploaded; `<img data-pasted="0">` marks where each one goes. */
  photos: File[];
  /** Photos that could not come along. */
  lost: number;
}

const OUR_PHOTO = /^https:\/\/(?:[\w-]+\.)*(?:50mmretina\.com|supabase\.co|r2\.dev)\//i;

function fileFrom(data: string, n: number): File | null {
  const m = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([\s\S]+)$/i.exec(data);
  if (!m) return null;
  try {
    const raw = atob(m[2].replace(/\s/g, ""));
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    return new File([bytes], `pasted-${n + 1}.${m[1].split("/")[1]}`, { type: m[1] });
  } catch {
    return null;
  }
}

const unwrap = (el: Element) => el.replaceWith(...el.childNodes);

/** <p class=MsoListParagraph style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">·</span>text</p> … → ul / ol */
function wordLists(body: HTMLElement) {
  const isItem = (el: Element | null): el is HTMLElement => !!el && el.tagName === "P" && /mso-list:\s*l\d+/i.test(el.getAttribute("style") ?? "");
  for (let first = [...body.querySelectorAll("p")].find(isItem); first; first = [...body.querySelectorAll("p")].find(isItem)) {
    const run: HTMLElement[] = [];
    for (let el: Element | null = first; isItem(el); el = el.nextElementSibling) run.push(el);
    const mark = document.createComment("");
    first.before(mark);
    const open: { level: number; list: HTMLElement }[] = [];
    for (const p of run) {
      const level = Number(/level(\d+)/i.exec(p.getAttribute("style") ?? "")?.[1] ?? 1);
      const bullet = [...p.querySelectorAll<HTMLElement>("span")].find((s) => /mso-list:\s*ignore/i.test(s.getAttribute("style") ?? ""));
      const numbered = /^\s*(?:\d+|[a-z]{1,3})[.)]/i.test(bullet?.textContent ?? "");
      bullet?.remove();
      while (open.length && open[open.length - 1].level > level) open.pop();
      let top = open[open.length - 1];
      if (!top || top.level < level) {
        const list = document.createElement(numbered ? "ol" : "ul");
        // a list inside a list sits in its own item, the way the editor writes it
        if (top) { const li = document.createElement("li"); li.append(list); top.list.append(li); } else mark.before(list);
        top = { level, list };
        open.push(top);
      }
      const li = document.createElement("li");
      li.append(...p.childNodes);
      top.list.append(li);
      p.remove();
    }
    mark.remove();
  }
}

export function cleanPaste(raw: string): Pasted {
  const doc = new DOMParser().parseFromString(raw.replace(/<!--[\s\S]*?-->/g, ""), "text/html");
  const { body } = doc;
  body.querySelectorAll("style, script, meta, link, title, xml, noscript, button, input, select, textarea").forEach((e) => e.remove());
  for (const e of [...body.querySelectorAll("*")]) if (e.tagName.includes(":")) unwrap(e);
  wordLists(body);
  // Google Docs wraps everything in <b style="font-weight:normal">
  for (const b of body.querySelectorAll<HTMLElement>("b, strong")) if (/^(normal|[1-4]00)$/.test(b.style.fontWeight)) unwrap(b);
  // the article's title is its only H1
  for (const h of [...body.querySelectorAll("h1, p.MsoTitle")]) { const h2 = doc.createElement("h2"); h2.append(...h.childNodes); h.replaceWith(h2); }
  for (const h of [...body.querySelectorAll("h5, h6")]) { const h4 = doc.createElement("h4"); h4.append(...h.childNodes); h.replaceWith(h4); }
  // a heading is bold already
  for (const b of [...body.querySelectorAll("h2 b, h2 strong, h3 b, h3 strong, h4 b, h4 strong")]) unwrap(b);
  for (const s of body.querySelectorAll<HTMLElement>("h2 span, h3 span, h4 span")) s.style.removeProperty("font-weight");

  const photos: File[] = [];
  let lost = 0;
  for (const img of [...body.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    if (OUR_PHOTO.test(src)) continue;
    const file = fileFrom(src, photos.length);
    if (file) { img.setAttribute("src", ""); img.dataset.pasted = String(photos.push(file) - 1); } else { lost++; img.remove(); }
  }
  for (const e of body.querySelectorAll<HTMLElement>("*")) {
    const { fontWeight, fontStyle, textDecoration, textDecorationLine } = e.style;
    const line = /underline|line-through/.exec(textDecorationLine || textDecoration)?.[0];
    const link = e.tagName === "A" || e.closest("a");
    e.removeAttribute("style");
    e.removeAttribute("class");
    e.removeAttribute("id");
    e.removeAttribute("dir");
    if (/^(bold|[6-9]00)$/.test(fontWeight)) e.style.fontWeight = "700";
    if (fontStyle === "italic") e.style.fontStyle = "italic";
    if (line && !link) e.style.textDecoration = line;
  }
  // Word and Docs leave empty paragraphs as spacing; the article has its own
  for (const p of [...body.querySelectorAll("p")]) if (!p.textContent?.replace(/\u00a0/g, " ").trim() && !p.querySelector("img")) p.remove();
  for (const br of [...body.querySelectorAll(":scope > br")]) br.remove();
  return { html: body.innerHTML, photos, lost };
}
