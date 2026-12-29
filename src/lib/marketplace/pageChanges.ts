/**
 * Admin → Marketplace: what waits for Publish, by name and page (items 28 29), what must not go out wrong (items 15 72),
 * and in a few words what a published version changed (item 64). The database checks the same rules again on Publish
 * (SQL 20261229_8290: mp_page_ready, mp_page_diff).
 */
import { MARKETPLACE_MENU, type MarketplaceTab } from "./adminMenu";
import { safePath, SECTION_NAMES, type SectionId, type ShopPage } from "./page";

/** The parts of Admin → Shop page (its tabs), as written in the address (?part=). */
export type PagePart = "top" | "look" | "sections" | "cards" | "sell" | "notice";
const PART_NAMES: Record<PagePart, string> = { top: "Top", look: "Colours", sections: "Sections", cards: "Photos", sell: "Sell", notice: "Notice" };

interface Place { name: string; short?: string; tab: MarketplaceTab; part?: PagePart }
const at = (tab: MarketplaceTab, part?: PagePart) => (name: string, short?: string): Place => ({ name, short, tab, part });
const top = at("mp_page", "top"), look = at("mp_page", "look"), notice = at("mp_page", "notice"), cards = at("mp_page", "cards"), sell = at("mp_page", "sell");
const search = at("mp_search"), lic = at("mp_licence"), words = at("mp_words"), seo = at("mp_seo"), who = at("mp_who");

/** Every setting of the page document by its place ("hero.title"); lists are one setting. */
const PLACES: Record<string, Place> = {
  // a whole part (an old version may not hold it yet)
  hero: top("Top of the page"), look: look("Colours"), notice: notice("Notice bar"), card: cards("Photo cards"), sell: sell("Sell your photos"),
  search: search("Search"), lic: lic("Licences"), words: words("Words"), seo: seo("Google words"), who: who("Who can see it"),
  "hero.photo": top("Top photo"), "hero.change": top("Change the top photo"), "hero.dark": top("Darkness of the top photo"),
  "hero.credit": top("Photographer's name on the top photo"), "hero.title": top("Title of the shop", "Title"), "hero.line": top("Line below the title"),
  "hero.place": top("Place of the title"), "hero.size": top("Height of the top"),
  "look.theme": look("Background"), "look.accent": look("Button colour"), "look.buttons": look("Colours of the buttons"),
  "look.buttons.buy": look("Colour of Buy licence"), "look.buttons.cart": look("Colour of + cart"), "look.buttons.apply": look("Colour of Apply"),
  "look.buttons.coupon": look("Colour of Coupon codes"), "look.corners": look("Corners"), "look.font": look("Heading letters"),
  "notice.on": notice("Notice bar"), "notice.text": notice("Words of the notice"), "notice.link": notice("Button of the notice"),
  "notice.to_page": notice("Page the notice button opens"), "notice.from": notice("First day of the notice"), "notice.to": notice("Last day of the notice"),
  sections: at("mp_page", "sections")("Order of the page"),
  "card.name": cards("Title and photographer on a photo"), "card.price": cards("Price on a photo"), "card.hearts": cards("Love on a photo"),
  "card.sold": cards("Sold on a photo"), "card.size": cards("Photo size"), "card.mark": cards("Watermark"), "card.shape": at("mp_card")("Card shape"),
  "sell.photo": sell("Picture of Sell your photos"), "sell.dark": sell("Darkness of the Sell picture"), "sell.side": sell("Place of the Sell box"),
  "words.sellLine": sell("Text of Sell your photos"), "words.sellBtn": sell("Button of Sell your photos"),
  "search.hint": search("Words inside the search box"), "search.cats": search("Category list on the left"), "search.picture": search("Search with a picture"),
  "search.suggest": search("Suggestions while typing"), "search.auto": search("Choose topics by themselves"), "search.topics": search("Quick topics"),
  "search.same": search("Words that mean the same"), "search.blocked": search("Blocked words"),
  cats: at("mp_cats")("Categories"), hideEmpty: at("mp_cats")("Hide empty categories"),
  "lic.std": lic("Standard licence"), "lic.ext": lic("Extended licence"),
  "lic.std.name": lic("Name of the first licence"), "lic.std.line": lic("Short text of the first licence"), "lic.std.yes": lic("Rules of the first licence"),
  "lic.ext.name": lic("Name of the second licence"), "lic.ext.line": lic("Short text of the second licence"), "lic.ext.yes": lic("Rules of the second licence"),
  "words.buy": words("Buy button"), "words.none": words("Search found nothing"), "words.noneLine": words("Line below Search found nothing"),
  "words.closed": words("When the shop is closed"), "words.thanks": words("After paying"), "words.figuresNote": words("Note under Love and Sold"),
  "words.mailTitle": words("Subject of the buyer e-mail"), "words.faq": words("Questions"),
  "seo.title": seo("Google title"), "seo.text": seo("Google text"), "seo.share": seo("Share picture"), "seo.index": seo("Google and other search sites"),
  "seo.ai": seo("AI answers"),
  "who.buy": who("Who can buy"), "who.sell": who("Who can apply to sell"), "who.hearts": who("Who can love a photo"),
  "who.picture": who("Who can search with a picture"), "who.guest": who("People without an account"),
};
/** Lists of rows with an id: a row that changes is one change, a new order is one change. */
const ROWS: Record<string, (row: Record<string, unknown>) => string> = {
  sections: (r) => SECTION_NAMES[r.id as SectionId] ?? String(r.id),
  cats: (r) => String(r.name || r.id),
};
const ROW_WORDS: Record<string, Record<string, (n: string) => string>> = {
  sections: { title: (n) => `Heading of ${n}`, on: (n) => `Show ${n}`, count: (n) => `How many in ${n}` },
  cats: { name: (n) => `Name of the category ${n}`, on: (n) => `Show the category ${n}`, photo: (n) => `Cover of the category ${n}`, icon: (n) => `Icon of the category ${n}` },
};

export interface Change {
  /** Where it is in the document ("hero.title", "sections.3.on", "cats"). */
  path: string;
  /** The box in plain words, "Title of the shop". */
  what: string;
  /** "Shop page, Top" */
  page: string;
  /** The address of the Admin page that holds it. */
  to: string;
  was: unknown;
  now: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const menuName = (tab: MarketplaceTab) => MARKETPLACE_MENU.find((m) => m.tab === tab)?.label ?? tab;
const sentence = (path: string) => { const t = path.split(".").pop()!.replace(/([A-Z])/g, " $1").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

function placeOf(path: string, doc: ShopPage): Place {
  if (PLACES[path]) return PLACES[path];
  const [list, i, key] = path.split(".");
  if (ROWS[list] && i !== undefined) {
    const row = (doc as unknown as Record<string, Record<string, unknown>[]>)[list]?.[Number(i)] ?? {};
    const base = PLACES[list];
    return { ...base, name: (ROW_WORDS[list][key] ?? ((n: string) => `${n}: ${sentence(path)}`))(ROWS[list](row)) };
  }
  // a part this Admin does not know yet (a newer page document): its own words, on the Shop page
  return { name: sentence(path), tab: PLACES[path.split(".")[0]]?.tab ?? "mp_page" };
}
const where = (p: Place) => ({ page: menuName(p.tab) + (p.part ? `, ${PART_NAMES[p.part]}` : ""), to: `/admin/${p.tab}${p.part && p.part !== "top" ? `?part=${p.part}` : ""}` });

/** Every setting that differs from the published page, in the order of the page document. */
export function changeList(live: ShopPage, doc: ShopPage): Change[] {
  const out: Change[] = [];
  const add = (path: string, was: unknown, now: unknown) => { const p = placeOf(path, doc); out.push({ path, what: p.name, ...where(p), was, now }); };
  const walk = (a: unknown, b: unknown, path: string) => {
    if (same(a, b)) return;
    if (Array.isArray(a) && Array.isArray(b) && ROWS[path]) {
      const ids = (l: unknown[]) => l.map((r) => (isObj(r) ? r.id : r));
      if (same(ids(a), ids(b))) { a.forEach((r, i) => walk(r, b[i], `${path}.${i}`)); return; }
      add(path, a, b); return;
    }
    if (isObj(a) && isObj(b) && !(path in PLACES && !Object.keys(PLACES).some((k) => k.startsWith(`${path}.`)))) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], path ? `${path}.${k}` : k);
      return;
    }
    add(path, a, b);
  };
  walk(live, doc, "");
  return out;
}

const at0 = (o: unknown, path: string) => path.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], o);
/** The draft with one change taken back: that setting as it is published. */
export function undoOne(doc: ShopPage, live: ShopPage, path: string): ShopPage {
  const next = structuredClone(doc);
  const keys = path.split("."), last = keys.pop()!;
  const parent = keys.reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], next) as Record<string, unknown> | unknown[] | undefined;
  if (parent) (parent as Record<string, unknown>)[last] = structuredClone(at0(live, path));
  return next;
}

/** A value as the list shows it: "empty", "on", "off", a list with commas. */
export function valueText(v: unknown): string {
  if (v === undefined || v === null || v === "") return "empty";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (Array.isArray(v)) {
    if (!v.length) return "empty";
    const t = v.map((x) => (Array.isArray(x) ? x.filter(Boolean).join(": ") : isObj(x) ? String(x.name ?? x.title ?? x.id ?? "") : String(x))).filter(Boolean).join(", ");
    return t.length > 80 ? `${t.slice(0, 79)}…` : t || "empty";
  }
  if (isObj(v)) return Object.values(v).filter((x) => x !== "" && x !== null).map(String).join(", ") || "empty";
  const t = String(v);
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

// ── words that must not be empty, and the notice (items 15 and 72) ──
/** The boxes that must not be empty; the database refuses to publish a page with one of them empty. */
export const REQUIRED: { path: string; name: string; message: string }[] = [
  { path: "hero.title", name: "Title of the shop", message: "The shop needs a title. Publish waits for it." },
  { path: "words.buy", name: "Buy button", message: "The Buy button needs a word. Publish waits for it." },
  { path: "lic.std.name", name: "Name of the first licence", message: "The first licence needs a name. Publish waits for it." },
  { path: "lic.ext.name", name: "Name of the second licence", message: "The second licence needs a name. Publish waits for it." },
  { path: "seo.title", name: "Google title", message: "Google needs a title. Publish waits for it." },
];
export const requiredOf = (path: string) => REQUIRED.find((r) => r.path === path);
export const isEmptyAt = (doc: ShopPage, path: string) => String(at0(doc, path) ?? "").trim() === "";

export const NOTICE_DATES = "Last day is before the first day.";
export const NOTICE_LINK = "Only a page of this site, such as /marketplace/collections.";
export function noticeProblems(n: ShopPage["notice"]): { to?: string; to_page?: string } {
  return {
    to: n.from && n.to && n.to < n.from ? NOTICE_DATES : undefined,
    to_page: n.to_page.trim() && !safePath(n.to_page.trim()) ? NOTICE_LINK : undefined,
  };
}

/** What Publish would refuse, in the words the database uses (MP-PAGE-013). */
export function pageProblems(doc: ShopPage): string[] {
  const out = REQUIRED.filter((r) => isEmptyAt(doc, r.path)).map((r) => `${r.name} is empty`);
  const n = noticeProblems(doc.notice);
  if (n.to) out.push("Notice bar: the last day is before the first day");
  if (n.to_page) out.push("Notice bar: the button opens only a page of this site");
  return out;
}

// ── a published version in a few words (item 64) ──
/** "Title, button colour and 2 sections changed" from mp_page_diff's list ("hero.title", "sections#2", "notice.on=false"). */
export function versionWords(changed: string[] | null | undefined): string {
  if (!changed) return "The first page";
  if (!changed.length) return "Nothing changed";
  const off: string[] = [], parts: string[] = [];
  for (const c of changed) {
    const [path, state] = c.split("=");
    const [list, n] = path.split("#");
    if (n !== undefined) { parts.push(list === "sections" ? `${n} ${n === "1" ? "section" : "sections"}` : list === "cats" ? `${n} ${n === "1" ? "category" : "categories"}` : `${PLACES[list]?.name ?? sentence(list)}`); continue; }
    const p = PLACES[path], name = p?.short ?? p?.name ?? sentence(path);
    if (state === "true" || state === "false") off.push(`${name} turned ${state === "true" ? "on" : "off"}`);
    else parts.push(name);
  }
  const low = (t: string, i: number) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  const list = (l: string[]) => (l.length > 4 ? [...l.slice(0, 3), `${l.length - 3} more`] : l);
  const join = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
  const named = parts.length ? `${join(list(parts).map(low))} changed` : "";
  const said = [named, ...off.map((t, i) => low(t, named || i ? 1 : 0))].filter(Boolean);
  return join(said);
}
