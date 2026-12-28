/**
 * WHAT AN ARTICLE CAN DO ONCE IT IS ON SCREEN. The saved HTML is plain; this adds the moving parts to it, the same in the
 * preview and on the published page:
 *   contents list    built from the headings that are really there
 *   before / after   a slider over the two photos
 *   photos           a tap opens them full screen (the page shows the viewer)
 *   links            to our own pages open without reloading the site
 * Returns a function that removes the listeners.
 */
export interface ArticlePhoto { src: string; alt: string; caption: string }

const PHOTOS = "figure.a-img img, .a-grid img, .a-compare img, p > img";

const captionOf = (img: HTMLImageElement) =>
  img.dataset.caption ?? img.closest("figure")?.querySelector("figcaption")?.textContent?.trim() ?? img.closest(".a-compare")?.querySelector(".a-cap")?.textContent?.trim() ?? "";

export function headingId(text: string, taken: Set<string>): string {
  const base = text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "part";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

function contents(root: HTMLElement) {
  const taken = new Set<string>();
  const heads = [...root.querySelectorAll<HTMLElement>("h1, h2, h3")].filter((h) => h.textContent?.trim());
  for (const h of heads) h.id = headingId(h.textContent ?? "", taken);
  for (const box of root.querySelectorAll<HTMLElement>(".a-toc")) {
    box.replaceChildren();
    if (!heads.length) continue;
    const list = document.createElement("ol");
    for (const h of heads) {
      const li = document.createElement("li");
      if (h.tagName === "H3") li.className = "a-toc-sub";
      const a = document.createElement("a");
      a.href = `#${h.id}`;
      a.textContent = h.textContent;
      li.append(a);
      list.append(li);
    }
    box.append(list);
  }
}

function slider(box: HTMLElement) {
  if (box.classList.contains("a-compare--on") || box.querySelectorAll("img").length < 2) return;
  const range = document.createElement("input");
  range.type = "range";
  range.min = "0";
  range.max = "100";
  range.value = "50";
  range.setAttribute("aria-label", "Compare before and after");
  const move = () => box.style.setProperty("--at", `${range.value}%`);
  range.addEventListener("input", move);
  const knob = document.createElement("span");
  knob.className = "a-compare-line";
  const stage = document.createElement("div");
  stage.className = "a-compare-stage";
  stage.append(...box.querySelectorAll("img"), knob, range);
  box.prepend(stage);
  box.classList.add("a-compare--on");
  move();
}

export function enhanceArticle(root: HTMLElement, on: { openPhoto?: (all: ArticlePhoto[], index: number) => void; openPage?: (path: string) => void } = {}): () => void {
  contents(root);
  root.querySelectorAll<HTMLElement>(".a-compare").forEach(slider);
  const click = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const link = t.closest("a");
    if (link) {
      const href = link.getAttribute("href") ?? "";
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      if (href.startsWith("#")) {
        const to = root.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`);
        if (to) { e.preventDefault(); to.scrollIntoView({ behavior: "smooth", block: "start" }); }
        return;
      }
      const own = /^(?:https?:\/\/(?:www\.)?50mmretina\.com)?(\/(?!\/).*)$/i.exec(href);
      if (own && on.openPage && link.target !== "_blank") { e.preventDefault(); on.openPage(own[1]); }
      return;
    }
    if (!(t instanceof HTMLImageElement) || !on.openPhoto || !t.matches(PHOTOS)) return;
    const all = [...root.querySelectorAll<HTMLImageElement>(PHOTOS)];
    on.openPhoto(all.map((i) => ({ src: i.currentSrc || i.src, alt: i.alt, caption: captionOf(i) })), all.indexOf(t));
  };
  root.addEventListener("click", click);
  root.classList.toggle("a-photos-open", !!on.openPhoto);
  return () => root.removeEventListener("click", click);
}
