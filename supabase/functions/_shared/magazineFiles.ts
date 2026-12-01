/**
 * Magazine files — pure rules shared by s3-presign-upload, s3-upload, s3-delete and magazine-files.
 * No Deno, no network: unit-tested in src/__tests__/magazineFiles.test.ts.
 *
 * Plan v3.3 §7: everything of the Magazine lives under
 *   magazine/<issue id>/<random folder>/…   (pages: 3 WebP sizes, cover WebP, music)
 *   magazine-trash/<random>/…               (moved there by the magazine-files service only)
 * The photo bucket is public for every key, so:
 *   - only admins may upload to magazine/, only WebP pictures and audio, music ≤ 10 MB;
 *   - nobody uploads to magazine-trash/ (only server-side moves put files there);
 *   - the general upload / delete functions never touch either folder (no way round Trash).
 * File names are never reused, so every Magazine file is uploaded with a one-year immutable cache header
 * (SIGNED into the upload link, so the store refuses an upload without it).
 */

export const MAGAZINE_PREFIX = "magazine/";
export const MAGAZINE_TRASH_PREFIX = "magazine-trash/";
export const MAGAZINE_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const MAGAZINE_MUSIC_MAX_BYTES = 10 * 1024 * 1024;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PICTURE_KEY = new RegExp(`^magazine/${UUID}/[a-z0-9-]{1,64}/[a-z0-9_.-]{1,80}\\.webp$`);
const MUSIC_KEY = new RegExp(`^magazine/${UUID}/[a-z0-9-]{1,64}/[a-z0-9_.-]{1,80}\\.(mp3|m4a|ogg)$`);
const MUSIC_TYPE = /^audio\/(mpeg|mp3|mp4|x-m4a|aac|ogg)$/;

/** True for any key in the Magazine's folders (live or Trash). */
export function isMagazineKey(path: unknown): boolean {
  return typeof path === "string" && (path.startsWith(MAGAZINE_PREFIX) || path.startsWith(MAGAZINE_TRASH_PREFIX));
}

export type MagazineUploadRule =
  | { applies: false }
  | { applies: true; ok: true; cacheControl: string }
  | { applies: true; ok: false; status: 403 | 413 | 415; error: string };

/** The extra rule for a presigned upload to a Magazine key. `applies: false` = not a Magazine key. */
export function magazineUploadRule(path: string, contentType: string, size: number, isAdmin: boolean): MagazineUploadRule {
  if (!isMagazineKey(path)) return { applies: false };
  if (path.startsWith(MAGAZINE_TRASH_PREFIX)) {
    return { applies: true, ok: false, status: 403, error: "The Magazine Trash folder is written only by the Magazine file service" };
  }
  if (!isAdmin) return { applies: true, ok: false, status: 403, error: "Only an admin can upload Magazine files" };
  const ct = contentType.trim().toLowerCase();
  if (ct === "image/webp" && PICTURE_KEY.test(path)) return { applies: true, ok: true, cacheControl: MAGAZINE_CACHE_CONTROL };
  if (MUSIC_TYPE.test(ct) && MUSIC_KEY.test(path)) {
    if (size > MAGAZINE_MUSIC_MAX_BYTES) return { applies: true, ok: false, status: 413, error: "Music file too large (max 10 MB)" };
    return { applies: true, ok: true, cacheControl: MAGAZINE_CACHE_CONTROL };
  }
  return { applies: true, ok: false, status: 415, error: "Magazine accepts only WebP pictures and MP3 / M4A / OGG music, in an issue folder" };
}

// ── server file check ───────────────────────────────────────────────────────────────────────────────────

export interface StoredHead {
  status: number;
  length: number | null;
  contentType: string | null;
  etag: string | null;
}
export interface ExpectedFile {
  bytes: number;
  md5: string;
  kind: "picture" | "music";
}

/** null = the stored file is exactly what the record says; otherwise the short reason. */
export function fileProblem(head: StoredHead, want: ExpectedFile): string | null {
  if (head.status === 404) return "missing";
  if (head.status !== 200) return `unreadable (${head.status})`;
  const type = (head.contentType ?? "").split(";")[0].trim().toLowerCase();
  if (want.kind === "picture" ? type !== "image/webp" : !MUSIC_TYPE.test(type)) return "wrong type";
  if (head.length !== want.bytes) return "wrong size";
  // A single-part upload's ETag is the MD5 of its bytes (R2 and S3). A multipart ETag ("…-N") is never accepted.
  const etag = (head.etag ?? "").replace(/^W\//, "").replace(/"/g, "").toLowerCase();
  if (etag !== want.md5.toLowerCase()) return "wrong fingerprint";
  return null;
}

const SIZE_NAME: Record<string, string> = { l: "large", m: "medium", s: "small" };
/** "page 37: medium size missing" */
export function pageProblemText(pageNo: number, size: "l" | "m" | "s", problem: string): string {
  return `page ${pageNo}: ${SIZE_NAME[size]} size ${problem}`;
}

// ── moves ───────────────────────────────────────────────────────────────────────────────────────────────

/** Random folder name: 16 lowercase hex characters. */
export function randomFolder(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Which keys move where. Only keys starting with `from` move; the rest of the key is kept.
 * Throws on a bad folder (each must look like `magazine…/…/` and differ).
 */
export function planMove(keys: readonly string[], from: string, to: string): { from: string; to: string }[] {
  const folder = /^magazine(-trash)?\/[a-z0-9-]+(\/[a-z0-9-]+)*\/$/;
  if (!folder.test(from) || !folder.test(to) || from === to) throw new Error("bad move folders");
  const seen = new Set<string>();
  const out: { from: string; to: string }[] = [];
  for (const k of keys) {
    if (!k || !k.startsWith(from) || seen.has(k)) continue;
    seen.add(k);
    out.push({ from: k, to: to + k.slice(from.length) });
  }
  return out;
}

/** The folder a set of keys shares (`magazine/<issue>/<folder>/`), or null when they do not share one. */
export function commonFolder(keys: readonly string[]): string | null {
  let folder: string | null = null;
  for (const k of keys) {
    const f = k.slice(0, k.lastIndexOf("/") + 1);
    if (folder === null) folder = f;
    else if (folder !== f) return null;
  }
  return folder;
}

/** Cloudflare prefix-purge entry for a folder: host + path, no scheme (cache purge API "prefixes"). */
export function purgePrefix(publicUrl: string, storageKeyPrefix: string): string {
  const u = new URL(publicUrl.replace(/\/+$/, "") + "/");
  return `${u.host}${u.pathname}${storageKeyPrefix}`.replace(/\/{2,}/g, "/");
}
