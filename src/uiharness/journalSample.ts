/**
 * Journal writing page harness sample (scenes screen-journal-new, screen-journal-edit): what journal_articles answers.
 * Synthetic text. A screenshot script may put its own rows in window.__harnessJournalRows before the page loads.
 * Writes change the rows as the table would (a save made for an older version changes nothing) and are kept in
 * window.__harnessJournalWrites, so a script can check what was sent.
 * Photos are "stored" at https://photos.invalid: a script answers that host itself (tools/uishot/article-studio-shots.mjs).
 */
import type { FakeReply, FakeRequest } from "./fakeBackend";
import { HARNESS_USER_ID } from "./fakeBackend";

export const JOURNAL_SAMPLE_ID = "44444444-4444-4444-8444-444444444444";
type Row = Record<string, unknown>;
type G = { __harnessJournal?: boolean; __harnessJournalRows?: Row[]; __harnessLinks?: Record<string, string>; __harnessJournalWrites?: { method: string; body: unknown }[] };
const g = globalThis as G;

export const journalSampleOn = () => g.__harnessJournal === true;

const PHOTO = "/src/uiharness/fixtures";
const sample = {
  id: JOURNAL_SAMPLE_ID, author_id: HARNESS_USER_ID, slug: "monsoon-light-on-the-hooghly", status: "published",
  title: "Monsoon light on the Hooghly", excerpt: "Three mornings by the river with one lens, and what soft rain does to colour.",
  body: `<p>The rain stops for ten minutes at six. That is the window.</p><h2>Before you go</h2><p>Carry a <strong>dry cloth</strong> and a bag you can close with one hand.</p><figure class="a-img"><img src="${PHOTO}/land-w1500h1000.svg" alt="River at dawn"><figcaption>Babughat, 6:10 in the morning</figcaption></figure><h2>Reading the sky</h2><ul><li>Thin cloud: shoot people</li><li>Heavy cloud: shoot the water</li></ul><blockquote>Wait for the boat to leave the frame, then wait again.</blockquote>`,
  cover_image_url: `${PHOTO}/land-w1500h1000.svg`, tags: ["Monsoon", "Street"], photo_gallery: [`${PHOTO}/port-w1000h1250.svg`], is_featured: false,
  notification_sent: true, published_at: "2026-10-01T05:00:00.000Z", created_at: "2026-09-30T05:00:00.000Z", updated_at: "2026-10-01T05:00:00.000Z",
};

const earlier = [
  { id: "v2", article_id: JOURNAL_SAMPLE_ID, created_at: "2026-10-01T04:20:00.000Z", snapshot: { ...sample, title: "Monsoon light", body: "<p>The rain stops for ten minutes at six.</p><h2>Before you go</h2><p>Carry a dry cloth.</p>" } },
  { id: "v1", article_id: JOURNAL_SAMPLE_ID, created_at: "2026-09-30T05:10:00.000Z", snapshot: { ...sample, title: "River notes", body: "<p>First notes from the river.</p>", cover_image_url: null, photo_gallery: [] } },
];
/** The sample's own photos, or those of the rows a script put in. */
const pic = (rows: Row[], i: number) => rows[i % rows.length]?.cover_image_url ?? `${PHOTO}/land-w1500h1000.svg`;
const card = (table: string, rows: Row[]): Row[] | undefined =>
  table === "courses" ? [{ id: "c1", title: "Street at night", slug: "street-at-night", cover_image_url: pic(rows, 1) }, { id: "c2", title: "One lens, one city", slug: "one-lens-one-city", cover_image_url: pic(rows, 2) }]
    : table === "competitions" ? [{ id: "k1", title: "Monsoon 2026", slug: "monsoon-2026", cover_image_url: pic(rows, 3) }] : undefined;

export function answerJournal({ method, path, params, body }: FakeRequest): FakeReply | undefined {
  if (!journalSampleOn()) return undefined;
  const rows = (g.__harnessJournalRows ??= [{ ...sample }]);
  if (path === "/rest/v1/rpc/is_s3_storage_enabled") return { body: true };
  if (path === "/rest/v1/rpc/record_activity_minute") return { status: 204 };
  if (path === "/rest/v1/comments") return { body: [] };
  if (path === "/functions/v1/s3-presign-upload") {
    const key = String((body as Row).path);
    return { body: { key, uploadUrl: `https://photos.invalid/${key}?put=1`, publicUrl: `https://photos.invalid/${key}` } };
  }
  if (path === "/functions/v1/check-links") return { body: { results: g.__harnessLinks ?? {} } };
  if (path === "/rest/v1/rpc/journal_preview") return { body: rows[0] };
  if (path === "/rest/v1/journal_versions") return { body: earlier.map((v) => ({ ...v, snapshot: { ...v.snapshot, cover_image_url: v.snapshot.cover_image_url && pic(rows, 0) } })) };
  if (path !== "/rest/v1/journal_articles") {
    const found = method === "GET" && params.get("title") ? card(path.slice("/rest/v1/".length), rows) : undefined;
    return found && { body: found };
  }
  if (method === "GET") {
    const id = params.get("id");
    if (params.get("slug")?.startsWith("eq.")) return { body: [rows.find((r) => `eq.${r.slug}` === params.get("slug")) ?? rows[0]] };
    return { body: id?.startsWith("eq.") ? rows.filter((r) => `eq.${r.id}` === id) : id?.startsWith("neq.") ? rows.filter((r) => `neq.${r.id}` !== id) : rows };
  }
  (g.__harnessJournalWrites ??= []).push({ method, body });
  const updated_at = new Date().toISOString();
  if (method === "POST") {
    const row = { publish_at: null, preview_token: null, ...(body as Row), id: JOURNAL_SAMPLE_ID, updated_at };
    g.__harnessJournalRows = [row, ...rows.filter((r) => r.id !== JOURNAL_SAMPLE_ID)];
    return { status: 201, body: { id: JOURNAL_SAMPLE_ID, updated_at } };
  }
  const row = rows.find((r) => `eq.${r.id}` === params.get("id"));
  const wanted = params.get("updated_at");
  if (!row || (wanted && wanted !== `eq.${row.updated_at}`)) return { body: [] };
  Object.assign(row, body as Row, { updated_at });
  return { body: [{ id: row.id, updated_at }] };
}
