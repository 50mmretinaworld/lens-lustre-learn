/// <reference path="./pages-runtime.d.ts" />
/**
 * ONE SEO RENDERER, INSIDE PAGES. F-D3-1 / F-D3-2 (S8).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT WAS WRONG (measured 2026-10-28 from India)
 *
 * The production site is fronted by the hand-deployed Worker `seo-edge-injector`
 * (cloudflare/seo-edge-injector/worker.js). On EVERY visit it fetches the page
 * from ORIGIN_HOST and then asks Supabase `seo-route-metadata` for the route's
 * tags before it answers: live home server time 0.55–0.83 s, the same Pages
 * build reached directly 0.07–0.45 s. And there were two renderers (that
 * Worker, and functions/_seo.ts on the content routes), so when the Worker's
 * 1.5 s metadata budget ran out the page fell back to the other renderer's
 * tags and the canonical host flipped between requests (F-D3-1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS DOES
 *
 * The Worker's job, done here, once: for an HTML GET it takes whatever Pages
 * produced (static shell or a content-route function), strips the same tags
 * the Worker strips and appends the same block the Worker appends, from the
 * same `seo-route-metadata` answer. The tags are therefore identical to what
 * the Worker injects today, byte for byte (src/__tests__/seoMiddlewareParity.test.ts
 * runs both on the same input and compares).
 *
 * The difference is where the metadata comes from on the hot path: the colo's
 * Cache API (`caches.default`, the pattern in functions/config/site-settings.ts),
 * fresh for FRESH_S and then served stale for STALE_S while ONE background
 * refresh runs. A visitor waits on Supabase only on a cold colo.
 *
 * WITH OR WITHOUT THE WORKER IN FRONT. Cloudflare stamps every Worker
 * subrequest with a `CF-Worker` header. When it is present the Worker is in
 * front and will inject its own block, so this middleware steps aside and the
 * Worker gets exactly the Pages response it gets today (running both would
 * duplicate the JSON-LD: the Worker does not strip ld+json). So live output
 * is today's output while the Worker is routed, and the same tags from here
 * once the Owner unroutes it. The apex → www 301 the Worker does is repeated
 * here for the case the apex reaches Pages directly.
 *
 * FAIL OPEN, like the Worker: no metadata, a timeout, a non-HTML response, an
 * error status, a non-GET → the Pages response goes out untouched.
 * Kill switch: SEO_INJECT=off in the Pages environment.
 */

interface Env {
  SUPABASE_PROJECT_REF?: string;
  /** Optional override, same meaning as the Worker's METADATA_FUNCTION_URL. */
  SEO_METADATA_URL?: string;
  /** "off" disables injection (passthrough). Anything else, or unset: on. */
  SEO_INJECT?: string;
}

interface Ctx {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
  waitUntil?: (p: Promise<unknown>) => void;
}

export interface RouteMeta {
  title?: string;
  description?: string;
  ogImage?: string;
  ogType?: string;
  canonical?: string;
  noindex?: boolean;
  jsonLd?: unknown[];
  source?: string;
  /** SEO plan B: readable HTML for robots that do not run JavaScript (public content only). */
  body?: string;
  /** SEO plan B: 404 when the post / hashtag the address names does not exist. */
  status?: number;
  /** Marketplace, "AI answers" switched off in Admin. */
  noai?: boolean;
}

/** The Worker's own budget for the metadata call. */
const META_TIMEOUT_MS = 1500;
/**
 * SEO plan B: a search or AI robot waits longer than a person (they allow
 * seconds; a cold post read is ~1.7 s), so it gets the full page on the FIRST
 * visit instead of the bare shell while the cache fills.
 */
export const BOT_META_TIMEOUT_MS = 5000;
const BOT_UA = /bot\b|crawler|spider|slurp|googlebot|bingbot|applebot|duckduck|oai-searchbot|chatgpt-user|claude-(search|user)|perplexity|mistralai|facebookexternalhit|linkedinbot|twitterbot|whatsapp|telegrambot|discordbot|slackbot|embedly|yandex|baidu|petalbot|seznam|naver/i;
export function isRobot(ua: string | null | undefined): boolean {
  return BOT_UA.test(String(ua || ""));
}

/** Robots that read pages to answer in an AI chat. (Google and Bing answer from their own search robots, which stay as they are.) */
const AI_UA = /oai-searchbot|chatgpt-user|gptbot|claude|anthropic|perplexity|duckassist|mistralai|cohere|meta-external/i;
/** "AI answers" off: such a robot gets the title only, no text, no data, and "noindex". Everyone else: unchanged. */
export function metaFor(m: RouteMeta, ua: string | null | undefined): RouteMeta {
  return m.noai && AI_UA.test(String(ua || "")) ? { ...m, noindex: true, body: undefined, jsonLd: [] } : m;
}

/**
 * SEO plan B: the readable page goes INSIDE <div id="root">, after the brand
 * loader. A person never sees it — the loader covers the screen and React
 * empties #root when it starts — while a robot that does not run JavaScript
 * reads it. Only a fragment produced by seo-route-metadata/readable.ts (all
 * member text escaped there) is accepted, and never a <script>.
 */
export function readableBlock(m: RouteMeta): string {
  const b = typeof m.body === "string" ? m.body : "";
  if (!b.startsWith("<main data-seo-readable=") || /<\s*script|<\s*iframe|\son[a-z]+\s*=/i.test(b)) return "";
  return b;
}
/** The Worker asked Cloudflare to hold the metadata 300 s (cf.cacheTtl). */
export const FRESH_S = 300;
/** Serve-stale window while one refresh runs; same as seo-route-metadata's own SWR. */
export const STALE_S = 86400;
const CACHED_AT = "x-cached-at";
/** One background refresh per metadata URL per isolate, not one per request. */
const refreshing = new Set<string>();

// Copied from cloudflare/seo-edge-injector/worker.js — the same paths are never rewritten.
const SKIP_PREFIXES = [
  "/assets/", "/static/", "/_app/", "/favicon", "/robots.txt", "/sitemap",
  "/manifest", "/api/", "/functions/", "/auth/v1/", "/rest/v1/", "/storage/v1/",
];
const SKIP_EXTENSIONS = [
  ".js", ".css", ".map", ".json", ".xml", ".txt",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp4", ".webm", ".mp3", ".wav", ".pdf", ".zip",
];

export function shouldSkip(pathname: string): boolean {
  const p = pathname.toLowerCase();
  if (SKIP_PREFIXES.some((pre) => p.startsWith(pre))) return true;
  if (SKIP_EXTENSIONS.some((ext) => p.endsWith(ext))) return true;
  return false;
}

function escapeHtml(s: unknown): string {
  if (typeof s !== "string") return "";
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The block the Worker appends to <head>, built exactly the way it builds it. */
export function headBlock(m: RouteMeta): string {
  const title = escapeHtml(m.title || "");
  const desc = escapeHtml(m.description || "");
  const ogImage = m.ogImage ? escapeHtml(m.ogImage) : "";
  const canonical = m.canonical ? escapeHtml(m.canonical) : "";
  const ogType = escapeHtml(m.ogType || "website");
  const robots = m.noindex ? "noindex, nofollow" : "index, follow";

  let html = "";
  // data-seo-src: what the metadata came from ("default" = nothing route-specific) — the app keeps its own
  // head on those (src/lib/seo/headOwner.ts).
  html += `<title data-seo="edge" data-seo-src="${escapeHtml(m.source || "")}">${title}</title>`;
  html += `<meta name="description" content="${desc}" data-seo="edge">`;
  html += `<meta name="robots" content="${robots}" data-seo="edge">`;
  if (canonical) {
    html += `<link rel="canonical" href="${canonical}" data-seo="edge">`;
    html += `<meta property="og:url" content="${canonical}" data-seo="edge">`;
  }
  html += `<meta property="og:title" content="${title}" data-seo="edge">`;
  html += `<meta property="og:description" content="${desc}" data-seo="edge">`;
  html += `<meta property="og:type" content="${ogType}" data-seo="edge">`;
  if (ogImage) {
    html += `<meta property="og:image" content="${ogImage}" data-seo="edge">`;
    html += `<meta name="twitter:image" content="${ogImage}" data-seo="edge">`;
  }
  html += `<meta name="twitter:card" content="summary_large_image" data-seo="edge">`;
  html += `<meta name="twitter:title" content="${title}" data-seo="edge">`;
  html += `<meta name="twitter:description" content="${desc}" data-seo="edge">`;

  if (Array.isArray(m.jsonLd)) {
    for (const obj of m.jsonLd) {
      try {
        // Inserted raw, so `<` must not survive: it could close the script element.
        const json = JSON.stringify(obj).replace(/</g, "\\u003c");
        html += `<script type="application/ld+json" data-seo="edge">${json}</script>`;
      } catch { /* skip */ }
    }
  }
  return html;
}

/** The tags the Worker removes before appending its block, in its order. */
export const STRIP_SELECTORS = [
  "head > title",
  'head > meta[name="description"]',
  'head > meta[name="robots"]',
  'head > link[rel="canonical"]',
  'head > meta[property^="og:"]',
  'head > meta[name^="twitter:"]',
];

/** JSON-LD already in the head (from a content-route function); removed only when the edge block brings its own. */
export const JSONLD_SELECTOR = 'head > script[type="application/ld+json"]';

function metadataUrl(env: Env, pathname: string): string | null {
  const base = env?.SEO_METADATA_URL?.trim() ||
    (env?.SUPABASE_PROJECT_REF?.trim()
      ? `https://${env.SUPABASE_PROJECT_REF.trim()}.functions.supabase.co/seo-route-metadata`
      : "");
  if (!base) return null; // a lane without its ref gets no tags, never another lane's
  return `${base}?path=${encodeURIComponent(pathname)}`;
}

/** A background fill may run past the visitor's budget, up to the edge function's own 5 s. */
const FILL_TIMEOUT_MS = 6000;

async function fetchMeta(url: string, timeoutMs: number): Promise<RouteMeta | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const j = (await res.json()) as RouteMeta;
    // The edge function answers 200 with source "fallback-error" when it timed
    // out inside; that one is served (the Worker serves it too) but not cached.
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function store(cache: Cache, key: Request, meta: RouteMeta): Promise<void> {
  try {
    await cache.put(key, new Response(JSON.stringify(meta), {
      headers: {
        "content-type": "application/json",
        "cache-control": `max-age=${FRESH_S + STALE_S}`,
        [CACHED_AT]: String(Date.now()),
      },
    }));
  } catch { /* the next visit pays one metadata call */ }
}

function cacheable(meta: RouteMeta | null): meta is RouteMeta {
  return !!meta && !!meta.title && meta.source !== "fallback-error";
}

/** Metadata for a path: colo cache first (stale-while-revalidate), Supabase on a miss. */
export async function routeMeta(env: Env, pathname: string, waitUntil?: (p: Promise<unknown>) => void, waitMs: number = META_TIMEOUT_MS): Promise<RouteMeta | null> {
  const url = metadataUrl(env, pathname);
  if (!url) return null;
  const cache = typeof caches === "undefined" ? undefined : caches.default;
  const key = new Request(url, { method: "GET" });

  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const at = Number(hit.headers.get(CACHED_AT));
        const age = (Date.now() - at) / 1000;
        const meta = (await hit.json()) as RouteMeta;
        if (at > 0 && cacheable(meta) && age >= 0) {
          if (age > FRESH_S && typeof waitUntil === "function" && !refreshing.has(url)) {
            refreshing.add(url);
            waitUntil(fetchMeta(url, FILL_TIMEOUT_MS)
              .then((m) => (cacheable(m) ? store(cache, key, m) : undefined))
              .finally(() => refreshing.delete(url)));
          }
          return meta;
        }
      }
    } catch { /* an unreadable cache is a miss, not a failure */ }
  }

  // The visitor waits at most META_TIMEOUT_MS, as with the Worker. The fetch
  // itself is NOT aborted at that point: it finishes in the background and
  // fills the cache. Measured 2026-10-28: /post/:id takes ~1.7 s, so the
  // Worker's aborted fetch left every post page without its tags, every time.
  const pending = fetchMeta(url, FILL_TIMEOUT_MS);
  const fill = pending.then((m) => (cache && cacheable(m) ? store(cache, key, m) : undefined));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), waitMs); });
  const meta = await Promise.race([pending, late]);
  clearTimeout(timer);
  if (typeof waitUntil === "function") waitUntil(fill); else if (meta !== undefined) await fill;
  return meta ?? null;
}

function passthrough(res: Response, tag: string): Response {
  const out = new Response(res.body, res);
  out.headers.set("x-seo-render", `pages:${tag}`);
  return out;
}

export const onRequest = async (context: Ctx): Promise<Response> => {
  const { request, env } = context;
  const url = new URL(request.url);

  // One address: the bare domain forwards to www (the Worker's step 0).
  if (url.hostname === "50mmretina.com") { // isolation-allow: the production apex is matched in order to forward it; no other lane is ever named this
    url.hostname = "www.50mmretina.com"; // isolation-allow: the Worker's apex -> www 301, only reachable when the request IS for the production apex
    return Response.redirect(url.toString(), 301);
  }

  // S1 one address (docs/SEO_RULES.md, item 22): /neil.basu/ and /neil.basu were two pages to Google, each naming
  // itself canonical. A page address never ends in "/" — forward it (query kept) to the one without.
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname.length > 1 && url.pathname.endsWith("/") && !shouldSkip(url.pathname)) {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return Response.redirect(url.toString(), 301);
  }

  const res = await context.next();

  // The content-route functions fetch /index.html with x-seo-shell: 1; that
  // inner fetch is raw material, not a page, and must not cost a metadata call.
  if (request.headers.get("x-seo-shell") === "1") return res;

  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (request.method !== "GET" || !ct.includes("text/html") || shouldSkip(url.pathname) || res.status >= 400) {
    return res;
  }
  // The Worker is in front: it injects its own block over this response.
  if (request.headers.get("cf-worker")) return passthrough(res, "worker-in-front");
  if ((env?.SEO_INJECT || "").trim().toLowerCase() === "off") return passthrough(res, "off");

  const robot = isRobot(request.headers.get("user-agent"));
  const found = await routeMeta(env, url.pathname, context.waitUntil?.bind(context), robot ? BOT_META_TIMEOUT_MS : undefined);
  if (!found || !found.title) return passthrough(res, "fallback");
  const meta = metaFor(found, request.headers.get("user-agent"));

  try {
    let rw = new HTMLRewriter();
    const strip = { element(el: { remove(): void }) { el.remove(); } };
    for (const sel of STRIP_SELECTORS) rw = rw.on(sel, strip);
    // On-page 7 Dec: the content-route functions (competitions/[id], courses/[slug], journal/[slug],
    // featured-artist/[slug], page/[slug]) put their own JSON-LD in the head; with this block's on top,
    // every such page carried the same Event/Course/Article twice. When this block has markup, it is the one.
    if (Array.isArray(meta.jsonLd) && meta.jsonLd.length) rw = rw.on(JSONLD_SELECTOR, strip);
    const block = headBlock(meta);
    rw = rw.on("head", { element(el: { append(h: string, o: { html: boolean }): void }) { el.append(block, { html: true }); } });
    const readable = readableBlock(meta);
    if (readable) rw = rw.on("div#root", { element(el: { append(h: string, o: { html: boolean }): void }) { el.append(readable, { html: true }); } });
    // SEO plan B: a post or hashtag that does not exist answers 404 (the app
    // still loads and shows its own "not found"); everything else keeps its status.
    const status = meta.status === 404 ? 404 : res.status;
    const out = new Response(rw.transform(res).body, { status, statusText: status === 404 ? "Not Found" : res.statusText, headers: res.headers });
    out.headers.set("x-seo-edge", `injected:${meta.source || "ok"}`);
    out.headers.set("x-seo-render", "pages:injected");
    // Cache-Control is left as Pages set it (public/_headers: HTML is no-store,
    // so a shell never outlives the hashed assets it names). The Worker's
    // `s-maxage=60` is not copied: no Cloudflare cache holds this response.
    return out;
  } catch {
    return passthrough(res, "error");
  }
};
