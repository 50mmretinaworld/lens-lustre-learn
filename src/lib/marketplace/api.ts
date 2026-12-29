/**
 * Photo Marketplace — every call the screens make, in ONE place (20261224_8000).
 *
 *   reads    mp_settings (members) · mp_sellers (a member's own row only — RLS)
 *   actions  mp_seller_apply · admin_mp_sellers · admin_mp_seller_decide · admin_mp_settings_update · admin_mp_audit
 *            admin_mp_preview_wake_status · admin_mp_preview_key_set · admin_mp_preview_start (20261226_8100)
 *
 * The database decides everything (admin role, the switch, every range); these wrappers only type the answers.
 * The tables are newer than the generated database types, so this file talks to an untyped view of the client.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as unknown as SupabaseClient;

export type SellerStatus = "pending" | "approved" | "rejected" | "suspended";
export type SellerDecision = "approve" | "reject" | "suspend" | "reinstate";

export interface MarketSettings {
  /** ₹ sales (Owner: ₹ and $ commissions are set separately). */
  commission_pct: number;
  /** $ sales. */
  commission_pct_usd: number;
  store_fee_pct: number;
  coupon_max_pct: number;
  hold_days: number;
  max_original_mb: number;
  max_photos_per_seller: number;
  /** ₹ price list, whole rupees. */
  price_steps: number[];
  /** $ price list, cents. */
  price_steps_usd: number[];
  agreement_version: string;
  /** ON (default): the buyer's download has its GPS location removed; camera details stay (20261225_8090). */
  remove_gps: boolean;
  updated_at: string;
}
export type SettingsPatch = Partial<Omit<MarketSettings, "updated_at">>;

export interface MySeller {
  status: SellerStatus;
  legal_name: string;
  pan_last4: string;
  about_work: string | null;
  agreement_version: string;
  applied_at: string;
  reviewed_at: string | null;
  admin_note: string | null;
  /** This photographer's own photo limit; null = the normal one (SQL 20261228_8170). */
  own_limit?: number | null;
}

export interface AdminSellerRow extends MySeller {
  user_id: string;
  full_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  agreement_accepted_at: string;
  kyc_checked: boolean;
  /** SQL 20261228_8170 */
  star: boolean;
  cover: string | null;
  own_commission: number | null;
  own_limit: number | null;
  photos_live: number;
  sold: number;
  /** SQL 20261229_8260: the name on the bank account saved in their Wallet; null = none saved. */
  bank_name?: string | null;
  /** SQL 20261229_8260: their part of sales paid and not refunded, paise / cents; held = not in their Wallet yet. */
  earned_inr?: number;
  earned_usd?: number;
  held_inr?: number;
  held_usd?: number;
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string | null;
  actor_name: string | null;
  action: string;
  target_user: string | null;
  target_name: string | null;
  detail: Record<string, unknown>;
}

/** "MP-SELLER-005: last 4 PAN characters look like 123A" → "last 4 PAN characters look like 123A". */
export function marketErrorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  return raw.replace(/^MP-[A-Z]+-\d+:\s*/, "").replace(/^./, (c) => c.toUpperCase());
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v));

function toSettings(r: Record<string, unknown>): MarketSettings {
  return {
    commission_pct: num(r.commission_pct),
    commission_pct_usd: num(r.commission_pct_usd ?? r.commission_pct),
    store_fee_pct: num(r.store_fee_pct),
    coupon_max_pct: num(r.coupon_max_pct),
    hold_days: num(r.hold_days),
    max_original_mb: num(r.max_original_mb),
    max_photos_per_seller: num(r.max_photos_per_seller),
    price_steps: Array.isArray(r.price_steps) ? r.price_steps.map(num) : [],
    price_steps_usd: Array.isArray(r.price_steps_usd) ? r.price_steps_usd.map(num) : [],
    agreement_version: String(r.agreement_version ?? ""),
    remove_gps: r.remove_gps !== false,   // a database before 8090 has no column: the Function removes GPS then too
    updated_at: String(r.updated_at ?? ""),
  };
}

export async function getSettings(): Promise<MarketSettings> {
  const { data, error } = await db.from("mp_settings").select("*").maybeSingle();
  fail(error);
  if (!data) throw new Error("Marketplace settings are not set up on this site yet.");
  return toSettings(data as Record<string, unknown>);
}

/** The seller agreement (SQL 20261228_8200): every version is kept; mp_settings.agreement_version names the current one. */
export interface Agreement { version: string; points: string[]; is_draft: boolean; created_at: string }
const AGREEMENT_COLS = "version,points,is_draft,created_at";

export async function getAgreement(version: string): Promise<Agreement> {
  const { data, error } = await db.from("mp_agreements").select(AGREEMENT_COLS).eq("version", version).maybeSingle();
  fail(error);
  if (!data) throw new Error("The seller agreement could not be read. Please try again later.");
  return data as Agreement;
}

/** An approved photographer accepts the changed agreement. */
export async function acceptAgreement(version: string): Promise<void> {
  const { error } = await db.rpc("mp_seller_accept", { _version: version });
  fail(error);
}

export async function adminAgreements(): Promise<{ current: Agreement; older: Agreement[] }> {
  const [settings, list] = await Promise.all([getSettings(), db.from("mp_agreements").select(AGREEMENT_COLS).order("created_at", { ascending: false })]);
  fail(list.error);
  const all = (list.data ?? []) as Agreement[];
  const current = all.find((a) => a.version === settings.agreement_version);
  if (!current) throw new Error("The seller agreement could not be read.");
  return { current, older: all.filter((a) => a !== current) };
}

/** Answers the version that is current now. `base` = the version this screen was opened with. */
export async function adminSaveAgreement(points: string[], draft: boolean, base: string): Promise<string> {
  const { data, error } = await db.rpc("admin_mp_agreement_save", { _points: points, _draft: draft, _base: base });
  fail(error);
  return String(data);
}

export async function updateSettings(patch: SettingsPatch): Promise<MarketSettings> {
  const { data, error } = await db.rpc("admin_mp_settings_update", { _patch: patch });
  fail(error);
  return toSettings(data as Record<string, unknown>);
}

export async function getMySeller(userId: string): Promise<MySeller | null> {
  const { data, error } = await db.from("mp_sellers")
    .select("status,legal_name,pan_last4,about_work,agreement_version,applied_at,reviewed_at,admin_note,own_limit")
    .eq("user_id", userId).maybeSingle();
  fail(error);
  return (data as MySeller | null) ?? null;
}

export async function applyAsSeller(a: { legalName: string; panLast4: string; aboutWork: string; agreementVersion: string }): Promise<SellerStatus> {
  const { data, error } = await db.rpc("mp_seller_apply", {
    _legal_name: a.legalName, _pan_last4: a.panLast4, _about_work: a.aboutWork, _agreement_version: a.agreementVersion,
  });
  fail(error);
  return data as SellerStatus;
}

export async function adminListSellers(status: SellerStatus | null): Promise<AdminSellerRow[]> {
  const { data, error } = await db.rpc("admin_mp_sellers", { _status: status });
  fail(error);
  return (data ?? []) as AdminSellerRow[];
}

export async function adminDecide(userId: string, decision: SellerDecision, kycChecked: boolean, note: string): Promise<SellerStatus> {
  const { data, error } = await db.rpc("admin_mp_seller_decide", {
    _user: userId, _decision: decision, _kyc_checked: kycChecked, _note: note.trim() || null,
  });
  fail(error);
  return data as SellerStatus;
}

export async function adminAudit(limit = 100): Promise<AuditRow[]> {
  const { data, error } = await db.rpc("admin_mp_audit", { _limit: limit });
  fail(error);
  return (data ?? []) as AuditRow[];
}

/** Who starts the preview job, and how the last start went (20261226_8100). The key itself is never sent back. */
export interface PreviewStarter {
  key_set: boolean;
  key_set_at: string | null;
  last_wake_at: string | null;
  last_ok_at: string | null;
  last_scan_at: string | null;
  last_error: string | null;
  /** photos waiting for their preview now */
  waiting: number;
}

export async function adminPreviewStarter(): Promise<PreviewStarter> {
  const { data, error } = await db.rpc("admin_mp_preview_wake_status");
  fail(error);
  return data as PreviewStarter;
}

/** Saves the GitHub key ("" removes it). */
export async function adminSavePreviewKey(key: string): Promise<PreviewStarter> {
  const { data, error } = await db.rpc("admin_mp_preview_key_set", { _key: key });
  fail(error);
  return data as PreviewStarter;
}

/** "started" · "started a moment ago" · "no key" */
export async function adminStartPreviews(): Promise<string> {
  const { data, error } = await db.rpc("admin_mp_preview_start");
  fail(error);
  return String(data);
}

/** Plain words for the activity list. */
export const AUDIT_WORDS: Record<string, string> = {
  seller_apply: "applied to sell",
  seller_reapply: "applied again",
  seller_approve: "approved seller",
  seller_reject: "turned down seller",
  seller_suspend: "suspended seller",
  seller_reinstate: "reinstated seller",
  settings_update: "changed marketplace settings",
  agreement_save: "changed the seller agreement",
  agreement_draft_line: "switched the draft line of the seller agreement",
  agreement_kept: "kept an older seller agreement",
  seller_accept: "accepted the new seller agreement",
  photo_start: "started uploading a photo",
  photo_ready: "made the preview of a photo by",
  photo_approve: "put on sale a photo by",
  photo_reject: "turned down a photo by",
  photo_remove: "removed a photo by",
  photo_withdraw: "took a photo off sale",
  photo_resubmit: "sent a photo for review again",
  photo_edit: "edited a photo",
  photo_category: "chose the category of a photo",
  order_place: "started buying a photo by",
  order_paid: "paid for a photo by",
  order_refund: "refunded a sale of",
  refund_ask: "asked Razorpay to give back the money of a sale of",
  refund_failed: "could not give back the money of a sale (Razorpay said no)",
  theft_confirmed: "confirmed a copied photo by",
  theft_dismissed: "cleared a look-alike photo by",
  report_submit: "sent a copyright report",
  report_in_review: "is looking at a report from",
  report_actioned: "acted on a report from",
  report_rejected: "closed a report from",
  preview_key_saved: "saved the preview starter key",
  preview_key_removed: "removed the preview starter key",
  coupon_create: "made a coupon",
  coupon_end: "ended a coupon",
  coupon_accept: "accepted a coupon",
  coupon_decline: "declined a coupon",
  page_publish: "published the shop page",
  photo_admin_edit: "edited a photo by",
  photo_figures: "changed the score or reported sales of a photo by",
  price_ask: "asked for another price from",
  price_ask_yes: "said yes to another price",
  price_ask_no: "said no to another price",
  past_sale_add: "added a past sale of",
  past_sale_remove: "removed a past sale of",
  order_mail: "sent the download link again to",
  seller_set: "changed the terms of",
  collection_order: "changed the order of collections",
  collection_save: "saved a collection",
  collection_delete: "deleted a collection",
  photo_approve_override: "put on sale, after checking a look-alike, a photo by",
  photo_back_to_review: "changed a photo, so it waits for review again",
  order_release: "paid into the Wallet a sale of",
  order_reverse: "took back from the Wallet a sale of",
  order_void: "closed an unpaid order for a photo by",
};

/** Which decisions an admin may take from a status (same table as admin_mp_seller_decide). */
export function decisionsFor(status: SellerStatus): SellerDecision[] {
  switch (status) {
    case "pending": return ["approve", "reject"];
    case "rejected": return ["approve"];
    case "approved": return ["suspend"];
    case "suspended": return ["reinstate"];
  }
}
