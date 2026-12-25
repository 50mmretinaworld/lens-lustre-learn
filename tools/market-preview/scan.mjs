/**
 * Photo Marketplace · the THEFT SCAN (step 8, SQL 20261224_8070). Runs inside the preview job (run.mjs --scan).
 *
 *   POST /api/market/scan/claim   → the next member photos not yet hashed (their smallest public copy)
 *   each photo: the hash the browser already made (competition entries), else download + pHash (preview.mjs recipe)
 *   POST /api/market/scan/done    → SQL stores each hash once and flags photos on sale that look the same
 *
 * A photo that is gone (HTTP 4xx) or is not an image is reported as failed and never asked for again; a timeout or a
 * server error is left out, so the next run tries it again. Only https addresses with a host name are fetched.
 * Prints counts only — never a URL.
 */
import { phashOf } from "./preview.mjs";

const MAX_BYTES = 25 * 1024 * 1024;
const PARALLEL = 6;

/** true for https://<name>/… — no plain http, no bare IP address, no localhost. */
export function fetchable(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal")) return false;
  if (/^[0-9.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return false;
  return true;
}

/** One photo → { phash } | { fail } | null (try again next run). */
export async function hashOne(item, fetchImpl = fetch) {
  if (item.phash && /^[0-9a-f]{16}$/.test(item.phash)) return { phash: item.phash };
  if (!fetchable(item.url)) return { fail: "bad_address" };
  // Redirects are followed by hand (at most 3) so EVERY hop passes the same address check — an automatic follow
  // could be bounced to an internal address after the first check (hardening 25 Dec).
  let res;
  let url = item.url;
  try {
    for (let hop = 0; ; hop++) {
      res = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
      if (res.status < 300 || res.status >= 400) break;
      const next = res.headers.get("location");
      if (!next || hop >= 3) return { fail: "gone" };
      try { url = new URL(next, url).toString(); } catch { return { fail: "bad_address" }; }
      if (!fetchable(url)) return { fail: "bad_address" };
    }
  } catch {
    return null;
  }
  if (res.status >= 400 && res.status < 500) return { fail: "gone" };
  if (!res.ok) return null;
  const type = res.headers.get("content-type") ?? "";
  if (type && !/^image\//i.test(type)) return { fail: "not_an_image" };
  const size = Number(res.headers.get("content-length") ?? 0);
  if (size > MAX_BYTES) return { fail: "too_big" };
  let bytes;
  try {
    bytes = Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
  if (bytes.length > MAX_BYTES) return { fail: "too_big" };
  try {
    return { phash: await phashOf(bytes) };
  } catch {
    return { fail: "not_an_image" };
  }
}

/**
 * Up to `batches` rounds of `limit` photos. `call(path, init)` = run.mjs's signed call to the site.
 * Returns { scanned, flagged, failed, later, available } — available false when the lane has no scan yet.
 */
export async function scan({ call, batches = 5, limit = 100, fetchImpl = fetch, say = () => {} }) {
  const out = { scanned: 0, flagged: 0, failed: 0, later: 0, available: true };
  for (let b = 0; b < batches; b++) {
    const c = await call("/api/market/scan/claim", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ limit }),
    });
    if (c.status !== 200) {
      say(`scan claim answered ${c.status} ${c.body?.error ?? ""}`);
      out.available = false;
      break;
    }
    const items = Array.isArray(c.body?.items) ? c.body.items : [];
    if (items.length === 0) break;
    const done = [];
    for (let i = 0; i < items.length; i += PARALLEL) {
      const part = items.slice(i, i + PARALLEL);
      const got = await Promise.all(part.map((it) => hashOne(it, fetchImpl)));
      got.forEach((g, k) => {
        const it = part[k];
        if (!g) { out.later++; return; }
        if (g.fail) out.failed++;
        done.push({ kind: it.kind, item_id: it.item_id, idx: it.idx, ...g });
      });
    }
    if (done.length === 0) break;                    // nothing could be fetched now: stop, try next run
    const d = await call("/api/market/scan/done", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: done }),
    });
    if (d.status !== 200) { say(`scan done answered ${d.status} ${d.body?.error ?? ""}`); break; }
    out.scanned += Number(d.body?.stored ?? 0);
    out.flagged += Number(d.body?.flagged ?? 0);
    if (items.length < limit) break;
  }
  return out;
}
