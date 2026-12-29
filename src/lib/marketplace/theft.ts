/**
 * Photo Marketplace step 8 — theft flags, reports / takedown and the licence check, in ONE place (SQL 20261224_8070).
 *
 *   admin    admin_mp_copies · admin_mp_copies_decide · admin_mp_reports_list (SQL 20261229_8310) · admin_mp_report_decide
 *   member   mp_report_submit (signed in, 5 a day) · mp_my_reports
 *   anyone   mp_licence_check(licence number, photo) — valid / refunded, never who bought it
 * The theft scan itself runs in the preview job (tools/market-preview/scan.mjs). Nothing here decides anything:
 * the database checks every field again.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { postPath } from "@/lib/posts/postPath";
import type { Licence } from "./money";

const db = supabase as unknown as SupabaseClient;

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export type FlagStatus = "open" | "dismissed" | "confirmed";
export type FlagKind = "post" | "story" | "entry" | "gallery";

/** The word under a found picture. */
export const FOUND_IN: Record<FlagKind, string> = { post: "Post", story: "Story", entry: "Competition entry", gallery: "Gallery" };

/** One place where the picture was found. `url` null = the picture is gone; `there` = a post that still opens. */
export interface CopyItem {
  id: string;
  kind: FlagKind;
  item_id: string;
  idx: number;
  distance: number;
  status: FlagStatus;
  note: string | null;
  created_at: string;
  decided_at: string | null;
  url: string | null;
  there: boolean;
}

/** One photo on sale and one member: every place where that member's copy was found. */
export interface CopyGroup {
  photo_id: string;
  title: string;
  preview_key: string | null;
  photo_status: string;
  seller_id: string;
  seller_name: string | null;
  seller_handle: string | null;
  uploader: string | null;
  uploader_name: string | null;
  uploader_handle: string | null;
  licensed: boolean;
  at: string;
  items: CopyItem[];
}

/** How alike, in words (0 bits = the same picture; the scan flags up to 10 of 64). */
export function likeness(distance: number): string {
  if (distance <= 2) return "Same picture";
  if (distance <= 6) return "Almost the same";
  return "Very similar";
}

/** Where the matching post opens (a story, an entry and the gallery open as a picture). */
export function foundPath(f: Pick<CopyItem, "kind" | "item_id" | "there">): string | null {
  return f.kind === "post" && f.there ? postPath(f.item_id) : null;
}

export async function adminCopies(status: FlagStatus | null): Promise<CopyGroup[]> {
  const { data, error } = await db.rpc("admin_mp_copies", { _status: status });
  fail(error);
  return (data ?? []) as CopyGroup[];
}

/** One decision for all the pictures given (the database takes 300 at a time). */
export async function decideCopies(ids: string[], status: "dismissed" | "confirmed", note: string): Promise<void> {
  for (let i = 0; i < ids.length; i += 300) {
    const { error } = await db.rpc("admin_mp_copies_decide", { _ids: ids.slice(i, i + 300), _status: status, _note: note });
    fail(error);
  }
}

export type ReportKind = "stolen_elsewhere" | "not_the_owner" | "licence_misuse" | "other";
export type ReportStatus = "new" | "in_review" | "actioned" | "rejected";

export const REPORT_KIND_WORDS: Record<ReportKind, string> = {
  stolen_elsewhere: "A marketplace photo is used somewhere without a licence",
  not_the_owner: "A photo on sale is mine — the seller is not its owner",
  licence_misuse: "A licence is used beyond what it allows",
  other: "Something else",
};

export const REPORT_STATUS_WORDS: Record<ReportStatus, string> = {
  new: "Received",
  in_review: "Being looked at",
  actioned: "Action taken",
  rejected: "Closed, no action",
};

export interface ReportInput {
  kind: ReportKind;
  photoId: string | null;
  licenceNo: string | null;
  where: string | null;
  details: string;
  email: string | null;
}

export async function submitReport(r: ReportInput): Promise<string> {
  const { data, error } = await db.rpc("mp_report_submit", {
    _kind: r.kind, _photo: r.photoId, _licence_no: r.licenceNo, _where: r.where, _details: r.details, _email: r.email,
  });
  fail(error);
  return data as string;
}

export interface MyReport { id: string; created_at: string; kind: ReportKind; photo_id: string | null; status: ReportStatus; decided_at: string | null }

export async function myReports(): Promise<MyReport[]> {
  const { data, error } = await db.rpc("mp_my_reports");
  fail(error);
  return (data ?? []) as MyReport[];
}

export interface AdminReport {
  id: string;
  created_at: string;
  kind: ReportKind;
  status: ReportStatus;
  photo_id: string | null;
  photo_title: string | null;
  licence_no: string | null;
  where_url: string | null;
  details: string;
  contact_email: string | null;
  admin_note: string | null;
  decided_at: string | null;
  reporter: string;
  reporter_name: string | null;
  reporter_handle: string | null;
  preview_key: string | null;
  seller_id: string | null;
  seller_name: string | null;
  seller_handle: string | null;
}

export type ReportSort = "old" | "new";
export interface ReportsPage { total: number; counts: Partial<Record<ReportStatus | "all", number>>; rows: AdminReport[] }
export const REPORTS_PAGE = 50;

/** `q` = photo title or number, licence number, e-mail or a name. */
export async function adminReportsList(status: ReportStatus | null, q: string, sort: ReportSort, limit = REPORTS_PAGE): Promise<ReportsPage> {
  const { data, error } = await db.rpc("admin_mp_reports_list", { _status: status, _q: q || null, _sort: sort, _limit: limit, _offset: 0 });
  fail(error);
  const d = (data ?? {}) as Partial<ReportsPage>;
  return { total: Number(d.total ?? 0), counts: d.counts ?? {}, rows: d.rows ?? [] };
}

const HOUR = 3_600_000;
/** 40 min · 26 h · 5 days: hours up to two days, then days. */
function span(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / 60_000))} min`;
  const h = Math.floor(ms / HOUR);
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} days`;
}

export const arrivedWords = (at: string, now: number) => `Arrived ${span(Math.max(0, now - Date.parse(at)))} ago`;

/** The time limit of an open report (IT Rules 2021): 24 hours to look at it, 15 days to decide. null = decided. */
export function timeLeft(r: Pick<AdminReport, "status" | "created_at">, now: number): { late: boolean; words: string } | null {
  if (r.status !== "new" && r.status !== "in_review") return null;
  const left = Date.parse(r.created_at) + (r.status === "new" ? 24 : 15 * 24) * HOUR - now;
  return left < 0 ? { late: true, words: `${span(-left)} late` } : { late: false, words: `${span(left)} left` };
}

export async function decideReport(id: string, status: Exclude<ReportStatus, "new">, note: string): Promise<void> {
  const { error } = await db.rpc("admin_mp_report_decide", { _id: id, _status: status, _note: note });
  fail(error);
}

export interface LicenceCheck { licence_no: string; licence: Licence; year: number; valid: boolean; photo_title: string }

/** 50MM-2026-000022-7TUM; numbers given before 25 Dec 2026 have no four letter ending. The same rule as mp_orders.licence_no. */
export const LICENCE_RE = /^50MM-[0-9]{4}-[0-9]{6,}(-[A-HJ-NP-Z2-9]{4})?$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The photo id inside a marketplace link (or a bare id), or null. */
export function photoIdFrom(text: string): string | null {
  const m = UUID.exec(text.trim());
  return m ? m[0].toLowerCase() : null;
}

/** null = no licence with that number for that photo. */
export async function checkLicence(licenceNo: string, photoId: string): Promise<LicenceCheck | null> {
  const { data, error } = await db.rpc("mp_licence_check", { _licence_no: licenceNo.trim().toUpperCase(), _photo: photoId });
  fail(error);
  const r = (data as LicenceCheck[] | null)?.[0];
  return r ? { ...r, year: Number(r.year) } : null;
}
