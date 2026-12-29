/**
 * Photo Marketplace — the shop page an admin edits (SQL 20261228_8160; design approved by the Owner, 28 Dec 2026).
 *
 * One document (`ShopPage`) holds everything that can be changed in Admin → Marketplace. The database keeps only what an
 * admin saved; STANDARD fills the rest, so a new part of the page works before anyone has touched it.
 * The shop, the photo page and the admin's live preview all read this one shape.
 */
import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { previewUrl } from "./photos";
import { asCardShape, DEFAULT_SHAPE, type CardShape } from "./cardView";

const db = supabase as unknown as SupabaseClient;

export type SectionId = "cats" | "choice" | "colls" | "fresh" | "loved" | "people" | "licence" | "sell" | "faq";
export type Access = "off" | "selected" | "all";
export interface ShopSection { id: SectionId; title: string; on: boolean; count: number }
export interface ShopCategory { id: string; name: string; icon: string; photo: string; on: boolean }
/**
 * `full` = the whole licence in plain words, behind "Read the full licence" on the photo page (SQL 20261229_8320). It lives
 * inside the licence, so an order keeps it with the other licence words of its day (mp_orders.licence_words, SQL 8170).
 */
export interface LicenceWords { name: string; line: string; yes: string[]; full: string }

/** Buttons with a colour of their own (Owner, 29 Dec 2026; SQL 20261229_8220). "" = Buy: the colour of all buttons; Apply: quiet grey. */
export type ButtonKind = "buy" | "cart" | "apply" | "coupon";

/**
 * The words around the Love and Sold figures, changed with the pencil in Admin → Photos. Live at once for the whole shop, not
 * part of the draft. `…Name` = the label in Admin; `…Pre` / `…Post` = before and after the number in the shop.
 */
export interface FigureWords { loveName: string; lovePre: string; lovePost: string; soldName: string; soldPre: string; soldPost: string }
export const FIGURE_WORDS: FigureWords = { loveName: "Love: our score", lovePre: "Score", lovePost: "", soldName: "Sold: reported by us", soldPre: "", soldPost: "sold, reported by us" };
export function fullFigureWords(saved: unknown): FigureWords {
  const w = fill(FIGURE_WORDS, saved);
  return { ...w, loveName: w.loveName.trim() || FIGURE_WORDS.loveName, soldName: w.soldName.trim() || FIGURE_WORDS.soldName };
}
/** "Score 82", "9 sold, reported by us" in the admin's own words. */
export const figureText = (w: FigureWords, kind: "love" | "sold", n: number) =>
  [kind === "love" ? w.lovePre : w.soldPre, n.toLocaleString("en-IN"), kind === "love" ? w.lovePost : w.soldPost].map((x) => x.trim()).filter(Boolean).join(" ");

/** The usual note under the figures our team gives a photo. Admin → Marketplace → Words and pages can change the wording. */
export const FIGURES_NOTE = "Score and sold figures are given by 50mm Retina World. They are not counted from this site.";

export interface ShopPage {
  hero: { photo: string; change: "same" | "day" | "visit"; title: string; line: string; dark: number; place: "left" | "centre"; size: "Small" | "Medium" | "Large"; credit: boolean };
  sell: { photo: string; dark: number; side: "left" | "right" };
  look: { theme: "Light" | "Dark"; accent: string; buttons: Record<ButtonKind, string>; corners: "Square" | "Soft" | "Round"; font: "Archivo" | "Poppins" | "Playfair Display" };
  notice: { on: boolean; text: string; link: string; to_page: string; from: string; to: string };
  sections: ShopSection[];
  /** `hearts` = the heart button, `sold` = the Sold icon on a photo that was really sold. No number is shown with either (Owner, 28 Dec 2026). */
  /** `shape` = the one shape of every photo card (Admin → Card Design; SQL 20261229_8230). */
  card: { price: boolean; hearts: boolean; sold: boolean; name: boolean; size: "Small" | "Medium" | "Large"; mark: "Light" | "Normal" | "Strong"; shape: CardShape };
  search: { hint: string; cats: boolean; picture: boolean; suggest: boolean; auto: boolean; topics: string[]; same: [string, string][]; blocked: string[] };
  cats: ShopCategory[];
  hideEmpty: boolean;
  lic: { std: LicenceWords; ext: LicenceWords };
  /** `tax` = the line under Buy, one of TAX_LINES ("" = no line). The receipt prints the same saved words (SQL 8330). */
  words: { buy: string; none: string; noneLine: string; sellLine: string; sellBtn: string; thanks: string; closed: string; mailTitle: string; figuresNote: string; tax: string; faq: [string, string][] };
  seo: { title: string; text: string; share: string; index: boolean; ai: boolean };
  who: { buy: Access; sell: Access; hearts: Access; picture: Access; guest: boolean };
}

export const SECTION_NAMES: Record<SectionId, string> = {
  cats: "Categories", choice: "Editor's choice", colls: "Collections", fresh: "New photos", loved: "Most loved",
  people: "Photographers", licence: "How licences work", sell: "Sell your photos", faq: "Questions",
};
/** "paw-print" → "PawPrint" (the names of the site's icon list, lib/categories.ts). */
export const iconName = (kebab: string) => (kebab === "star" ? "Stars" : kebab.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(""));

/** Sections that show a number of things (the others have no "how many"). */
export const COUNTED: SectionId[] = ["cats", "choice", "colls", "fresh", "loved", "people"];

export const FIRST_CATEGORIES: ShopCategory[] = ([
  ["wildlife", "Wildlife", "paw-print"], ["portrait", "Portrait", "user"], ["street", "Street", "footprints"], ["landscape", "Landscape", "mountain"],
  ["macro", "Macro", "flower-2"], ["travel", "Travel", "luggage"], ["aerial", "Aerial", "plane"], ["nature", "Nature", "trees"], ["bird", "Bird", "bird"],
  ["night", "Night", "moon"], ["fashion", "Fashion", "shirt"], ["still-life", "Still life", "lamp"], ["cultural", "Cultural", "landmark"], ["astro", "Astro", "star"],
  ["architecture", "Architecture", "building-2"],
] as const).map(([id, name, icon]) => ({ id, name, icon, photo: "", on: true }));

/** The three choices of the tax line under Buy (Admin → Marketplace → Words and pages). */
export const TAX_LINES = [["Price includes GST.", "With GST"], ["Price without GST.", "Without GST"], ["", "No line"]] as const;

const NEVER = [
  "You may not:",
  "- sell, give away or share the photo file itself, or let other people download it",
  "- say that you took the photo, or use it in a logo or trademark",
  "- use the photo in a way that breaks the law, or that shows a person in it in a false or hurtful way",
].join("\n");
const LICENCE_END = [
  "You may crop, resize and edit the photo. The photographer keeps the copyright. The licence is for you, or for the one company you bought it for, and it has no end date.",
  "If these rules are broken, the licence ends.",
].join("\n\n");

/** The standard full licences, in plain words, from the short rules of each licence and their limits. An admin can change them. */
export const STANDARD_FULL = {
  std: [
    "The Standard licence lets you use one photo, the one you bought, under the licence number on your licence.",
    ["You may:", "- use the photo on websites, blogs, social media and in apps", "- print it in up to 5,000 copies in all, for example in brochures, magazines and books",
      "- use it in advertising, but not on products for sale"].join("\n"),
    [NEVER, "- put the photo on products for sale, such as prints, mugs, T-shirts or cards (the Extended licence allows this)", "- print more than 5,000 copies"].join("\n"),
    LICENCE_END,
  ].join("\n\n"),
  ext: [
    "The Extended licence lets you use one photo, the one you bought, under the licence number on your licence.",
    ["You may:", "- do everything the Standard licence allows, with no limit on the number of copies", "- put the photo on products for sale, such as prints, mugs, T-shirts and cards",
      "- use it in large adverts, on packaging and on merchandise"].join("\n"),
    NEVER,
    LICENCE_END,
  ].join("\n\n"),
};

export const STANDARD: ShopPage = {
  hero: { photo: "", change: "same", title: "Photo Marketplace", line: "Licences for photos by real photographers. Our team checks every photo.", dark: 35, place: "centre", size: "Large", credit: true },
  sell: { photo: "", dark: 0, side: "left" },
  look: { theme: "Light", accent: "#d9380f", buttons: { buy: "", cart: "#ea580c", apply: "", coupon: "#c2410c" }, corners: "Soft", font: "Archivo" },
  notice: { on: false, text: "", link: "", to_page: "", from: "", to: "" },
  sections: [
    { id: "cats", title: "Choose by category", on: true, count: 8 }, { id: "choice", title: "Editor's choice", on: true, count: 5 },
    { id: "colls", title: "Collections", on: true, count: 3 }, { id: "fresh", title: "New photos", on: true, count: 12 },
    { id: "loved", title: "Most loved this month", on: true, count: 4 }, { id: "people", title: "Meet the photographers", on: true, count: 5 },
    { id: "licence", title: "Two licences, plain words", on: true, count: 0 }, { id: "sell", title: "Sell your photos here", on: true, count: 0 },
    { id: "faq", title: "Questions", on: true, count: 0 },
  ],
  card: { price: true, hearts: true, sold: true, name: true, size: "Medium", mark: "Light", shape: DEFAULT_SHAPE },
  search: { hint: "Search photos", cats: true, picture: true, suggest: true, auto: false, topics: [], same: [], blocked: [] },
  cats: FIRST_CATEGORIES,
  hideEmpty: true,
  lic: {
    std: { name: "Standard", line: "For websites, social media and small print runs.", yes: ["Websites, blogs, social media and apps", "Print up to 5,000 copies (brochures, magazines, books)", "Advertising, but not on products for sale"], full: STANDARD_FULL.std },
    ext: { name: "Extended", line: "For products you sell and large print runs.", yes: ["Everything in Standard, with no copy limit", "On products for sale (prints, mugs, T-shirts, cards)", "Large adverts, packaging and merchandise"], full: STANDARD_FULL.ext },
  },
  words: {
    buy: "Buy licence", none: "No photo found", noneLine: "Try another word, or choose a category.",
    sellLine: "Set your own price. We check every photo and pay into your 50mm Retina World Wallet.", sellBtn: "Apply to sell",
    thanks: "Thank you. Your photo is ready to download.", closed: "The Marketplace opens soon.", mailTitle: "Your photo licence from 50mm Retina World",
    figuresNote: FIGURES_NOTE,
    // no line until an admin chooses one: no GST is added to a price today, and a line must never say what is not so
    tax: "",
    faq: [["What do I get after I pay?", "The full-size photo without a watermark, and a licence with its own number."], ["Can I print it on a T-shirt I sell?", "Yes, with the Extended licence."], ["Who checks the photos?", "Our team looks at every photo before it goes on sale."]],
  },
  seo: { title: "Photo Marketplace | 50mm Retina World", text: "Buy licences for photos by real photographers. Wildlife, travel, street and more, each photo checked by our team.", share: "", index: true, ai: true },
  who: { buy: "all", sell: "all", hearts: "all", picture: "all", guest: true },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The saved value when it has the same kind as the standard one, else the standard one. Lists are taken whole. */
function fill<T>(std: T, got: unknown): T {
  if (Array.isArray(std)) return (Array.isArray(got) ? got : std) as T;
  if (isObj(std)) {
    const g = isObj(got) ? got : {};
    return Object.fromEntries(Object.entries(std).map(([k, v]) => [k, fill(v, g[k])])) as T;
  }
  return (typeof got === typeof std ? got : std) as T;
}

/** The note under our figures on the photo page: the admin's words, or the usual ones when the box is left empty. It is never blank. */
export function figuresNote(page: Pick<ShopPage, "words">): string {
  return (page.words.figuresNote ?? "").trim() || FIGURES_NOTE;
}

/** The full licence text: the admin's words, or the standard ones when the box was left empty. A buyer always has the terms. */
export const fullLicence = (lic: Pick<LicenceWords, "full">, k: "std" | "ext") => lic.full.trim() || STANDARD_FULL[k];

/** A whole page from whatever is saved. Sections unknown to this version are dropped; new ones come last. */
export function fullPage(saved: unknown): ShopPage {
  const p = fill(STANDARD, saved);
  p.card.shape = asCardShape(p.card.shape);
  const known = p.sections.filter((s) => isObj(s) && s.id in SECTION_NAMES)
    .map((s) => ({ ...STANDARD.sections.find((x) => x.id === s.id)!, ...s }));
  const seen = new Set(known.map((s) => s.id));
  return structuredClone({ ...p, sections: [...known.filter((s, i) => known.findIndex((x) => x.id === s.id) === i), ...STANDARD.sections.filter((s) => !seen.has(s.id))] });
}

/** The address of a page picture: a shop photo's preview, an uploaded picture, or null. */
export function pictureUrl(v: string | null | undefined): string | null {
  if (!v) return null;
  return v.startsWith("https://") ? v : previewUrl(v);
}

// ── colours ─────────────────────────────────────────────────────────────────────────────────────────────────────
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const DARK_INK = "#141416", LIGHT_INK = "#ffffff";
/** Black or white, whichever reads better on this colour. */
export const inkOn = (hex: string) => (contrast(luminance(hex), luminance(DARK_INK)) > contrast(luminance(hex), 1) ? DARK_INK : LIGHT_INK);

/** "#d9380f" → "12 87% 45%" (the form of the site's colour tokens). */
export function hsl(hex: string): string {
  const [r, g, b] = channels(hex);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return `${Math.round(h * 60)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

const PAGE_BG = { Light: "#ffffff", Dark: "#121214" } as const;
/** A button must stand out from the page: a colour too close to the background turns to the page's own ink. */
export function buttonColour(look: Pick<ShopPage["look"], "theme" | "accent">, colour = look.accent): string {
  const bg = PAGE_BG[look.theme];
  return contrast(luminance(colour), luminance(bg)) < 1.6 ? (look.theme === "Dark" ? "#f6f6f7" : DARK_INK) : colour;
}

const FONT: Record<ShopPage["look"]["font"], string> = {
  Archivo: '"MP Archivo", "Archivo", "Inter", sans-serif', Poppins: '"MP Poppins", "Inter", sans-serif', "Playfair Display": '"MP Playfair", Georgia, serif',
};
const RADIUS: Record<ShopPage["look"]["corners"], string> = { Square: "0px", Soft: "10px", Round: "20px" };

/** The look as CSS variables; marketplace.css reads them on every marketplace screen. */
export function lookVars(look: ShopPage["look"]): Record<string, string> {
  const btn = buttonColour(look), own: Record<string, string> = {};
  for (const [k, v] of Object.entries(look.buttons)) {
    if (!v) continue;
    const c = buttonColour(look, v);
    own[`--mps-${k}`] = c; own[`--mps-${k}-on`] = contrast(luminance(c), 1) >= 3 ? LIGHT_INK : DARK_INK; // bold words and icons: white as long as it reads
  }
  return { ...own, "--mps-ac": btn, "--mps-on": inkOn(btn), "--mps-ac-hsl": hsl(btn), "--mps-on-hsl": hsl(inkOn(btn)), "--mps-rad": RADIUS[look.corners], "--mps-head": FONT[look.font] };
}

// ── small rules used by the shop and the admin preview ──────────────────────────────────────────────────────────
/** Does the notice show today? Dates are days in India; an empty one has no limit. */
export function noticeShows(n: ShopPage["notice"], now = new Date()): boolean {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return n.on && n.text.trim() !== "" && (!n.from || today >= n.from) && (!n.to || today <= n.to);
}

/** Only places inside this site can be opened from the notice bar. */
export const safePath = (p: string) => (/^\/(?!\/)[^\s\\]*$/.test(p) ? p : "");

/** The photo a preview file belongs to ("market/preview/<photo>.webp"); null for the admin's own picture. */
export const photoOfPreview = (v: string) => /^market\/preview\/([0-9a-f-]{36})\.webp$/.exec(v)?.[1] ?? null;

/** The top photo: the chosen one, or one of Editor's choice that changes every day / every visit. */
export function heroPicture<T extends { preview_key: string | null; seller_id: string; seller_name: string | null }>(page: ShopPage, choice: T[], seed: { day: number; visit: number }): { url: string | null; by: T | null } {
  const { photo, change } = page.hero;
  const list = choice.filter((c) => c.preview_key);
  if ((change !== "same" || !photo) && list.length) {
    const c = list[(change === "visit" ? seed.visit : change === "day" ? seed.day : 0) % list.length];
    return { url: previewUrl(c.preview_key), by: c };
  }
  return { url: pictureUrl(photo), by: list.find((c) => c.preview_key === photo) ?? null };
}

/**
 * Rows of photos that all end on the same edge, with no photo cut. `ratios` = width ÷ height of each photo.
 * Returns each photo's [width, height] in px. The last row is never blown up more than 1.7 times.
 */
export function justify(ratios: number[], width: number, height: number, gap = 12): [number, number][] {
  if (!ratios.length || width <= 0) return [];
  const all = ratios.reduce((a, r) => a + r, 0);
  const n = Math.min(ratios.length, Math.max(1, Math.round((all * height) / width)));
  const rows: number[][] = Array.from({ length: n }, () => []);
  let run = 0;
  ratios.forEach((r, i) => { rows[Math.min(n - 1, Math.floor(((run + r / 2) / all) * n))].push(i); run += r; });
  const out: [number, number][] = [];
  for (const row of rows) {
    if (!row.length) continue;
    const sum = row.reduce((a, i) => a + ratios[i], 0);
    const h = Math.min((width - gap * (row.length - 1) - 1) / sum, height * 1.7);
    for (const i of row) out[i] = [ratios[i] * h, h];
  }
  return out;
}

// ── reading it ──────────────────────────────────────────────────────────────────────────────────────────────────
export interface ShopMay { buy: boolean; sell: boolean; hearts: boolean; picture: boolean }
export interface ShopPageState { open: boolean; page: ShopPage; may: ShopMay; figureWords: FigureWords }
const NOTHING: ShopMay = { buy: false, sell: false, hearts: false, picture: false };

export async function readShopPage(): Promise<ShopPageState> {
  const { data, error } = await db.rpc("mp_shop_page");
  if (error) throw error;
  const d = (data ?? {}) as { open?: boolean; page?: unknown; may?: Partial<ShopMay>; figureWords?: unknown };
  return { open: d.open === true, page: fullPage(d.page), may: { ...NOTHING, ...d.may }, figureWords: fullFigureWords(d.figureWords) };
}

export const SHOP_PAGE_KEY = ["marketplace", "page"] as const;

/** The page every marketplace screen is drawn from. Until it is there, the standard page is used and nothing is allowed. */
export function useShopPage(userId?: string | null): ShopPageState & { ready: boolean } {
  const q = useQuery({ queryKey: [...SHOP_PAGE_KEY, userId ?? "guest"], queryFn: readShopPage, staleTime: 60_000, retry: 1 });
  return q.data ? { ...q.data, ready: true } : { open: true, page: STANDARD, may: NOTHING, figureWords: FIGURE_WORDS, ready: q.isError };
}
