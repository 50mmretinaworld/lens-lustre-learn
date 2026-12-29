/**
 * Admin → Marketplace: the calls behind its pages (SQL 20261228_8160, 8170, 8180). The database checks the admin role and
 * every value again in each of them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency } from "./money";
import { fullFigureWords, fullPage, type FigureWords, type ShopPage } from "./page";
import type { Figures } from "./shop";
import { changeList } from "./pageChanges";

const db = supabase as unknown as SupabaseClient;
async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ── the page and its draft ──
/** `changed` and `same` come with SQL 20261229_8290 (mp_page_diff); before it they are missing. */
export interface PageVersion { id: number; at: string; note: string | null; by: string | null; changed?: string[] | null; same?: boolean }
/** `planAt`: the minute the draft is published by itself (SQL 8290), or null. */
export interface AdminPageState { live: ShopPage; doc: ShopPage; rev: number; version: number; publishedAt: string | null; versions: PageVersion[]; planAt: string | null; planBy: string | null }

export async function adminPage(): Promise<AdminPageState> {
  const r = await call<{ live: unknown; draft: unknown; rev: number; version: number; published_at: string | null; versions: PageVersion[] | null; plan_at?: string | null; plan_by?: string | null }>("admin_mp_page");
  return { live: fullPage(r.live), doc: fullPage(r.draft ?? r.live), rev: Number(r.rev), version: Number(r.version), publishedAt: r.published_at, versions: r.versions ?? [],
    planAt: r.plan_at ?? null, planBy: r.plan_by ?? null };
}
/** null = throw the draft away. Answers the draft's new number; another admin's change in between is refused (MP-PAGE-009). */
export const savePage = async (doc: ShopPage | null, rev: number) => Number(await call<number>("admin_mp_page_save", { _doc: doc, _rev: rev }));
export const publishPage = (rev: number) => call<{ rev: number; version: number }>("admin_mp_page_publish", { _rev: rev, _note: null });
export const pageVersion = async (id: number) => fullPage(await call<unknown>("admin_mp_page_version", { _id: id }));
/** The draft goes live by itself at `at` (null = cancel the plan). Answers the planned minute. */
export const planPage = async (at: string | null) => (await call<{ plan_at: string | null }>("admin_mp_page_plan", { _at: at })).plan_at;

/** How many settings differ from the published page (what "3 changes not published" counts): the rows of "See them". */
export function countChanges(live: ShopPage, doc: ShopPage): number {
  return changeList(live, doc).length;
}

// ── the words of the buyer e-mail and the photographer messages (SQL 8290) ──
export const MAIL_KINDS = [
  ["buyer", "E-mail to the buyer"], ["ready", "Photo is ready"], ["live", "Photo is on sale"], ["rejected", "Photo was not accepted"], ["failed", "Photo could not be used"],
] as const;
export type MailKind = (typeof MAIL_KINDS)[number][0];
export interface MailWords { subject: string; body: string }
export interface MailState {
  mails: Partial<Record<MailKind, MailWords>>;
  /** The subject the buyer gets now when no own subject is saved, and the "After paying" line of the page. */
  subject: string; thanks: string;
  sample: { name: string; photo: string; preview: string | null; licence: string };
}
export const adminMails = () => call<MailState>("admin_mp_mails");
export const saveMails = (mails: Partial<Record<MailKind, MailWords>>) => call<MailState>("admin_mp_mails_save", { _mails: mails });
/** The buyer e-mail to the admin's own address; a photographer message into the admin's own bell. */
export const testMail = (kind: MailKind, mail: MailWords) => call<null>("admin_mp_mail_test", { _kind: kind, _mail: mail });
/** The placeholders that each kind understands, as mp_mail_fill / mp_news_words fill them. */
export const MAIL_MARKS: Record<MailKind, string[]> = { buyer: ["name", "photo", "licence"], ready: ["photo"], live: ["photo"], rejected: ["photo", "reason"], failed: ["photo"] };
/** The words with the placeholders filled in one pass, as the database does it (a value that holds "{photo}" stays as it is). */
export function fillWords(text: string, values: Partial<Record<"name" | "photo" | "licence" | "reason", string>>): string {
  return text.replace(/\{(name|photo|licence|reason)\}/g, (mark, k: keyof typeof values) => (k in values ? values[k] ?? "" : mark));
}
/** Our own words of the photographer messages (tg_mp_photos_news, SQL 8200), for the preview when the boxes are empty. */
export const NEWS_WORDS: Record<Exclude<MailKind, "buyer">, MailWords> = {
  ready: { subject: "Your photo is ready", body: "“{photo}” has its preview. Our team checks it now, and we tell you the result." },
  live: { subject: "Your photo is on sale", body: "“{photo}” is now in the Photo Marketplace." },
  rejected: { subject: "Your photo was not accepted", body: "“{photo}”: {reason}" },
  failed: { subject: "Your photo could not be used", body: "“{photo}” could not be used. Open Sell your photos to see why, then upload it again." },
};

/** Rows left empty by the admin are not published (an empty question, rule or word). */
export function tidy(doc: ShopPage): ShopPage {
  const d = structuredClone(doc);
  d.words.faq = d.words.faq.filter(([q, a]) => q.trim() && a.trim());
  d.search.same = d.search.same.filter(([a, b]) => a.trim() && b.trim());
  for (const k of ["std", "ext"] as const) d.lic[k].yes = d.lic[k].yes.filter((x) => x.trim());
  return d;
}

// ── dashboard, search words ──
export interface Dashboard {
  photos: number; photos_oldest: string | null; sellers: number; copies: number; reports: number;
  days: { day: string; n: number; inr: number; usd: number }[];
  best: { id: string; title: string; preview_key: string | null; sold: number }[];
  /** SQL 20261229_8280; money in paise and cents. */
  tiles?: { today: number; today_inr: number; today_usd: number; held_inr: number; held_usd: number; next: string | null; refunds: number; failed: number; late: number };
}
export const dashboard = () => call<Dashboard>("admin_mp_dashboard");
export const searchedWords = async () => (await call<{ word: string; times: number; hits: number }[] | null>("admin_mp_searches")) ?? [];

// ── photos ──
export interface PhotoPatch { title?: string; description?: string; tags?: string[]; category?: string; choice?: boolean; pin?: boolean; hidden?: boolean }
export const editPhoto = (id: string, patch: PhotoPatch) => call<null>("admin_mp_photo_edit", { _id: id, _patch: patch });
export const editPhotos = (ids: string[], patch: PhotoPatch | { approve: true }) =>
  call<{ done: number; failed: { id: string; why: string }[] }>("admin_mp_photos_bulk", { _ids: ids, _patch: patch });
export const askPrice = (photo: string, p: { std: number | null; ext: number | null; stdUsd: number | null; extUsd: number | null }, note: string) =>
  call<string>("admin_mp_price_ask", { _photo: photo, _std: p.std, _ext: p.ext, _std_usd: p.stdUsd, _ext_usd: p.extUsd, _note: note.trim() || null });

export interface FiguresState extends Figures { log: { at: string; by: string | null; old: Figures; new: Figures }[] }
export const photoFigures = (photo: string) => call<FiguresState>("admin_mp_figures", { _photo: photo });
export const setFigures = (photo: string, f: Figures, salesAreReal: boolean) =>
  call<null>("admin_mp_figures_set", { _photo: photo, _score: f.score, _sold: f.reported_sold, _real: salesAreReal });

/** The words around the figures (the pencil). Live at once for the whole shop. Without words it only reads them. */
export const figureWords = async (words: Partial<FigureWords> = {}) => fullFigureWords(await call<unknown>("admin_mp_figure_words", { _words: words }));

// ── sales made outside the site ──
export interface PastSale { id: string; photo_id: string; title: string; preview_key: string | null; buyer: string; sold_on: string; currency: Currency; amount_minor: number; bill_no: string; removed: boolean }
export const pastSales = async () => (await call<PastSale[] | null>("admin_mp_past_sales")) ?? [];
export const addPastSale = (s: { photo: string; buyer: string; soldOn: string; currency: Currency; amountMinor: number; bill: string }) =>
  call<string>("admin_mp_past_sale_add", { _photo: s.photo, _buyer: s.buyer, _sold_on: s.soldOn, _currency: s.currency, _amount_minor: s.amountMinor, _bill: s.bill });
export const removePastSale = (id: string) => call<null>("admin_mp_past_sale_remove", { _id: id });
export const mailBuyer = (order: string) => call<boolean>("admin_mp_order_mail", { _order: order });

// ── photographers, collections ──
export interface SellerTerms { star?: boolean; cover?: string; own_commission?: number | null; own_limit?: number | null }
export const setSeller = (user: string, patch: SellerTerms) => call<null>("admin_mp_seller_set", { _user: user, _patch: patch });
export const orderCollections = (ids: string[]) => call<null>("admin_mp_collections_order", { _ids: ids });
