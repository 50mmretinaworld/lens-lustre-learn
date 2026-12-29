/**
 * Admin → Marketplace → History, "What was done" (SQL 20261229_8310). One table of actions: the label in the list "All
 * actions", the group it stands in, and the sentence. In a sentence {item} is the photo (or its order, coupon, collection)
 * as a link and {who} the other person. A piece whose item or person is not known is left out with the words around it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { photoNo } from "./photos";

const db = supabase as unknown as SupabaseClient;

export interface HistoryRow {
  id: number;
  at: string;
  actor: string | null;
  actor_name: string | null;
  actor_handle: string | null;
  action: string;
  target_user: string | null;
  target_name: string | null;
  target_handle: string | null;
  photo_id: string | null;
  photo_title: string | null;
  photo_there: boolean;
  preview_key: string | null;
  order_id: string | null;
  licence_no: string | null;
  code: string | null;
  /** the name of a collection */
  thing: string | null;
  note: string | null;
}

export interface HistoryPage { rows: HistoryRow[]; more: boolean; first: string | null }

type Group = "Photos" | "Orders and money" | "Photographers" | "Coupons" | "Copies and reports" | "Shop page and settings";
type Act = [label: string, group: Group, say: string];

const P: Group = "Photos", O: Group = "Orders and money", S: Group = "Photographers", C: Group = "Coupons", R: Group = "Copies and reports", G: Group = "Shop page and settings";

export const ACTIONS: Record<string, Act> = {
  photo_approve: ["Photo put on sale", P, "put {item} on sale"],
  photo_approve_override: ["Photo put on sale after a look-alike check", P, "put {item} on sale after checking a look-alike"],
  photo_reject: ["Photo turned down", P, "turned down {item}"],
  photo_remove: ["Photo removed", P, "removed {item}"],
  photo_withdraw: ["Photo taken off sale", P, "took {item} off sale"],
  photo_start: ["Photo upload started", P, "started uploading {item}"],
  photo_ready: ["Preview made", P, "made the preview of {item}"],
  photo_resubmit: ["Photo sent for review again", P, "sent {item} for review again"],
  photo_back_to_review: ["Changed photo waits for review", P, "changed {item}, so it waits for review again"],
  photo_edit: ["Photo edited by its photographer", P, "edited {item}"],
  photo_admin_edit: ["Photo edited by an admin", P, "edited {item}"],
  photo_category: ["Category chosen", P, "chose the category of {item}"],
  photo_figures: ["Score or sold figure changed", P, "changed the score or reported sales of {item}"],
  price_ask: ["Another price asked", P, "asked for another price for {item}"],
  price_ask_yes: ["Another price: yes", P, "said yes to another price for {item}"],
  price_ask_no: ["Another price: no", P, "said no to another price for {item}"],
  collection_save: ["Collection saved", P, "saved the collection {item}"],
  collection_delete: ["Collection deleted", P, "deleted the collection {item}"],
  collection_order: ["Order of collections changed", P, "changed the order of collections"],

  order_place: ["Buying started", O, "started buying {item}"],
  checkout_place: ["Cart payment started", O, "started paying for the photos in the cart"],
  checkout_part_back: ["Part of a cart payment given back", O, "gave back a part of a cart payment to {who}"],
  order_paid: ["Photo bought", O, "bought {item}"],
  order_refund: ["Money given back", O, "gave the money back for {item}"],
  refund_ask: ["Razorpay asked to give money back", O, "asked Razorpay to give the money back for {item}"],
  refund_failed: ["Money back did not work", O, "could not give the money back for {item} (Razorpay said no)"],
  order_release: ["Paid into the Wallet", O, "paid the sale of {item} into the Wallet of {who}"],
  order_reverse: ["Taken back from the Wallet", O, "took the sale of {item} back from the Wallet of {who}"],
  reverse_wallet_short: ["Wallet had too little money", O, "could not take all the money for {item} back from the Wallet of {who}"],
  order_void: ["Unpaid order closed", O, "closed an unpaid order for {item}"],
  order_mail: ["Download link sent again", O, "sent the download link of {item} again to {who}"],
  order_ask_answer: ["Buyer answered", O, "answered {who} about {item}"],
  past_sale_add: ["Past sale added", O, "added a past sale of {item}"],
  past_sale_remove: ["Past sale removed", O, "removed a past sale of {item}"],

  seller_apply: ["Applied to sell", S, "applied to sell"],
  seller_reapply: ["Applied again", S, "applied again"],
  seller_approve: ["Photographer approved", S, "approved {who}"],
  seller_reject: ["Photographer turned down", S, "turned down {who}"],
  seller_suspend: ["Photographer suspended", S, "suspended {who}"],
  seller_reinstate: ["Photographer allowed again", S, "allowed {who} to sell again"],
  seller_set: ["Terms of a photographer changed", S, "changed the terms of {who}"],
  seller_accept: ["Agreement accepted", S, "accepted the new seller agreement"],
  seller_about: ["Text of a photographer changed", S, "changed the shop text of {who}"],

  coupon_create: ["Coupon made", C, "made the coupon {item}"],
  coupon_change: ["Coupon changed", C, "changed the coupon {item}"],
  coupon_end: ["Coupon ended", C, "ended the coupon {item}"],
  coupon_accept: ["Coupon accepted", C, "accepted the coupon {item}"],
  coupon_decline: ["Coupon declined", C, "declined the coupon {item}"],

  theft_confirmed: ["It is a copy", R, "decided that a picture of {who} is a copy of {item}"],
  theft_dismissed: ["Not a copy", R, "decided that a picture of {who} is not a copy of {item}"],
  report_submit: ["Report sent", R, "sent a report about {item}"],
  report_in_review: ["Report being looked at", R, "is looking at the report of {who} about {item}"],
  report_actioned: ["Report: action taken", R, "acted on the report of {who} about {item}"],
  report_rejected: ["Report closed, no action", R, "closed the report of {who} about {item}"],

  page_publish: ["Shop page published", G, "published the shop page"],
  page_plan: ["Shop page planned", G, "planned the shop page for later"],
  page_plan_cancel: ["Planned shop page cancelled", G, "cancelled the planned shop page"],
  page_plan_refused: ["Planned shop page not shown", G, "could not show the planned shop page"],
  mail_words: ["Words of an e-mail changed", G, "changed the words of an e-mail"],
  settings_update: ["Settings changed", G, "changed marketplace settings"],
  figure_words: ["Words under Love and Sold changed", G, "changed the words after Love and Sold"],
  cart_mail_save: ["Cart e-mails changed", G, "changed the cart e-mails"],
  agreement_save: ["Seller agreement changed", G, "changed the seller agreement"],
  agreement_draft_line: ["Draft line of the agreement switched", G, "switched the draft line of the seller agreement"],
  agreement_kept: ["Older agreement kept", G, "kept an older seller agreement"],
  preview_key_saved: ["Preview starter key saved", G, "saved the preview starter key"],
  preview_key_removed: ["Preview starter key removed", G, "removed the preview starter key"],
};

const GROUPS: Group[] = [P, O, S, C, R, G];
/** The list "All actions": every action under its group. */
export const ACTION_GROUPS: { group: Group; actions: [string, string][] }[] = GROUPS.map((group) => ({
  group, actions: Object.entries(ACTIONS).filter(([, a]) => a[1] === group).map(([k, a]) => [k, a[0]]),
}));

/** An action the table does not know yet: its own name in words. */
export const actionLabel = (action: string) => ACTIONS[action]?.[0] ?? action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Who did it, or null for the site itself. The preview job signs in with an account of its own; only it can write "photo_ready". */
export const doneBy = (r: HistoryRow): { id: string | null; name: string } | null =>
  r.action === "photo_ready" || (!r.actor && !r.actor_name) ? null : { id: r.actor, name: r.actor_name ?? "Deleted account" };

/** "Childhood #27df5dbc", the code of a coupon or the name of a collection; null = nothing to name. */
export function itemText(r: HistoryRow): string | null {
  if (r.action.startsWith("coupon_")) return r.code;
  if (r.action.startsWith("collection_")) return r.thing;
  const no = r.photo_id ? photoNo(r.photo_id) : "";
  if (r.photo_title) return no ? `${r.photo_title} ${no}` : r.photo_title;
  return no || null;
}

/** Where the item opens in Admin: a coupon, the order (for money) or the photo. */
export function itemLink(r: HistoryRow): string | null {
  if (r.action.startsWith("coupon_")) return r.code ? `/admin/mp_coupons?code=${encodeURIComponent(r.code)}` : null;
  if (r.action.startsWith("collection_")) return "/admin/mp_colls";
  if (r.order_id) return `/admin/mp_orders?q=${encodeURIComponent(r.order_id)}&dates=all`;
  return r.photo_id && r.photo_there ? `/admin/mp_photos?edit=${encodeURIComponent(r.photo_id)}` : null;
}

export type Piece = { text: string } | { item: string } | { who: true };

/** The sentence after the name, in pieces. Words that belong to a missing item or person fall away with it. */
export function sentence(r: HistoryRow): Piece[] {
  const say = ACTIONS[r.action]?.[2] ?? r.action.replace(/_/g, " ");
  const item = itemText(r), who = r.target_name != null || r.target_user != null;
  const fixed = say
    .replace(/ (?:about|for|of|on|from) \{item\}/, (m) => (item ? m : ""))
    .replace(/ (?:to|of) \{who\}/, (m) => (who ? m : ""))
    .replace(/\{item\}/, (m) => (item ? m : "a photo"))
    .replace(/\{who\}/, (m) => (who ? m : "a member"));
  return fixed.split(/(\{item\}|\{who\})/).filter(Boolean).map((t): Piece => (t === "{item}" ? { item: item as string } : t === "{who}" ? { who: true } : { text: t }));
}

export function plainSentence(r: HistoryRow): string {
  return sentence(r).map((p) => ("text" in p ? p.text : "item" in p ? p.item : r.target_name ?? "a deleted account")).join("");
}

/** "2026-12" for every month from the first line of the log to now, newest first, in India time. */
export function monthsSince(first: string | null, now = new Date()): string[] {
  const ym = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 7);
  const end = ym(now), out: string[] = [];
  let [y, m] = (first ? ym(new Date(first)) : end).split("-").map(Number);
  for (let k = `${y}-${String(m).padStart(2, "0")}`; k <= end && out.length < 240; k = `${y}-${String(m).padStart(2, "0")}`) {
    out.unshift(k);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** "December", with the year when it is not this year. */
export function monthWord(k: string, now = new Date()): string {
  const [y, m] = k.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", ...(y === now.getFullYear() ? {} : { year: "numeric" }) });
}

export interface HistoryAsk { q: string; action: string | null; month: string | null }

export async function history(a: HistoryAsk, before: number | null = null, limit = 50): Promise<HistoryPage> {
  const { data, error } = await db.rpc("admin_mp_history", {
    _q: a.q.trim() || null, _actions: a.action ? [a.action] : null, _month: a.month, _before: before, _limit: limit,
  });
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Partial<HistoryPage>;
  return { rows: d.rows ?? [], more: d.more === true, first: d.first ?? null };
}

/** Every line that fits the search, for the file. Stops at 20,000 lines. */
export async function historyAll(a: HistoryAsk): Promise<HistoryRow[]> {
  const out: HistoryRow[] = [];
  let before: number | null = null;
  for (let i = 0; i < 20; i++) {
    const p: HistoryPage = await history(a, before, 1000);
    out.push(...p.rows);
    if (!p.more || !p.rows.length) break;
    before = p.rows[p.rows.length - 1].id;
  }
  return out;
}
