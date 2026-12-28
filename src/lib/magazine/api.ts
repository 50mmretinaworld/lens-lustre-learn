/**
 * Every Magazine call the Admin screens make — ONE place (plan v3.3 §6.4).
 *
 *   database actions  magazine_save · magazine_start_version · magazine_add_page · magazine_set_page_text ·
 *                     magazine_publish  (the database checks the admin role inside each one)
 *   file service      magazine-files: verify · unpublish · delete · restore · purge
 *                     (moves and checks real files; never falls back to Supabase storage)
 *
 * The Magazine tables are newer than the generated database types, so this file talks to an untyped view of
 * the same client and gives the rest of the code typed answers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type {
  IssueFields, MagazineIssue, MagazinePage, MagazineTrashRow, PageRecord, PublishAnswer, VerifyAnswer,
} from "./types";

const db = supabase as unknown as SupabaseClient;

/** PostgREST returns at most 1000 rows per request: read in pages until a short one. */
const PAGE_ROWS = 1000;
async function readAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await build(from, from + PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE_ROWS) return out;
  }
}

// ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Every issue (admins see all of them), newest change first. A few issues a year: tens of rows. */
export function listIssues(): Promise<MagazineIssue[]> {
  return readAll<MagazineIssue>((a, b) => db.from("magazine_issues").select("*").order("updated_at", { ascending: false }).range(a, b));
}

export async function getIssue(id: string): Promise<MagazineIssue | null> {
  const { data, error } = await db.from("magazine_issues").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MagazineIssue | null) ?? null;
}

/** Sizes of every page row (for the size column). One issue holds at most 1000 pages per version. */
export function listPageBytes(): Promise<{ issue_id: string; version_id: string; bytes_l: number; bytes_m: number; bytes_s: number }[]> {
  return readAll((a, b) => db.from("magazine_pages").select("issue_id,version_id,bytes_l,bytes_m,bytes_s").order("issue_id").order("version_id").order("page_no").range(a, b));
}

/** The pages of one version, in order. */
export function listPages(issueId: string, versionId: string): Promise<MagazinePage[]> {
  return readAll<MagazinePage>((a, b) => db.from("magazine_pages").select("*").eq("issue_id", issueId).eq("version_id", versionId).order("page_no").range(a, b));
}

/** Trash items not yet restored or deleted forever, newest first. */
export function listTrash(): Promise<MagazineTrashRow[]> {
  return readAll<MagazineTrashRow>((a, b) => db.from("magazine_trash").select("*").is("restored_at", null).is("purged_at", null).order("removed_at", { ascending: false }).range(a, b));
}

/** Export (plan §10.7): every issue and page record, no pictures. */
export async function exportAll(): Promise<{ exported_at: string; issues: MagazineIssue[]; pages: MagazinePage[] }> {
  const [issues, pages] = await Promise.all([
    readAll<MagazineIssue>((a, b) => db.from("magazine_issues").select("*").order("created_at").range(a, b)),
    readAll<MagazinePage>((a, b) => db.from("magazine_pages").select("*").order("issue_id").order("version_id").order("page_no").range(a, b)),
  ]);
  return { exported_at: new Date().toISOString(), issues, pages };
}

// ── database actions ──────────────────────────────────────────────────────────────────────────────────────
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Create (`id` null) or change an issue. Returns its id. */
export function saveIssue(id: string | null, fields: IssueFields): Promise<string> {
  return rpc<string>("magazine_save", { _id: id, _f: fields });
}

/** Start a new set of pages. Returns the new version id (the folder name). An unfinished earlier set goes to Trash. */
export function startVersion(issueId: string, pageCount: number): Promise<string> {
  return rpc<string>("magazine_start_version", { _issue: issueId, _pages: pageCount });
}

export function addPage(issueId: string, versionId: string, pageNo: number, page: PageRecord): Promise<void> {
  return rpc<void>("magazine_add_page", { _issue: issueId, _version: versionId, _page_no: pageNo, _p: page });
}

export function setPageText(
  issueId: string, versionId: string, pageNo: number,
  p: { text: string; text_source: string; description: string; needs_check: boolean },
): Promise<void> {
  return rpc<void>("magazine_set_page_text", {
    _issue: issueId, _version: versionId, _page_no: pageNo,
    _text: p.text, _text_source: p.text_source, _description: p.description, _needs_check: p.needs_check,
  });
}

export function publishIssue(issueId: string): Promise<PublishAnswer> {
  return rpc<PublishAnswer>("magazine_publish", { _issue: issueId });
}

// ── file service ──────────────────────────────────────────────────────────────────────────────────────────
/** An edge-function answer that was not 2xx, with the HTTP status and the service's own words. */
export class FunctionError extends Error {
  constructor(message: string, readonly status: number | null, readonly body: Record<string, unknown> | null) {
    super(message);
  }
}

/** Call an edge function; a non-2xx answer becomes a FunctionError carrying the service's own message. */
export async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) {
    if (data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string") {
      throw new FunctionError((data as { error: string }).error, 200, data as Record<string, unknown>);
    }
    return data as T;
  }
  const ctx = (error as { context?: unknown }).context;
  let status: number | null = null;
  let parsed: Record<string, unknown> | null = null;
  if (ctx instanceof Response) {
    status = ctx.status;
    try { parsed = (await ctx.clone().json()) as Record<string, unknown>; } catch { parsed = null; }
  }
  const msg = typeof parsed?.error === "string" ? parsed.error : error.message || `${name} failed`;
  throw new FunctionError(msg, status, parsed);
}

const files = <T>(body: Record<string, unknown>) => callFunction<T>("magazine-files", body);

/** Server file check. With `pages`: only those pages (upload / Resume). Without: the whole issue, and the issue
 *  is marked checked for Publish when everything is right. */
export function verifyFiles(issueId: string, pages?: number[]): Promise<VerifyAnswer> {
  return files<VerifyAnswer>({ action: "verify", issue_id: issueId, ...(pages ? { pages } : {}) });
}

export function unpublishIssue(issueId: string): Promise<{ ok: boolean; files?: Record<string, unknown> }> {
  return files({ action: "unpublish", issue_id: issueId });
}

export function deleteIssue(issueId: string): Promise<{ ok: boolean; trash_id: string; files?: Record<string, unknown> }> {
  return files({ action: "delete", issue_id: issueId });
}

export function restoreTrash(trashId: string): Promise<{ ok: boolean; issue_id: string }> {
  return files({ action: "restore", trash_id: trashId });
}

export const PURGE_WORDS = "DELETE FOREVER";
export function purgeTrash(trashId: string): Promise<{ ok: boolean; deleted: number }> {
  return files({ action: "purge", trash_id: trashId, confirm: PURGE_WORDS });
}
