/**
 * MAGAZINE READS FOR VISITORS (plan v3.3 §4, database contract 20261201_7400).
 *
 * Plain selects; the database's read rules do the hiding (published issues only, only while the `magazine`
 * switch lets this visitor in; pages of the live version only). Admins can read drafts through the same rules,
 * so every read here asks for `status = published` and the live version explicitly — the public pages never
 * show a draft.
 *
 * Opening the reader costs 2 reads (the issue, its pages). While a book is open the issue is re-checked every
 * 2 minutes and whenever the tab comes back (§10.4): if Admin unpublished it, the reader says
 * "This issue is no longer available".
 */
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ContentsRow } from "@/lib/magazine/describe";

export interface PublicIssue {
  id: string;
  slug: string;
  title: string;
  issue_label: string;
  issue_number: number | null;
  subtitle: string;
  description: string;
  cover_key: string | null;
  cover_w: number | null;
  cover_h: number | null;
  live_version: string | null;
  page_count: number | null;
  page_w: number | null;
  page_h: number | null;
  music_key: string | null;
  music_title: string;
  music_volume: number;
  admin_readers: number;
  admin_rating: number;
  admin_rating_count: number;
  contents: ContentsRow[];
  seo_title: string;
  seo_description: string;
  first_published_at: string | null;
  published_at: string | null;
}

export interface PublicPage {
  page_no: number;
  key_l: string;
  key_m: string;
  key_s: string;
  width: number;
  height: number;
  text: string;
  description: string;
}

export const ISSUE_COLUMNS =
  "id,slug,title,issue_label,issue_number,subtitle,description,cover_key,cover_w,cover_h,live_version,page_count,page_w,page_h," +
  "music_key,music_title,music_volume,admin_readers,admin_rating,admin_rating_count,contents,seo_title,seo_description," +
  "first_published_at,published_at";
export const PAGE_COLUMNS = "page_no,key_l,key_m,key_s,width,height,text,description";

/** Re-check while a book is open (§10.4: an unpublished issue closes within 2 minutes). */
export const LIVE_CHECK_MS = 2 * 60_000;

export const magazineKeys = {
  issues: ["magazine", "issues"] as const,
  issue: (slug: string) => ["magazine", "issue", slug] as const,
  pages: (issueId: string, version: string) => ["magazine", "pages", issueId, version] as const,
  firstPages: (ids: string) => ["magazine", "first-pages", ids] as const,
  live: (issueId: string) => ["magazine", "live", issueId] as const,
};

// The generated database types do not list the Magazine tables yet (PR-C reads them the same untyped way).
type Q = {
  select(cols: string): Q;
  eq(col: string, v: unknown): Q;
  in(col: string, v: unknown[]): Q;
  order(col: string, o: { ascending: boolean; nullsFirst?: boolean }): Q;
  maybeSingle(): Promise<{ data: unknown; error: { message: string } | null }>;
  then: Promise<{ data: unknown; error: { message: string } | null }>["then"];
};
const from = (t: string) => (supabase.from as unknown as (t: string) => Q)(t);

function cleanIssue(row: Record<string, unknown>): PublicIssue {
  const r = row as unknown as PublicIssue;
  return {
    ...r,
    admin_readers: Number(r.admin_readers) || 0,
    admin_rating: Number(r.admin_rating) || 0,
    admin_rating_count: Number(r.admin_rating_count) || 0,
    music_volume: Number.isFinite(Number(r.music_volume)) ? Number(r.music_volume) : 0.25,
    contents: Array.isArray(r.contents) ? r.contents : [],
  };
}

export async function fetchIssues(): Promise<PublicIssue[]> {
  const { data, error } = await from("magazine_issues")
    .select(ISSUE_COLUMNS)
    .eq("status", "published")
    .order("first_published_at", { ascending: false, nullsFirst: false });
  if (error) throw new Error(error.message);
  const list = ((data as Record<string, unknown>[]) ?? []).map(cleanIssue);
  // Newest issue first: by issue number where Admin gave one, then by first publish.
  return list.sort((a, b) => (b.issue_number ?? -1) - (a.issue_number ?? -1) || String(b.first_published_at ?? "").localeCompare(String(a.first_published_at ?? "")));
}

export async function fetchIssue(slug: string): Promise<PublicIssue | null> {
  const { data, error } = await from("magazine_issues").select(ISSUE_COLUMNS).eq("slug", slug).eq("status", "published").maybeSingle();
  if (error) throw new Error(error.message);
  return data ? cleanIssue(data as Record<string, unknown>) : null;
}

export async function fetchPages(issueId: string, version: string): Promise<PublicPage[]> {
  const { data, error } = await from("magazine_pages")
    .select(PAGE_COLUMNS)
    .eq("issue_id", issueId)
    .eq("version_id", version)
    .order("page_no", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data as PublicPage[]) ?? []).map((p) => ({ ...p, text: p.text ?? "", description: p.description ?? "" }));
}

export function useMagazineIssues(enabled = true) {
  return useQuery({ queryKey: magazineKeys.issues, queryFn: fetchIssues, enabled, staleTime: 5 * 60_000 });
}

/**
 * Page 1's small picture for issues without a separate library cover — one read for all of them, only when
 * one is missing (live versions only).
 */
export function useFirstPageCovers(issues: PublicIssue[] | undefined) {
  const need = (issues ?? []).filter((i) => !i.cover_key && i.live_version);
  const ids = need.map((i) => i.id).sort().join(",");
  return useQuery({
    queryKey: magazineKeys.firstPages(ids),
    enabled: need.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await from("magazine_pages").select("issue_id,version_id,key_m,key_s").in("issue_id", need.map((i) => i.id)).eq("page_no", 1);
      if (error) throw new Error(error.message);
      const live = new Map(need.map((i) => [i.id, i.live_version]));
      const out: Record<string, { key_m: string; key_s: string }> = {};
      for (const r of (data as { issue_id: string; version_id: string; key_m: string; key_s: string }[]) ?? []) {
        if (live.get(r.issue_id) === r.version_id) out[r.issue_id] = { key_m: r.key_m, key_s: r.key_s };
      }
      return out;
    },
  });
}

export function useMagazineIssue(slug: string | undefined) {
  return useQuery({
    queryKey: magazineKeys.issue(slug ?? ""),
    queryFn: () => fetchIssue(slug!),
    enabled: !!slug,
    staleTime: 60_000,
  });
}

export function useMagazinePages(issue: PublicIssue | null | undefined) {
  return useQuery({
    queryKey: magazineKeys.pages(issue?.id ?? "", issue?.live_version ?? ""),
    queryFn: () => fetchPages(issue!.id, issue!.live_version!),
    enabled: !!issue?.id && !!issue.live_version,
    staleTime: 10 * 60_000,
  });
}

export type LiveState = "live" | "gone" | "replaced";

/**
 * Is the open issue still published, and still the same version? Asked every 2 minutes and when the tab comes
 * back. "replaced" refreshes the issue and its pages (Admin published new pages).
 */
export function useIssueLiveCheck(issue: PublicIssue | null | undefined): LiveState {
  const qc = useQueryClient();
  const id = issue?.id ?? "";
  const q = useQuery({
    queryKey: magazineKeys.live(id),
    enabled: !!id,
    // P10: plan v3.3 §10.4 — an unpublished issue must close an open book within 2 minutes; runs only while a
    // book is open (reader page), paused in the background.
    refetchInterval: LIVE_CHECK_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    staleTime: LIVE_CHECK_MS / 2,
    // The issue was just read: the first check waits its 2 minutes (opening a book stays at 2 reads).
    initialData: issue ? { id: issue.id, live_version: issue.live_version } : undefined,
    initialDataUpdatedAt: () => Date.now(),
    retry: false,
    queryFn: async () => {
      const { data, error } = await from("magazine_issues").select("id,live_version").eq("id", id).eq("status", "published").maybeSingle();
      // A failed read is not "unpublished": keep reading (offline readers keep their book).
      if (error) throw new Error(error.message);
      return (data as { id: string; live_version: string | null } | null) ?? null;
    },
  });
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && id) void qc.invalidateQueries({ queryKey: magazineKeys.live(id) });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [qc, id]);
  if (!issue || q.data === undefined || q.isError) return "live";
  if (q.data === null) return "gone";
  if (q.data.live_version && issue.live_version && q.data.live_version !== issue.live_version) return "replaced";
  return "live";
}
