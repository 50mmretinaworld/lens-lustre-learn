/**
 * Picture sizes and storage sums for the Magazine (plan v3.3 §5.2, §7.4, §10.5).
 *
 * Every page is stored three times, by its long edge: large ~2048 px (zoom), medium ~1080 px (reading),
 * small ~400 px (thumbnails). A picture is never made bigger than its source (images route); a PDF page is
 * drawn at the large size directly, so it is always sharp.
 */
import type { PageSize } from "./keys";

export const LONG_EDGE: Record<PageSize, number> = { l: 2048, m: 1080, s: 400 };
export const WEBP_QUALITY = 0.85;
/** The database accepts 50–10000 px per side. */
export const MIN_SIDE = 50;
export const MAX_SIDE = 10000;

export interface Dim { w: number; h: number }

/** Fit `src` so its long edge is at most `longEdge` (never enlarged). */
export function fitLongEdge(src: Dim, longEdge: number): Dim {
  const long = Math.max(src.w, src.h);
  if (long <= longEdge) return { w: Math.round(src.w), h: Math.round(src.h) };
  const k = longEdge / long;
  return { w: Math.max(1, Math.round(src.w * k)), h: Math.max(1, Math.round(src.h * k)) };
}

/** The three sizes for a page whose source is `src`. Throws when the page is too small to keep. */
export function planSizes(src: Dim): Record<PageSize, Dim> {
  if (!(src.w > 0 && src.h > 0)) throw new Error("The page has no size.");
  const l = fitLongEdge(src, LONG_EDGE.l);
  if (Math.min(l.w, l.h) < MIN_SIDE) throw new Error(`The page is too small (${l.w} × ${l.h} px).`);
  const m = fitLongEdge(l, LONG_EDGE.m);
  const s = fitLongEdge(l, LONG_EDGE.s);
  return { l, m, s };
}

/** Scale at which a PDF page of `viewport` (at scale 1) is drawn so its long edge is the large size. */
export function pdfScaleFor(viewport: Dim): number {
  const long = Math.max(viewport.w, viewport.h);
  if (!(long > 0)) throw new Error("The page has no size.");
  return LONG_EDGE.l / long;
}

const UNITS = ["B", "KB", "MB", "GB"];
/** 1536 → "1.5 KB" */
export function formatBytes(n: number | null | undefined): string {
  let v = Math.max(0, Number(n) || 0);
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) { v /= 1024; u++; }
  return `${u === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${UNITS[u]}`;
}

export interface PageBytes { version_id: string; bytes_l: number | string; bytes_m: number | string; bytes_s: number | string }
export interface IssueFiles {
  id: string;
  live_version: string | null;
  draft_version: string | null;
  cover_bytes: number | string | null;
  music_bytes: number | string | null;
}

/** Bytes one issue uses on the file store: cover + music + the live and in-progress pages. Old versions in
 *  Trash are counted in the Trash total instead. */
export function issueBytes(issue: IssueFiles, pages: readonly PageBytes[]): number {
  const versions = new Set([issue.live_version, issue.draft_version].filter((v): v is string => !!v));
  let sum = Number(issue.cover_bytes ?? 0) + Number(issue.music_bytes ?? 0);
  for (const p of pages) {
    if (versions.has(p.version_id)) sum += Number(p.bytes_l) + Number(p.bytes_m) + Number(p.bytes_s);
  }
  return sum;
}

/** Bytes held by one Trash item, read from its snapshot (a whole issue adds its cover and music). */
export function trashBytes(kind: "issue" | "version", snapshot: unknown): number {
  const snap = (snapshot ?? {}) as { issue?: Partial<IssueFiles> | null; pages?: Partial<PageBytes>[] | null };
  let sum = 0;
  for (const p of snap.pages ?? []) sum += Number(p.bytes_l ?? 0) + Number(p.bytes_m ?? 0) + Number(p.bytes_s ?? 0);
  if (kind === "issue" && snap.issue) sum += Number(snap.issue.cover_bytes ?? 0) + Number(snap.issue.music_bytes ?? 0);
  return sum;
}

/** Safe starting limits until the trial (plan §10.5): above these the Admin gets a soft warning only. */
export const SOFT_PAGE_LIMIT = 100;
export const SOFT_FILE_BYTES = 100 * 1024 * 1024;

export function softWarnings(pageCount: number, sourceBytes: number): string[] {
  const out: string[] = [];
  if (pageCount > SOFT_PAGE_LIMIT) {
    out.push(`This has ${pageCount} pages. Up to ${SOFT_PAGE_LIMIT} pages is tested as safe so far; a bigger issue may be slow or run out of memory. Keep this tab in front while it works.`);
  }
  if (sourceBytes > SOFT_FILE_BYTES) {
    out.push(`The chosen files are ${formatBytes(sourceBytes)}. Up to ${formatBytes(SOFT_FILE_BYTES)} is tested as safe so far; if the browser struggles, use the Images route instead.`);
  }
  return out;
}
