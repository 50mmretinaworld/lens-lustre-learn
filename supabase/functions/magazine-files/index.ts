import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import {
  copyS3Object,
  deleteS3Objects,
  getS3Settings,
  s3SignedFetch,
  type S3Settings,
  storageKeyWithPrefix,
  storageObjectUrl,
} from "../_shared/s3.ts";
import {
  commonFolder,
  type ExpectedFile,
  fileProblem,
  MAGAZINE_TRASH_PREFIX,
  pageProblemText,
  planMove,
  purgePrefix,
  randomFolder,
  type StoredHead,
} from "../_shared/magazineFiles.ts";

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// magazine-files — the Magazine's one file service (plan v3.3 §6.4, §10.2, §10.4, §10.7, §10.8).
//
// Callers:
//   * a signed-in ADMIN (Bearer JWT; role checked here AND again inside every database action):
//       verify   {issue_id, pages?}  open every file on the store (HEAD, not the CDN): exists, type, size, MD5.
//                                     With `pages` only those pages are checked (upload / Resume); without, the whole
//                                     version + cover + music, and the issue is marked checked for Publish.
//       unpublish {issue_id}         hide in the database at once, then move the pages to a new hidden folder,
//                                     delete the old copies and clear the old links from Cloudflare's cache.
//       delete    {issue_id}         to Trash (database at once), then move every file to magazine-trash/<random>/.
//       restore   {trash_id}         move files back into a new folder, then bring the records back as a Draft.
//       purge     {trash_id}         "Delete forever" (records + files).
//       sweep                        same as the scheduled run below.
//   * the job engine (x-internal-secret = PUSH_INTERNAL_SECRET): sweep — finishes moves still pending (failed
//     Unpublish moves, replaced versions after 24 h) and permanently deletes Trash older than 30 days.
//
// Never falls back to Supabase storage: when the file store is off it answers 503.
// Order of every move: COPY all → point the records at the copies → DELETE the old keys → purge the old folder.
// A failure before the records move leaves everything as it was (the sweep retries).
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const POOL = 8;
const SWEEP_LIMIT = 5;
const MAX_PROBLEMS = 100;

type Db = ReturnType<typeof createClient>;
interface PageRow {
  page_no: number;
  version_id?: string;
  key_l: string; key_m: string; key_s: string;
  bytes_l: number; bytes_m: number; bytes_s: number;
  md5_l: string; md5_m: string; md5_s: string;
}
const PAGE_COLS = "page_no,version_id,key_l,key_m,key_s,bytes_l,bytes_m,bytes_s,md5_l,md5_m,md5_s";

async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

function storeKey(s3: S3Settings, key: string): string {
  const k = storageKeyWithPrefix(s3.path_prefix, key);
  if (!k) throw new Error("storage key or path prefix refused");
  return k;
}
function storeFolder(s3: S3Settings, folder: string): string {
  return storeKey(s3, folder.replace(/\/+$/, "")) + "/";
}

async function headFile(s3: S3Settings, key: string): Promise<StoredHead> {
  const res = await s3SignedFetch(s3, "HEAD", storageObjectUrl(s3, storeKey(s3, key)));
  const len = res.headers.get("content-length");
  return { status: res.status, length: len === null ? null : Number(len), contentType: res.headers.get("content-type"), etag: res.headers.get("etag") };
}

/** One issue = at most 1000 pages × 3 sizes + cover + music. Anything bigger is a bug: refuse to delete. */
const MAX_DELETE_PER_ITEM = 3002;

/** Targeted delete of one item's keys, then a spot check that the first few really answer 404. */
async function deleteKeys(s3: S3Settings, keys: string[]): Promise<number> {
  if (keys.length > MAX_DELETE_PER_ITEM) throw new Error(`refused: ${keys.length} keys is more than one issue can hold`);
  const n = await deleteS3Objects(s3, keys.map((k) => storeKey(s3, k)));
  for (const k of keys.slice(0, 3)) {
    const h = await headFile(s3, k);
    if (h.status !== 404) throw new Error(`delete not confirmed: a removed file still answers ${h.status}`);
  }
  return n;
}

async function moveFiles(s3: S3Settings, keys: string[], from: string, to: string) {
  const plan = planMove(keys, from, to);
  await pool(plan, POOL, (m) => copyS3Object(s3, storeKey(s3, m.from), storeKey(s3, m.to)));
  return plan;
}

/** Clear old links from Cloudflare's cache (Free plan: prefix purge, 5 requests / minute). */
async function purgeCdn(s3: S3Settings, folders: string[]): Promise<{ purged: boolean; reason?: string }> {
  const token = Deno.env.get("CF_PURGE_TOKEN");
  const zone = Deno.env.get("CF_ZONE_ID");
  if (!token || !zone) return { purged: false, reason: "CF_PURGE_TOKEN / CF_ZONE_ID not set: old links expire from the cache within 2 hours" };
  if (!s3.public_url) return { purged: false, reason: "no public_url" };
  const prefixes = folders.map((f) => purgePrefix(s3.public_url!, storeFolder(s3, f)));
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes }),
  });
  // deno-lint-ignore no-explicit-any
  const j: any = await res.json().catch(() => null);
  return res.ok && j?.success ? { purged: true } : { purged: false, reason: `purge answered ${res.status}` };
}

function rpcError(name: string, error: { message: string } | null) {
  if (error) throw new Error(`${name}: ${error.message}`);
}

// ── verify ───────────────────────────────────────────────────────────────────────────────────────────────
async function verify(db: Db, s3: S3Settings, issueId: string, onlyPages: number[] | null) {
  const { data: issue, error } = await db.from("magazine_issues")
    .select("id,status,live_version,draft_version,files_rev,cover_key,cover_bytes,cover_md5,music_key,music_bytes,music_md5")
    .eq("id", issueId).maybeSingle();
  rpcError("read issue", error);
  if (!issue) return { status: 404, body: { error: "Issue not found" } };
  const version: string | null = issue.draft_version ?? issue.live_version;
  if (!version) return { status: 200, body: { ok: false, problems: ["No pages uploaded yet."] } };
  const startRev = issue.files_rev;

  let q = db.from("magazine_pages").select(PAGE_COLS).eq("issue_id", issueId).eq("version_id", version).order("page_no");
  if (onlyPages) q = q.in("page_no", onlyPages);
  const { data: rows, error: pErr } = await q;
  rpcError("read pages", pErr);
  const pages = (rows ?? []) as PageRow[];

  const sizes = [
    { size: "l" as const, key: (p: PageRow) => p.key_l, bytes: (p: PageRow) => p.bytes_l, md5: (p: PageRow) => p.md5_l },
    { size: "m" as const, key: (p: PageRow) => p.key_m, bytes: (p: PageRow) => p.bytes_m, md5: (p: PageRow) => p.md5_m },
    { size: "s" as const, key: (p: PageRow) => p.key_s, bytes: (p: PageRow) => p.bytes_s, md5: (p: PageRow) => p.md5_s },
  ];
  const checks = pages.flatMap((p) => sizes.map((s) => ({
    page: p.page_no, size: s.size, key: s.key(p),
    want: { bytes: Number(s.bytes(p)), md5: s.md5(p), kind: "picture" } as ExpectedFile,
  })));
  const results = await pool(checks, POOL, async (c) => ({ ...c, problem: fileProblem(await headFile(s3, c.key), c.want) }));

  const problems: string[] = [];
  const badPages = new Set<number>();
  for (const r of results) {
    if (r.problem) { badPages.add(r.page); problems.push(pageProblemText(r.page, r.size, r.problem)); }
  }
  const good = pages.filter((p) => !badPages.has(p.page_no))
    .map((p) => ({ page_no: p.page_no, md5_l: p.md5_l, md5_m: p.md5_m, md5_s: p.md5_s }));
  let marked = 0;
  if (good.length) {
    const { data, error: mErr } = await db.rpc("magazine_mark_pages_verified", { _issue: issueId, _version: version, _pages: good });
    rpcError("magazine_mark_pages_verified", mErr);
    marked = Number(data ?? 0);
  }

  if (!onlyPages) {
    if (!issue.cover_key) problems.push("Cover is missing.");
    else {
      const p = fileProblem(await headFile(s3, issue.cover_key), { bytes: Number(issue.cover_bytes), md5: issue.cover_md5 ?? "", kind: "picture" });
      if (p) problems.push(`cover ${p}`);
    }
    if (issue.music_key) {
      const p = fileProblem(await headFile(s3, issue.music_key), { bytes: Number(issue.music_bytes), md5: issue.music_md5 ?? "", kind: "music" });
      if (p) problems.push(`music ${p}`);
    }
    if (problems.length === 0) {
      const { data: ok, error: vErr } = await db.rpc("magazine_mark_verified", { _issue: issueId, _version: version, _files_rev: startRev });
      rpcError("magazine_mark_verified", vErr);
      if (!ok) problems.push("Files changed during the check (or a page is missing) — run the check again.");
    }
  }
  return {
    status: 200,
    body: { ok: problems.length === 0, version, checked_files: checks.length, pages_confirmed: marked, problems: problems.slice(0, MAX_PROBLEMS), more: Math.max(0, problems.length - MAX_PROBLEMS) },
  };
}

// ── hide the pages of an unpublished issue ──────────────────────────────────────────────────────────────
async function hideIssue(db: Db, s3: S3Settings, issueId: string, actor: string | null) {
  const { data: issue, error } = await db.from("magazine_issues").select("id,status,live_version,hide_files_pending").eq("id", issueId).maybeSingle();
  rpcError("read issue", error);
  if (!issue || !issue.hide_files_pending || issue.status !== "draft" || !issue.live_version) return { moved: 0, skipped: true };
  const { data: rows, error: pErr } = await db.from("magazine_pages").select(PAGE_COLS).eq("issue_id", issueId).eq("version_id", issue.live_version);
  rpcError("read pages", pErr);
  const keys = ((rows ?? []) as PageRow[]).flatMap((p) => [p.key_l, p.key_m, p.key_s]);
  const from = commonFolder(keys);
  if (!from) throw new Error("the pages of this version are not in one folder");
  const to = `magazine/${issueId}/${randomFolder()}/`;
  const plan = await moveFiles(s3, keys, from, to);
  const { error: rErr } = await db.rpc("magazine_relocate", { _issue: issueId, _version: issue.live_version, _from: from, _to: to, _trash_id: null, _actor: actor });
  rpcError("magazine_relocate", rErr);
  await deleteKeys(s3, plan.map((m) => m.from));
  return { moved: plan.length, cdn: await purgeCdn(s3, [from]) };
}

// ── move a Trash item's files into magazine-trash/<random>/ ─────────────────────────────────────────────
async function trashMove(db: Db, s3: S3Settings, trashId: string, actor: string | null) {
  const { data: t, error } = await db.from("magazine_trash").select("*").eq("id", trashId).maybeSingle();
  rpcError("read trash", error);
  if (!t || t.restored_at || t.purged_at || t.moved_at) return { moved: 0, skipped: true };
  const { data: issue } = await db.from("magazine_issues").select("id,cover_key,music_key").eq("id", t.issue_id).maybeSingle();
  if (!issue) return { moved: 0, skipped: true };

  let q = db.from("magazine_pages").select(PAGE_COLS).eq("issue_id", t.issue_id);
  if (t.kind === "version") q = q.eq("version_id", t.version_id);
  const { data: rows, error: pErr } = await q;
  rpcError("read pages", pErr);
  const pageKeys = ((rows ?? []) as PageRow[]).flatMap((p) => [p.key_l, p.key_m, p.key_s]);

  let from: string | null;
  let keys: string[];
  if (t.kind === "issue") {
    from = `magazine/${t.issue_id}/`;
    keys = [...pageKeys, issue.cover_key, issue.music_key].filter((k): k is string => !!k);
  } else {
    from = commonFolder(pageKeys);
    keys = pageKeys;
    if (!from && pageKeys.length) throw new Error("the pages of this version are not in one folder");
  }
  const to = `${MAGAZINE_TRASH_PREFIX}${randomFolder()}/`;
  const plan = from ? await moveFiles(s3, keys, from, to) : [];
  const { error: rErr } = await db.rpc("magazine_relocate", {
    _issue: t.issue_id, _version: t.kind === "version" ? t.version_id : null,
    _from: from ?? `magazine/${t.issue_id}/`, _to: to, _trash_id: t.id, _actor: actor,
  });
  rpcError("magazine_relocate", rErr);
  if (plan.length) await deleteKeys(s3, plan.map((m) => m.from));
  return { moved: plan.length, cdn: from && plan.length ? await purgeCdn(s3, [from]) : { purged: false, reason: "nothing moved" } };
}

// ── restore ─────────────────────────────────────────────────────────────────────────────────────────────
async function restore(db: Db, s3: S3Settings, trashId: string, actor: string) {
  const { data: t, error } = await db.from("magazine_trash").select("*").eq("id", trashId).maybeSingle();
  rpcError("read trash", error);
  if (!t || t.restored_at || t.purged_at) return { status: 404, body: { error: "Nothing to restore" } };
  let moved = 0;
  if (t.moved_at && t.trash_folder) {
    const { data: issue } = await db.from("magazine_issues").select("id,cover_key,music_key").eq("id", t.issue_id).maybeSingle();
    if (!issue) return { status: 404, body: { error: "Issue record is gone" } };
    let q = db.from("magazine_pages").select(PAGE_COLS).eq("issue_id", t.issue_id);
    if (t.kind === "version") q = q.eq("version_id", t.version_id);
    const { data: rows, error: pErr } = await q;
    rpcError("read pages", pErr);
    const keys = [...((rows ?? []) as PageRow[]).flatMap((p) => [p.key_l, p.key_m, p.key_s]),
      ...(t.kind === "issue" ? [issue.cover_key, issue.music_key] : [])].filter((k): k is string => !!k);
    const to = `magazine/${t.issue_id}/${randomFolder()}/`;
    const plan = await moveFiles(s3, keys, t.trash_folder, to);
    const { error: rErr } = await db.rpc("magazine_relocate", {
      _issue: t.issue_id, _version: t.kind === "version" ? t.version_id : null, _from: t.trash_folder, _to: to, _trash_id: null, _actor: actor,
    });
    rpcError("magazine_relocate", rErr);
    if (plan.length) await deleteKeys(s3, plan.map((m) => m.from));
    moved = plan.length;
  }
  const { data: issueId, error: rsErr } = await db.rpc("magazine_restore", { _trash_id: trashId, _actor: actor });
  rpcError("magazine_restore", rsErr);
  return { status: 200, body: { ok: true, issue_id: issueId, moved } };
}

async function purge(db: Db, s3: S3Settings, trashId: string, actor: string | null, force: boolean) {
  const { data: keys, error } = await db.rpc("magazine_purge", { _trash_id: trashId, _actor: actor, _force: force });
  rpcError("magazine_purge", error);
  const list = (Array.isArray(keys) ? keys : []).filter((k): k is string => typeof k === "string");
  const deleted = await deleteKeys(s3, list);
  return { deleted };
}

async function sweep(db: Db, s3: S3Settings, actor: string | null) {
  const out: Record<string, unknown>[] = [];
  const nowIso = new Date().toISOString();
  const { data: hides } = await db.from("magazine_issues").select("id").eq("hide_files_pending", true).eq("status", "draft").limit(SWEEP_LIMIT);
  for (const h of hides ?? []) {
    try { out.push({ hide: h.id, ...(await hideIssue(db, s3, h.id, actor)) }); } catch (e) { out.push({ hide: h.id, error: String(e) }); }
  }
  const { data: moves } = await db.from("magazine_trash").select("id").is("moved_at", null).is("restored_at", null).is("purged_at", null)
    .lte("move_after", nowIso).order("move_after").limit(SWEEP_LIMIT);
  for (const m of moves ?? []) {
    try { out.push({ trash_move: m.id, ...(await trashMove(db, s3, m.id, actor)) }); } catch (e) { out.push({ trash_move: m.id, error: String(e) }); }
  }
  const { data: purges } = await db.from("magazine_trash").select("id").is("restored_at", null).is("purged_at", null)
    .lte("purge_after", nowIso).order("purge_after").limit(SWEEP_LIMIT);
  for (const p of purges ?? []) {
    try { out.push({ purge: p.id, ...(await purge(db, s3, p.id, actor, false)) }); } catch (e) { out.push({ purge: p.id, error: String(e) }); }
  }
  return out;
}

Deno.serve(async (req) => {
  const cors = getSecureHeaders(req);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // deno-lint-ignore no-explicit-any
    const input: any = await req.json().catch(() => ({}));
    // Who is calling: the job engine (sweep only) or a signed-in admin.
    // The engine sends x-magazine-secret from vault entry jobs:edge:magazine-files (20261201_7420); the database
    // compares it (magazine_engine_check, service_role only) — no function secret to keep in step per lane.
    const engineHeader = req.headers.get("x-magazine-secret");
    let isEngine = false;
    if (engineHeader && engineHeader.length >= 32 && engineHeader.length <= 200) {
      const { data: ok } = await db.rpc("magazine_engine_check", { _secret: engineHeader });
      isEngine = ok === true;
      if (!isEngine) return json(401, { error: "Unauthorized" });
    }
    // The scheduled job (cron.magazine-sweep, 20261201_7410) posts an empty body: an engine call is always a sweep.
    const action = isEngine ? "sweep" : typeof input?.action === "string" ? input.action : "";
    let actor: string | null = null;
    let userDb: Db | null = null;
    if (!isEngine) {
      const auth = req.headers.get("authorization");
      if (!auth) return json(401, { error: "Unauthorized" });
      userDb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
      const { data: { user } } = await userDb.auth.getUser();
      if (!user) return json(401, { error: "Unauthorized" });
      const { data: role } = await db.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
      if (!role) return json(403, { error: "Only an admin can manage Magazine files" });
      actor = user.id;
    } else if (action !== "sweep") {
      return json(403, { error: "The job engine may only run sweep" });
    }

    const s3 = await getS3Settings(db);
    if (!s3) return json(503, { error: "The file store is not available. Nothing was changed." });

    const issueId = typeof input?.issue_id === "string" && UUID_RE.test(input.issue_id) ? input.issue_id : null;
    const trashId = typeof input?.trash_id === "string" && UUID_RE.test(input.trash_id) ? input.trash_id : null;

    switch (action) {
      case "verify": {
        if (!issueId) return json(400, { error: "issue_id required" });
        let pages: number[] | null = null;
        if (input.pages !== undefined) {
          if (!Array.isArray(input.pages) || input.pages.length === 0 || input.pages.length > 1000
              || !input.pages.every((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 1000)) {
            return json(400, { error: "pages must be a list of page numbers" });
          }
          pages = input.pages;
        }
        const r = await verify(db, s3, issueId, pages);
        return json(r.status, r.body);
      }
      case "unpublish": {
        if (!issueId) return json(400, { error: "issue_id required" });
        const { error } = await userDb!.rpc("magazine_unpublish", { _issue: issueId });
        if (error) return json(400, { error: error.message });
        // Hidden already (database). Moving files may fail; the sweep retries it.
        try { return json(200, { ok: true, files: await hideIssue(db, s3, issueId, actor) }); }
        catch (e) { return json(200, { ok: true, files: { error: String(e), retry: "sweep" } }); }
      }
      case "delete": {
        if (!issueId) return json(400, { error: "issue_id required" });
        const { data: tid, error } = await userDb!.rpc("magazine_delete_to_trash", { _issue: issueId });
        if (error) return json(400, { error: error.message });
        try { return json(200, { ok: true, trash_id: tid, files: await trashMove(db, s3, tid as string, actor) }); }
        catch (e) { return json(200, { ok: true, trash_id: tid, files: { error: String(e), retry: "sweep" } }); }
      }
      case "restore": {
        if (!trashId) return json(400, { error: "trash_id required" });
        const r = await restore(db, s3, trashId, actor!);
        return json(r.status, r.body);
      }
      case "purge": {
        if (!trashId) return json(400, { error: "trash_id required" });
        if (input.confirm !== "DELETE FOREVER") return json(400, { error: "confirm must be DELETE FOREVER" });
        return json(200, { ok: true, ...(await purge(db, s3, trashId, actor, true)) });
      }
      case "sweep":
        return json(200, { ok: true, done: await sweep(db, s3, actor) });
      default:
        return json(400, { error: "unknown action" });
    }
  } catch (err) {
    console.error("[magazine-files]", err);
    return json(500, { error: err instanceof Error ? err.message : "Internal error" });
  }
});
