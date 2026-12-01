/**
 * Magazine file names (plan v3.3 §7.1). The database (20261201_7400) and the file service
 * (supabase/functions/_shared/magazineFiles.ts) check every key against the same shapes, so the
 * names are made here in ONE place and nowhere else.
 *
 *   pages  magazine/<issue id>/<version id>/p0001-l.webp   (-m, -s)
 *   cover  magazine/<issue id>/<16 hex random>/cover-<8 hex>.webp
 *   music  magazine/<issue id>/<16 hex random>/music-<8 hex>.mp3 | .m4a | .ogg
 *
 * Every name is new (random folder + random tag), so a file is never overwritten and the
 * one-year cache can never show an old copy.
 */

export type PageSize = "l" | "m" | "s";
export const PAGE_SIZES: readonly PageSize[] = ["l", "m", "s"];

export type MusicExt = "mp3" | "m4a" | "ogg";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The same shapes the database checks (cover_key / key_l / music_key CHECKs). */
export const PICTURE_KEY_RE = /^magazine(-trash)?\/[a-z0-9/_.-]+\.webp$/;
export const MUSIC_KEY_RE = /^magazine(-trash)?\/[a-z0-9/_.-]+\.(mp3|m4a|ogg)$/;
/** Web address of an issue: lowercase words joined by single hyphens, 3–80 characters. */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function assertId(id: string, what: string): string {
  const v = String(id).toLowerCase();
  if (!UUID.test(v)) throw new Error(`${what} is not a valid id`);
  return v;
}

/** `n` random lowercase hex characters (n even). */
export function randomHex(n: number, rnd: (b: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const bytes = rnd(new Uint8Array(Math.ceil(n / 2)));
  return [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, n);
}

/** `magazine/<issue>/<version>/p0007-m.webp` */
export function pageKey(issueId: string, versionId: string, pageNo: number, size: PageSize): string {
  if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > 1000) throw new Error("page number must be 1 to 1000");
  return `magazine/${assertId(issueId, "issue")}/${assertId(versionId, "version")}/p${String(pageNo).padStart(4, "0")}-${size}.webp`;
}

/** The folder every key of one upload starts with (the database refuses page keys outside it). */
export function versionFolder(issueId: string, versionId: string): string {
  return `magazine/${assertId(issueId, "issue")}/${assertId(versionId, "version")}/`;
}

export function coverKey(issueId: string, folder = randomHex(16), tag = randomHex(8)): string {
  return `magazine/${assertId(issueId, "issue")}/${folder}/cover-${tag}.webp`;
}

export function musicKey(issueId: string, ext: MusicExt, folder = randomHex(16), tag = randomHex(8)): string {
  return `magazine/${assertId(issueId, "issue")}/${folder}/music-${tag}.${ext}`;
}

/** The music types the upload service accepts, by file ending. */
export const MUSIC_TYPES: Record<MusicExt, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg" };
export const MUSIC_MAX_BYTES = 10 * 1024 * 1024;

/** `song.MP3` → "mp3"; anything else → null. */
export function musicExtOf(fileName: string): MusicExt | null {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  const ext = m?.[1].toLowerCase();
  return ext === "mp3" || ext === "m4a" || ext === "ogg" ? ext : null;
}

/** "Monsoon Streets: Issue 3!" → "monsoon-streets-issue-3" (at most 80 characters). */
export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** null when the web address is usable, else the reason in plain words. */
export function slugProblem(slug: string): string | null {
  if (slug.length < 3) return "The web address needs at least 3 characters.";
  if (slug.length > 80) return "The web address can have at most 80 characters.";
  if (!SLUG_RE.test(slug)) return "Use only small letters, numbers and single hyphens (for example monsoon-2026).";
  return null;
}
