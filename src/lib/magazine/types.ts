/** Rows of the Magazine tables (supabase/migrations/20261201_7400_magazine.sql). */
import type { ContentsRow, TextSource } from "./describe";

export type IssueStatus = "draft" | "published" | "trashed";

export interface MagazineIssue {
  id: string;
  slug: string;
  issue_number: number | null;
  issue_label: string;
  title: string;
  subtitle: string;
  description: string;
  cover_key: string | null;
  cover_bytes: number | null;
  cover_md5: string | null;
  cover_w: number | null;
  cover_h: number | null;
  live_version: string | null;
  page_count: number | null;
  draft_version: string | null;
  draft_expected_pages: number | null;
  page_w: number | null;
  page_h: number | null;
  music_key: string | null;
  music_title: string;
  music_volume: number;
  music_bytes: number | null;
  music_md5: string | null;
  admin_readers: number;
  admin_rating: number;
  admin_rating_count: number;
  contents: ContentsRow[];
  seo_title: string;
  seo_description: string;
  status: IssueStatus;
  files_rev: number;
  verified_at: string | null;
  verified_version: string | null;
  verified_rev: number | null;
  hide_files_pending: boolean;
  first_published_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MagazinePage {
  issue_id: string;
  version_id: string;
  page_no: number;
  key_l: string;
  key_m: string;
  key_s: string;
  bytes_l: number;
  bytes_m: number;
  bytes_s: number;
  md5_l: string;
  md5_m: string;
  md5_s: string;
  width: number;
  height: number;
  text: string;
  text_source: TextSource;
  description: string;
  needs_check: boolean;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MagazineTrashRow {
  id: string;
  issue_id: string;
  kind: "issue" | "version";
  version_id: string | null;
  snapshot: { issue?: Partial<MagazineIssue> | null; pages?: Partial<MagazinePage>[] | null; taken_at?: string } | null;
  trash_folder: string | null;
  move_after: string;
  moved_at: string | null;
  removed_at: string;
  removed_by: string | null;
  purge_after: string;
  restored_at: string | null;
  purged_at: string | null;
}

/** The fields magazine_save accepts (anything else is refused by the database). */
export type IssueFields = Partial<Pick<MagazineIssue,
  | "slug" | "issue_number" | "issue_label" | "title" | "subtitle" | "description"
  | "cover_key" | "cover_bytes" | "cover_md5" | "cover_w" | "cover_h"
  | "music_key" | "music_title" | "music_volume" | "music_bytes" | "music_md5"
  | "admin_readers" | "admin_rating" | "admin_rating_count" | "contents" | "seo_title" | "seo_description">>;

/** The record magazine_add_page takes for one page. */
export interface PageRecord {
  key_l: string; key_m: string; key_s: string;
  bytes_l: number; bytes_m: number; bytes_s: number;
  md5_l: string; md5_m: string; md5_s: string;
  width: number; height: number;
  text: string;
  text_source: TextSource;
  description: string;
  needs_check: boolean;
}

export interface VerifyAnswer {
  ok: boolean;
  version?: string;
  checked_files?: number;
  pages_confirmed?: number;
  problems: string[];
  more?: number;
}

export interface PublishAnswer { ok: boolean; problems?: string[]; version?: string }
