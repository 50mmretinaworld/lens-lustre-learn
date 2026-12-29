// seo-route-metadata — v2 (Loop B fix: full_name not display_name)
// Returns SEO metadata (title, description, OG, JSON-LD) for any route on 50mmretina.com.
// Called by the Cloudflare Worker (seo-edge-injector) when a crawler requests a page.
// Public, no auth. Read-only. Hard 5s budget; falls back to global defaults on any error.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
};

import { canonicalOrigin, cdnHost } from "../_shared/laneConfig.ts"; // one address (A2); Magazine pictures' host
import { shopPreviewUrl, shopRead, ShopReadError } from "../_shared/marketShop.ts"; // Photo Marketplace, read as a visitor
import { isPostHandle, postPath } from "../_shared/postPath.ts"; // A3: one post-address rule
import { answersBody, captionTags, homeBody, listBody, pageBody, postBody, snippet, type HomeSection, type ReadableItem } from "./readable.ts"; // B: readable pages
import { hashtagKey, hashtagPattern } from "../_shared/hashtagRule.ts"; // H1: one hashtag rule
import { authorCard, moderatedIds as sharedModeratedIds } from "../_shared/moderated.ts"; // B: one "not offered to search" rule
import { ANSWERS, ANSWERS_INTRO, ANSWERS_TITLE, answerBySlug, competitionTitle, faqJsonLd, fillYear, OFFICIAL_PROFILES, ORG_DESCRIPTION, portfolioDescription, portfolioTitle, withOfficialProfiles } from "../_shared/answers.ts"; // AEO: one answer list + official pages
import { isAppPage, isAppRoute } from "../_shared/appRoutes.ts"; // S2: the one list of real addresses
import { STATIC_PAGES, hideThinProfiles, profileIsThin } from "../_shared/staticPages.ts"; // S6: own title per page; S7: thin member page + admin switch
const SITE_URL = () => canonicalOrigin();

/**
 * S2 (docs/SEO_RULES.md, item 22): an address that names nothing answers 404 + noindex, never an empty "OK"
 * page (Google's "Soft 404"). Called ONLY when the database answered "no such row" — a failed read throws
 * instead (orThrow), so a database hiccup can never turn a real page into "not found".
 */
function missing(meta: Metadata, what: string): false {
  meta.status = 404;
  meta.noindex = true;
  meta.source = `${what}-missing`;
  return false;
}
function orThrow<T extends { error: unknown }>(r: T): T {
  if (r.error) throw r.error;
  return r;
}
/**
 * Item 26c (measured live 29 Nov at phone speed): the readable page sits inside #root under the loader, and a
 * visitor's browser still fetched every list image in it — on /neil.basu eleven 2048-px originals (178–300 KB
 * each) before the app started, so the profile's own photo arrived at 12.5 s. A list item now names the stored
 * 600-px copy (thumbnail_urls, the authoritative column — never derived from the file name); a post without one
 * keeps its original. The single-post page and the share image (ogImage) keep the full photo.
 */
function listImage(r: { image_url?: string | null; image_urls?: string[] | null; thumbnail_urls?: string[] | null }): string | undefined {
  const thumb = Array.isArray(r.thumbnail_urls) ? r.thumbnail_urls[0] : null;
  return (typeof thumb === "string" && thumb) || r.image_url || r.image_urls?.[0] || undefined;
}
/** PostgREST's embedded `table(count)` answers `[{ count: n }]`. Anything else counts as 0. */
function embeddedCount(v: unknown): number {
  const n = Array.isArray(v) ? (v[0] as { count?: unknown } | undefined)?.count : undefined;
  return typeof n === "number" ? n : 0;
}
/** S3: plain words from stored HTML / markdown, for the readable page. */
function plainText(s: unknown, max = 1500): string {
  const t = String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/[#*_>`]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
}
const SITE_NAME_FALLBACK = "50mm Retina World";
const DEFAULT_TITLE = "50mm Retina World — Competitions, Education & Journal for Photographers";
const DEFAULT_DESC = "Join 50mm Retina World — the ultimate platform for photographers.";

interface Metadata {
  title: string;
  description: string;
  ogImage: string;
  ogType: "website" | "article";
  canonical: string;
  noindex: boolean;
  jsonLd: object[];
  source: string; // debug: which branch matched
  /** B: readable HTML for robots that do not run JavaScript (readable.ts). Public content only. */
  body?: string;
  /** B: 404 when the thing the address names does not exist (the middleware sends this status). */
  status?: number;
  /** Marketplace, "AI answers" switched off: the middleware gives AI answer robots no text and a noindex. */
  noai?: boolean;
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } }
);

function clampTitle(t: string, siteName: string): string {
  // Keep <=60 chars where possible
  const max = 60;
  if (t.length <= max) return t;
  return t.slice(0, max - 1).trim() + "…";
}

function clampDesc(d: string): string {
  const max = 158;
  if (!d) return DEFAULT_DESC;
  const clean = d.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trim() + "…";
}

function buildCanonical(path: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${SITE_URL()}${clean}`;
}

/**
 * Item 23 (29 Nov 2026): the three SEO settings were read on EVERY call (about 4,000 reads a day, measured on the
 * live logs). They change only when an admin saves the SEO screen, so a warm function keeps them for 60 s; the
 * page cache in front of it already holds pages for 5 minutes, so an admin save shows just as soon as before.
 * Only a good read is kept, so a failed read is retried on the next call.
 */
const GLOBALS_TTL_MS = 60_000;
let globalsCache: { at: number; value: { global: any; pages: any[]; schemas: any[] } } | null = null;

async function loadGlobals(): Promise<{
  global: any;
  pages: any[];
  schemas: any[];
}> {
  if (globalsCache && Date.now() - globalsCache.at < GLOBALS_TTL_MS) return globalsCache.value;
  const { data, error } = await supabase
    .from("site_settings")
    .select("key, value")
    .in("key", ["seo_global", "seo_pages", "seo_schemas"]);
  const out: any = { global: {}, pages: [], schemas: [] };
  for (const row of data || []) {
    if (row.key === "seo_global") out.global = row.value || {};
    else if (row.key === "seo_pages") out.pages = Array.isArray(row.value) ? row.value : [];
    else if (row.key === "seo_schemas") out.schemas = Array.isArray(row.value) ? row.value : [];
  }
  if (!error && data) globalsCache = { at: Date.now(), value: out };
  return out;
}

function baseMeta(path: string, global: any): Metadata {
  return {
    title: global.default_title || DEFAULT_TITLE,
    description: global.default_description || DEFAULT_DESC,
    ogImage: global.default_og_image || "",
    ogType: "website",
    // One address (Owner 2026-11-09, A2): never seo_global.canonical_base.
    canonical: buildCanonical(path),
    noindex: false,
    jsonLd: [],
    source: "default",
  };
}

function applyTitleTemplate(pageTitle: string, global: any): string {
  const siteName = global.site_name || SITE_NAME_FALLBACK;
  const tpl = global.title_template || "%s | %s";
  if (tpl.includes("%s")) {
    // First %s = page, second %s = site
    let out = tpl.replace("%s", pageTitle);
    out = out.replace("%s", siteName);
    return out;
  }
  return `${pageTitle} | ${siteName}`;
}

function siteSchemas(globals: any[]): object[] {
  const out: object[] = [];
  for (const s of globals) {
    if (!s?.json) continue;
    try {
      // AEO (Owner 2026-11-11): an Organization block always carries the one site
      // address and the official Facebook / Instagram / Play pages (sameAs).
      out.push(withOfficialProfiles(JSON.parse(s.json), SITE_URL()) as object);
    } catch { /* skip invalid */ }
  }
  return out;
}

// --------- Route resolvers ---------

// The only competition statuses a member of the public may see. Copied
// deliberately from supabase/functions/sitemap/index.ts so the two public
// endpoints cannot drift apart and quietly disagree about what is public.
// A DRAFT competition is absent from this list and must stay unreachable.
const PUBLIC_COMPETITION_STATUSES = [
  "upcoming", "open", "submission_open", "judging", "result", "closed",
];

async function resolveCompetition(slugOrId: string, meta: Metadata, global: any) {
  // SECURITY, 2026-08-06: this endpoint is deliberately public (verify_jwt=false)
  // and holds the service-role key, so RLS does not protect it — the filter here
  // IS the protection. Without the status filter, a draft competition's title,
  // description, cover image and dates were readable by anyone who guessed its
  // slug. The journal-article path below always filtered correctly; this one did
  // not, which is exactly the kind of gap that survives because the endpoint
  // "obviously" only serves public pages.
  const COLS = "id, slug, title, description, cover_image_url, category, starts_at, ends_at, status, prize_info";
  let { data } = orThrow(await supabase
    .from("competitions")
    .select(COLS)
    .eq("slug", slugOrId)
    .in("status", PUBLIC_COMPETITION_STATUSES)
    .maybeSingle());
  if (!data && /^[0-9a-f-]{36}$/i.test(slugOrId)) {
    const r = orThrow(await supabase
      .from("competitions")
      .select(COLS)
      .eq("id", slugOrId)
      .in("status", PUBLIC_COMPETITION_STATUSES)
      .maybeSingle());
    data = r.data;
  }
  if (!data) return missing(meta, "competition");
  const when = [data.starts_at && `Opens ${String(data.starts_at).slice(0, 10)}`, data.ends_at && `closes ${String(data.ends_at).slice(0, 10)}`].filter(Boolean).join(", ");
  meta.body = pageBody("competition", data.title, [
    plainText(data.description), when ? `${when}.` : "", data.category ? `Category: ${data.category}.` : "",
    plainText(typeof data.prize_info === "string" ? data.prize_info : "", 600),
  ], [["All competitions", "/competitions"]], SITE_URL());
  meta.title = applyTitleTemplate(competitionTitle(data.title, data.ends_at || data.starts_at), global);
  meta.description = clampDesc(data.description || `${data.title} — online photography competition on ${SITE_NAME_FALLBACK}.`);
  if (data.cover_image_url) meta.ogImage = data.cover_image_url;
  meta.ogType = "website";
  meta.jsonLd = [{
    "@context": "https://schema.org",
    "@type": "Event",
    name: data.title,
    description: data.description || "",
    image: data.cover_image_url || "",
    url: meta.canonical,
    startDate: data.starts_at || "",
    endDate: data.ends_at || "",
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
    organizer: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: SITE_URL() },
  }];
  meta.source = "competition";
  return true;
}

async function resolveJournal(slug: string, meta: Metadata, global: any) {
  const { data } = orThrow(await supabase
    .from("journal_articles")
    .select("id, slug, title, seo_title, excerpt, cover_image_url, published_at, updated_at, author_id, tags, status, body")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle());
  if (!data) return missing(meta, "journal");
  meta.body = pageBody("journal", data.title, [plainText(data.excerpt, 400), plainText(data.body, 3000)],
    [["More from the journal", "/journal"]], SITE_URL());

  let authorName = "";
  if (data.author_id) {
    const { data: prof } = await supabase
      .from("profiles")
      .select("full_name, custom_url")
      .eq("id", data.author_id)
      .maybeSingle();
    authorName = (prof as any)?.full_name || "";
  }

  meta.title = applyTitleTemplate(data.seo_title?.trim() || data.title, global);
  meta.description = clampDesc(data.excerpt || `${data.title} — read on ${SITE_NAME_FALLBACK}.`);
  if (data.cover_image_url) meta.ogImage = data.cover_image_url;
  meta.ogType = "article";
  meta.jsonLd = [{
    "@context": "https://schema.org",
    "@type": "Article",
    headline: data.title,
    description: data.excerpt || "",
    image: data.cover_image_url || "",
    datePublished: data.published_at || "",
    dateModified: data.updated_at || data.published_at || "",
    url: meta.canonical,
    publisher: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: SITE_URL() },
    ...(authorName ? { author: { "@type": "Person", name: authorName } } : {}),
    ...(Array.isArray(data.tags) && data.tags.length ? { keywords: data.tags.join(", ") } : {}),
  }];
  meta.source = "journal";
  return true;
}

async function resolveCourse(slug: string, meta: Metadata, global: any) {
  const { data } = orThrow(await supabase
    .from("courses")
    .select("id, slug, title, description, about, learn, seo_title, seo_text, cover_image_url, difficulty, status")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle());
  if (!data) return missing(meta, "course");
  // On-page 8 Dec: the course page said its description only (~50 words). Its lesson titles — the same ones a
  // signed-out visitor sees on the page — tell robots what the course teaches.
  const { data: lessonRows } = await supabase.from("lessons").select("title, sort_order")
    .eq("course_id", (data as any).id).order("sort_order");
  const lessons = ((lessonRows ?? []) as any[]).map((l) => plainText(l.title, 140)).filter(Boolean);
  const learn = ((data.learn ?? []) as string[]).map((x) => plainText(x, 140)).filter(Boolean);
  meta.body = pageBody("course", data.title, [
    plainText(data.description, 3000),
    learn.length ? `What you will learn: ${learn.join("; ")}.` : "",
    plainText(data.about, 3000),
    data.difficulty ? `Level: ${data.difficulty}.` : "",
    lessons.length ? `Lessons: ${lessons.join("; ")}.` : "",
  ], [["All courses", "/courses"], ...answerLinks(COURSE_ANSWERS)], SITE_URL());
  // Title and text for Google as typed in the course editor (Google tab), else the name and the summary.
  meta.title = applyTitleTemplate(data.seo_title || data.title, global);
  meta.description = clampDesc(data.seo_text || data.description || `${data.title} — photography course on ${SITE_NAME_FALLBACK}.`);
  if (data.cover_image_url) meta.ogImage = data.cover_image_url;
  meta.jsonLd = [{
    "@context": "https://schema.org",
    "@type": "Course",
    name: data.title,
    description: data.description || "",
    image: data.cover_image_url || "",
    url: meta.canonical,
    provider: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: SITE_URL() },
    ...(data.difficulty ? { educationalLevel: data.difficulty } : {}),
    ...(lessons.length ? { syllabusSections: lessons.map((name) => ({ "@type": "Syllabus", name })) } : {}),
  }];
  meta.source = "course";
  return true;
}

async function resolveFeaturedArtist(slug: string, meta: Metadata, global: any) {
  const { data } = orThrow(await supabase
    .from("featured_artists")
    .select("id, slug, title, artist_name, excerpt, cover_image_url, published_at, is_active")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle());
  if (!data) return missing(meta, "featured-artist");
  meta.body = pageBody("featured-artist", data.title,
    [data.artist_name ? `Featured artist: ${data.artist_name}.` : "", plainText(data.excerpt, 2000)], [], SITE_URL());
  meta.title = applyTitleTemplate(data.title, global);
  meta.description = clampDesc(
    data.excerpt || `${data.artist_name || data.title} — featured artist on ${SITE_NAME_FALLBACK}.`
  );
  if (data.cover_image_url) meta.ogImage = data.cover_image_url;
  meta.ogType = "article";
  meta.jsonLd = [{
    "@context": "https://schema.org",
    "@type": "Article",
    headline: data.title,
    description: data.excerpt || "",
    image: data.cover_image_url || "",
    datePublished: data.published_at || "",
    url: meta.canonical,
    publisher: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: SITE_URL() },
    ...(data.artist_name ? { author: { "@type": "Person", name: data.artist_name } } : {}),
  }];
  meta.source = "featured-artist";
  return true;
}

async function resolveManagedPage(slug: string, meta: Metadata, global: any) {
  const { data } = orThrow(await supabase
    .from("site_settings")
    .select("value")
    .eq("key", "managed_pages")
    .maybeSingle());
  if (!data?.value || !Array.isArray(data.value)) return missing(meta, "managed-page");
  const page = (data.value as any[]).find((p) => p.slug === slug && p.is_published);
  if (!page) return missing(meta, "managed-page");
  if (!page.noindex) meta.body = pageBody("page", page.title || slug, [plainText(page.content, 4000)], [], SITE_URL());
  meta.title = applyTitleTemplate(page.meta_title || page.title, global);
  meta.description = clampDesc(page.meta_description || "");
  if (page.og_image) meta.ogImage = page.og_image;
  if (page.noindex) meta.noindex = true;
  if (page.json_ld) {
    try { meta.jsonLd = [JSON.parse(page.json_ld)]; } catch { /* skip */ }
  }
  meta.source = "managed-page";
  return true;
}

async function resolveProfile(customUrl: string, meta: Metadata, global: any) {
  const { data } = orThrow(await supabase
    .from("profiles")
    .select("id, full_name, custom_url, bio, avatar_url, indexing_disabled")
    .eq("custom_url", customUrl)
    .maybeSingle());
  // App pages (/feed, /admin …) never reach here (isAppPage in the router), so no member = no page (S2).
  if (!data) return missing(meta, "profile");
  // SOW §5.3 — honor per-profile search engine opt-out
  if ((data as any).indexing_disabled === true) {
    meta.noindex = true;
  }
  const name = (data as any).full_name || customUrl;
  meta.title = applyTitleTemplate(portfolioTitle(name), global);
  meta.description = clampDesc(data.bio || portfolioDescription(name));
  if (data.avatar_url) meta.ogImage = data.avatar_url;
  // B: a banned or suspended member's page is not offered to search.
  const moderated = await moderatedIds([(data as any).id]);
  if (moderated.length) {
    meta.noindex = true;
    meta.source = "profile-moderated";
    return true;
  }
  const me = data as unknown as { id: string; custom_url: string | null; full_name: string | null; indexing_disabled?: boolean };
  const items = me.indexing_disabled === true ? [] : await publicPostItems({ userId: me.id }, customUrl, 24,
    { id: me.id, h: me.custom_url ?? null, n: me.full_name || "" });
  // Premium Members (Owner 26 Nov 2026): tell search a Verified member was honoured by the curators.
  const { data: vb } = await supabase.from("user_badges").select("id")
    .eq("user_id", (data as any).id).eq("badge_type", "verified").maybeSingle();
  const award = vb ? { award: `Verified Photographer, honoured by the ${SITE_NAME_FALLBACK} curators` } : {};
  // On-page 8 Dec: no bio → the description names their newest photo captions, so no two members share one line.
  meta.description = clampDesc(data.bio || portfolioDescription(name, items.map((it) => snippet(it.caption, 50))));
  meta.title = applyTitleTemplate(portfolioTitle(name, customUrl), global);
  meta.jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      url: meta.canonical,
      mainEntity: {
        "@type": "Person",
        name,
        alternateName: `@${customUrl}`,
        url: meta.canonical,
        ...(data.bio ? { description: data.bio } : {}),
        ...(data.avatar_url ? { image: data.avatar_url } : {}),
        ...award,
      },
      ...(items.length ? {
        hasPart: items.map((it) => ({ "@type": "SocialMediaPosting", url: it.url, headline: it.title })),
      } : {}),
    },
    breadcrumbs([[SITE_NAME_FALLBACK, `${SITE_URL()}/`], [name, meta.canonical]]),
  ];
  meta.body = listBody("profile", `${name} (@${customUrl})`,
    data.bio ? String(data.bio) : `Photographer on ${SITE_NAME_FALLBACK}.`, items, SITE_URL());
  meta.source = "profile";
  // S7: nothing on the page yet (no bio, no public photo, no honour) → not offered to search, unless the Admin → SEO
  // switch shows empty member pages; same rule as the sitemap.
  if (hideThinProfiles(global) && profileIsThin({ bio: data.bio, publicPhotos: items.length, honoured: !!vb })) {
    meta.noindex = true;
    meta.source = "profile-thin";
  }
  return true;
}

async function resolvePost(postId: string, meta: Metadata, global: any) {
  // Item 23 (29 Nov 2026): was 7 reads per post page (post, handle, moderation, name, likes, comments, settings);
  // now the post carries its two counts, and the author's handle + name + moderation is one read (authorCard).
  const { data } = await supabase
    .from("posts")
    .select("id, content, image_url, privacy, created_at, indexing_disabled, user_id, post_reactions(count), post_comments(count)")
    .eq("id", postId)
    .maybeSingle();
  if (!data) { meta.status = 404; meta.noindex = true; meta.source = "post-missing"; return false; }
  // A3: the canonical is the long form /<handle>/post/<id> whenever the author
  // has a valid handle (same rule as src/lib/posts/postPath.ts), so /post/<id>
  // and an old handle both consolidate onto one address.
  const author = await authorCard(supabase, (data as any).user_id);
  const handle = author?.custom_url ?? null;
  meta.canonical = `${SITE_URL()}${postPath(data.id, handle)}`;
  meta.ogType = "article";
  meta.source = "post";
  // SOW §5.3 — only public posts are indexable; per-post opt-out forces noindex.
  // B: a post that is NOT public gives away nothing — no caption, no photo
  // address (this function reads with the service role, so it must check).
  if (data.privacy !== "public") {
    meta.noindex = true;
    meta.source = "post-not-public";
    return true;
  }
  if ((data as any).indexing_disabled === true) meta.noindex = true;
  if (author?.moderated) {
    meta.noindex = true;
    meta.source = "post-author-moderated";
    return true;
  }

  const likes = embeddedCount((data as any).post_reactions);
  const comments = embeddedCount((data as any).post_comments);
  const name = author?.full_name || (handle ? `@${handle}` : "a photographer");
  const caption = (data.content || "").trim();
  const tags = captionTags(caption);
  const authorUrl = isPostHandle(handle) ? `${SITE_URL()}/${handle}` : undefined;

  meta.title = clampTitle(
    caption ? `${name}: “${snippet(caption.replace(hashtagPattern(), ""), 48)}”` : `Photo by ${name}`,
    global.site_name || SITE_NAME_FALLBACK,
  ) + ` | ${SITE_NAME_FALLBACK}`;
  meta.description = clampDesc(caption ? `Photo by ${name} on ${SITE_NAME_FALLBACK}: ${caption}` : `Photo by ${name} on ${SITE_NAME_FALLBACK}.`);
  if (data.image_url) meta.ogImage = data.image_url;

  const person = { "@type": "Person", name, ...(authorUrl ? { url: authorUrl } : {}) };
  meta.jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "SocialMediaPosting",
      "@id": meta.canonical,
      url: meta.canonical,
      headline: snippet(caption, 110) || `Photo by ${name}`,
      ...(caption ? { articleBody: caption } : {}),
      datePublished: data.created_at,
      author: person,
      ...(data.image_url ? {
        image: {
          "@type": "ImageObject",
          contentUrl: data.image_url,
          creator: person,
          creditText: name,
          copyrightNotice: `© ${name}`,
          // Google Image Metadata: the photographer keeps ownership (Terms → "Your content"); a licence is asked
          // from the photographer, so the acquire page is their profile (Help & Support when no public handle).
          license: `${SITE_URL()}/terms-of-use#your-content`,
          acquireLicensePage: authorUrl ?? `${SITE_URL()}/help-support`,
          ...(caption ? { caption: snippet(caption, 200) } : {}),
        },
      } : {}),
      ...(tags.length ? { keywords: tags.map((t) => `#${t}`).join(", ") } : {}),
      interactionStatistic: [
        { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: likes ?? 0 },
        { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: comments ?? 0 },
      ],
      isPartOf: { "@type": "WebSite", name: SITE_NAME_FALLBACK, url: SITE_URL() },
    },
    breadcrumbs([
      [SITE_NAME_FALLBACK, `${SITE_URL()}/`],
      ...(authorUrl ? [[name, authorUrl] as [string, string]] : []),
      ["Photo", meta.canonical],
    ]),
  ];
  meta.body = postBody({
    url: meta.canonical, path: postPath(data.id, handle), author: name, authorUrl, caption,
    image: data.image_url || undefined, date: data.created_at, likes: likes ?? 0, comments: comments ?? 0, tags,
  }, SITE_URL());
  return true;
}

/**
 * B: banned or suspended members (same rule as public.filter_moderated_user_ids),
 * read straight from the profiles_public_data view — a read, never an rpc, in an
 * open function holding the service role.
 */
function moderatedIds(ids: string[]): Promise<string[]> {
  return sharedModeratedIds(supabase, ids); // the one rule, shared with the sitemap
}

function breadcrumbs(items: Array<[string, string]>): object {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
  };
}

/** Recent public posts of one author (or of a list of ids), newest first, as list items. */
async function publicPostItems(
  filter: { userId?: string; ids?: string[] },
  handle: string | null,
  limit: number,
  /** Item 23: the one author is already read and checked (resolveProfile), so neither read is repeated. */
  knownAuthor?: { id: string; h: string | null; n: string },
) {
  let q = supabase.from("posts").select("id, content, image_url, thumbnail_urls, user_id, created_at")
    .eq("privacy", "public").eq("indexing_disabled", false)
    .order("created_at", { ascending: false }).limit(limit);
  if (filter.userId) q = q.eq("user_id", filter.userId);
  if (filter.ids) q = q.in("id", filter.ids.length ? filter.ids : ["00000000-0000-0000-0000-000000000000"]);
  const { data: rows } = await q;
  const list = (rows ?? []) as any[];
  const handles = new Map<string, { h: string | null; n: string }>();
  const ids = [...new Set(list.map((r) => r.user_id))];
  const known = knownAuthor && filter.userId === knownAuthor.id;
  if (known) {
    handles.set(knownAuthor.id, { h: knownAuthor.h, n: knownAuthor.n });
  } else if (ids.length) {
    const { data: ps } = await supabase.from("profiles").select("id, custom_url, full_name").in("id", ids);
    for (const p of (ps ?? []) as any[]) handles.set(p.id, { h: p.custom_url ?? null, n: p.full_name || "" });
  }
  const hidden = new Set(known ? [] : await moderatedIds(ids));
  return list.filter((r) => !hidden.has(r.user_id)).map((r) => {
    const a = handles.get(r.user_id);
    const by = a?.n || (a?.h ? `@${a.h}` : "a photographer");
    const cap = snippet((r.content || "").trim(), 90);
    return {
      url: `${SITE_URL()}${postPath(r.id, handle ?? a?.h ?? null)}`,
      title: cap ? `${cap} — photo by ${by}` : `Photo by ${by}`,
      caption: cap,
      image: listImage(r),
    };
  });
}

async function resolveHashtag(raw: string, meta: Metadata, global: any) {
  // H1: tags in every language (one rule, _shared/hashtagRule.ts).
  const tag = hashtagKey(raw);
  if (!tag) { meta.status = 404; meta.noindex = true; meta.source = "hashtag-invalid"; return false; }
  const { data: h } = await supabase.from("hashtags")
    .select("id, tag, display_tag, unique_user_count, post_count").eq("tag", tag).maybeSingle();
  if (!h || !(h as any).post_count) { meta.status = 404; meta.noindex = true; meta.source = "hashtag-missing"; return false; }
  // S1 (2 Dec 2026): /hashtag/CandidPortrait, /hashtag/candidportrait … are one page. Every spelling names the
  // lower-case key — the same address the sitemap lists — so Google stops filing them as duplicates.
  meta.canonical = buildCanonical(`/hashtag/${encodeURIComponent(tag)}`);
  const { data: links } = await supabase.from("post_hashtags").select("post_id")
    .eq("hashtag_id", (h as any).id).order("post_created_at", { ascending: false }).limit(60);
  const items = await publicPostItems({ ids: ((links ?? []) as any[]).map((l) => l.post_id) }, null, 24);
  const shown = `#${(h as any).display_tag || tag}`;
  const people = (h as any).unique_user_count ?? 0;
  meta.title = clampTitle(`${shown} — ${people} photographer${people === 1 ? "" : "s"}`, global.site_name || SITE_NAME_FALLBACK) + ` | ${SITE_NAME_FALLBACK}`;
  meta.description = clampDesc(`${shown} photography on ${SITE_NAME_FALLBACK}: ${(h as any).post_count} posts by ${people} photographer${people === 1 ? "" : "s"}.`);
  if (items[0]?.image) meta.ogImage = items[0].image;
  if (!items.length) meta.noindex = true; // nothing public to show
  meta.jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      url: meta.canonical,
      name: `${shown} on ${SITE_NAME_FALLBACK}`,
      about: { "@type": "Thing", name: shown },
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: items.length,
        itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, url: it.url, name: it.title })),
      },
    },
    breadcrumbs([[SITE_NAME_FALLBACK, `${SITE_URL()}/`], [shown, meta.canonical]]),
  ];
  meta.body = listBody("hashtag", `${shown} photography`,
    `${(h as any).post_count} posts by ${people} photographer${people === 1 ? "" : "s"} on ${SITE_NAME_FALLBACK}.`, items, SITE_URL());
  meta.source = "hashtag";
  return true;
}

/**
 * Premium Members (Owner 26 Nov 2026): /premium-members — the honour list, readable without JavaScript.
 * PLAIN READS ONLY (this endpoint is open and holds the service key, so it calls no database function). The
 * filters are the same as the app's public list (SQL 6000): Verified badge, never the admin account, never a
 * banned or suspended member, only public member photos — and a member who turned search off is left out.
 * If SQL 6000 is not applied yet, the reads of its new column / table fail and the page keeps the defaults.
 */
async function premiumItems(site: string): Promise<Array<{ url: string; name: string; line: string; image?: string }> | null> {
  const { data: badges, error } = await supabase.from("user_badges")
    .select("user_id, citation, assigned_at").eq("badge_type", "verified")
    .order("assigned_at", { ascending: false }).limit(60);
  if (error) return null;
  const ids = ((badges ?? []) as any[]).map((b) => b.user_id);
  if (!ids.length) return [];
  const [{ data: admins }, { data: profiles }, { data: featured }, moderated] = await Promise.all([
    supabase.from("user_roles").select("user_id").eq("role", "admin").in("user_id", ids),
    supabase.from("profiles").select("id, full_name, custom_url, bio, indexing_disabled").in("id", ids),
    supabase.from("premium_featured_posts").select("user_id, post_id").in("user_id", ids),
    moderatedIds(ids),
  ]);
  const hidden = new Set<string>([...((admins ?? []) as any[]).map((r) => r.user_id), ...moderated]);
  const byId = new Map<string, any>(((profiles ?? []) as any[]).map((p) => [p.id, p]));
  const marked = new Map<string, string>(((featured ?? []) as any[]).map((f) => [f.user_id, f.post_id]));
  const shown = ((badges ?? []) as any[]).filter((b) => {
    const p = byId.get(b.user_id);
    return p && !hidden.has(b.user_id) && p.indexing_disabled !== true;
  });
  return await Promise.all(shown.map(async (b) => {
    const p = byId.get(b.user_id);
    const photos = () => supabase.from("posts").select("image_url, image_urls, thumbnail_urls")
      .eq("user_id", b.user_id).eq("privacy", "public").eq("post_kind", "member");
    const mark = marked.get(b.user_id);
    let post: any = mark ? (await photos().eq("id", mark).maybeSingle()).data : null;
    if (!post) {
      post = (await photos().not("image_url", "is", null)
        .order("likes_count", { ascending: false }).limit(1).maybeSingle()).data;
    }
    const bioLine = String(p.bio ?? "").split("\n")[0].trim().slice(0, 140);
    return {
      url: p.custom_url ? `${site}/${p.custom_url}` : `${site}/profile/${b.user_id}`,
      name: String(p.full_name || p.custom_url || "Photographer"),
      line: String(b.citation ?? "").trim() || bioLine,
      image: post ? listImage(post) : undefined,
    };
  }));
}

async function resolvePremiumMembers(meta: Metadata) {
  const site = SITE_URL();
  const items = await premiumItems(site);
  if (!items) { meta.source = "premium-members-unavailable"; return; }
  const n = items.length;
  const heading = "Premium Members · Verified Photographers";
  const intro = `Honoured by our curators. Never requested. Never sold. ${n} photographer${n === 1 ? "" : "s"} chosen by the ${SITE_NAME_FALLBACK} curators for original work and good conduct. Nobody can apply for this tick, and nobody can buy it.`;
  meta.title = `${clampTitle("Premium Members · Verified Photographers", SITE_NAME_FALLBACK)} | ${SITE_NAME_FALLBACK}`;
  meta.description = clampDesc(intro);
  if (items[0]?.image) meta.ogImage = items[0].image;
  meta.jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      url: meta.canonical,
      name: `Premium Members on ${SITE_NAME_FALLBACK}`,
      description: intro,
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: n,
        itemListElement: items.map((it, i) => ({
          "@type": "ListItem",
          position: i + 1,
          item: {
            "@type": "Person",
            name: it.name,
            url: it.url,
            ...(it.image ? { image: it.image } : {}),
            ...(it.line ? { description: it.line } : {}),
            award: `Verified Photographer, honoured by the ${SITE_NAME_FALLBACK} curators`,
          },
        })),
      },
    },
    breadcrumbs([[SITE_NAME_FALLBACK, `${site}/`], ["Premium Members", meta.canonical]]),
  ];
  meta.body = listBody("premium-members", heading, intro,
    items.map((it) => ({ url: it.url, title: it.line ? `${it.name} — ${it.line}` : it.name, image: it.image })), site);
  meta.source = "premium-members";
}

/** AEO (Owner 2026-11-10): /help and /help/<slug> — no database, the one answer list. */
function resolveHelp(slug: string | undefined, meta: Metadata) {
  const site = SITE_URL();
  const one = slug ? answerBySlug(slug) : undefined;
  if (slug && !one) { meta.status = 404; meta.noindex = true; meta.source = "help-missing"; return; }
  const items = one ? [one] : ANSWERS;
  meta.title = `${clampTitle(one ? one.question : ANSWERS_TITLE, SITE_NAME_FALLBACK)} | ${SITE_NAME_FALLBACK}`;
  meta.description = clampDesc(one ? one.answer.join(" ") : ANSWERS_INTRO);
  const crumbs: Array<[string, string]> = [[SITE_NAME_FALLBACK, `${site}/`], [ANSWERS_TITLE, `${site}/help`]];
  if (one) crumbs.push([one.question, meta.canonical]);
  meta.jsonLd = [faqJsonLd(items, site), breadcrumbs(crumbs)];
  meta.body = one
    ? answersBody(one.question, "", [one], ANSWERS.filter((a) => a.slug !== one.slug), site)
    : answersBody(ANSWERS_TITLE, ANSWERS_INTRO, ANSWERS, [], site);
  meta.source = one ? "help-answer" : "help";
}

/**
 * S3 (item 22): the three list pages were empty for robots (Competitions had 80 letters: its title). Each now
 * lists its public items, the same ones the app lists. Title/description stay the Admin's seo_pages override.
 */
/** The /help answers a list page links to (on-page 7 Dec): [question, /help/slug], missing slugs dropped. */
function answerLinks(slugs: string[]): Array<[string, string]> {
  return slugs.map((s) => answerBySlug(s)).filter((a): a is NonNullable<typeof a> => !!a).map((a) => [a.question, `/help/${a.slug}`]);
}

/**
 * On-page 7 Dec: a list page's markup — CollectionPage naming its items (ItemList) + the breadcrumb, so search and
 * AI tools see what the page holds, not only its title.
 */
function collectionJsonLd(meta: Metadata, name: string, items: ReadableItem[]): object[] {
  const site = SITE_URL();
  return [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      url: meta.canonical,
      name: meta.title,
      description: meta.description,
      isPartOf: { "@type": "WebSite", name: SITE_NAME_FALLBACK, url: `${site}/` },
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: items.length,
        itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, url: it.url, name: it.title })),
      },
    },
    breadcrumbs([[SITE_NAME_FALLBACK, `${site}/`], [name, meta.canonical]]),
  ];
}

async function competitionItems(site: string, limit: number): Promise<ReadableItem[]> {
  const { data } = orThrow(await supabase.from("competitions").select("id, slug, title, category, ends_at")
    .in("status", PUBLIC_COMPETITION_STATUSES).order("starts_at", { ascending: false }).limit(limit));
  return (data ?? []).map((c: any) => ({ url: `${site}/competitions/${encodeURIComponent(c.slug || c.id)}`, title: c.category ? `${c.title} — ${c.category}` : c.title }));
}
async function journalItems(site: string, limit: number): Promise<ReadableItem[]> {
  const { data } = orThrow(await supabase.from("journal_articles").select("slug, title, excerpt")
    .eq("status", "published").order("published_at", { ascending: false }).limit(limit));
  return (data ?? []).map((a: any) => ({ url: `${site}/journal/${encodeURIComponent(a.slug)}`, title: a.excerpt ? `${a.title} — ${snippet(a.excerpt, 140)}` : a.title }));
}
async function courseItems(site: string, limit: number): Promise<ReadableItem[]> {
  const { data } = orThrow(await supabase.from("courses").select("slug, title, description")
    .eq("status", "published").order("created_at", { ascending: false }).limit(limit));
  return (data ?? []).map((c: any) => ({ url: `${site}/courses/${encodeURIComponent(c.slug)}`, title: c.description ? `${c.title} — ${snippet(plainText(c.description), 140)}` : c.title }));
}

/** The store pages, from the one official-pages list (no second copy of the addresses). */
const PLAY_URL = OFFICIAL_PROFILES.find((u) => u.includes("play.google.com")) ?? "";
const APP_STORE_URL = OFFICIAL_PROFILES.find((u) => u.includes("apps.apple.com")) ?? "";

const COMPETITION_ANSWERS = ["how-to-enter-a-photography-competition", "are-competitions-free", "what-do-winners-receive", "who-judges-the-competitions", "are-ai-generated-images-allowed", "how-to-verify-a-certificate"];
const COURSE_ANSWERS = ["photography-courses", "how-to-verify-a-certificate"];
const JOURNAL_ANSWERS = ["what-is-50mm-retina-world", "who-owns-the-photos"];

/**
 * Photo Marketplace step 3c (SQL 8020/8021). Read through the same mp_shop_* functions a visitor uses. This
 * client has no member, so the shop answers only when the switch is Everyone; a closed shop (MP-SHOP-001) is
 * "noindex", never a 404 — the pages exist for selected members. Only the WATERMARKED preview is ever named.
 */
const mpPreview = shopPreviewUrl;
// Two currencies (SQL 8030): ₹ in whole rupees, $ in cents — separate prices, either may be missing.
const mpMoney = (v: unknown, usd: boolean): string | null => {
  if (v == null) return null;
  const n = Number(v);
  if (!usd) return `₹${n.toLocaleString("en-IN")}`;
  return `$${(n / 100).toLocaleString("en-US", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
};
const mpFrom = (p: any) => [mpMoney(p.price_std, false), mpMoney(p.price_std_usd, true)].filter(Boolean).join(" · ");
const mpPriceText = (p: any) => [[p.price_std, p.price_ext, false], [p.price_std_usd, p.price_ext_usd, true]]
  .filter(([s, e]) => s != null && e != null)
  .map(([s, e, usd]) => `Standard licence ${mpMoney(s, usd as boolean)} · Extended licence ${mpMoney(e, usd as boolean)}.`)
  .join(" ");

async function resolveMarketplace(segments: string[], meta: Metadata, global: any) {
  const site = SITE_URL();
  meta.source = "marketplace";
  if (segments[1] === "sell" || segments[1] === "purchases" || segments[1] === "report") { meta.noindex = true; return; }
  const closed = () => { meta.noindex = true; meta.source = "marketplace-closed"; };
  // A closed shop is noindex (never 404); any other failed read throws → the caller keeps defaults (never 404).
  const read = async (fn: string, args: Record<string, unknown>): Promise<any[] | null> => {
    try { return await shopRead(fn, args); } catch (e) { if (e instanceof ShopReadError && e.closed) return null; throw e; }
  };
  const shopItems = (rows: any[]): ReadableItem[] => rows.map((p) => ({
    url: `${site}/marketplace/photo/${p.id}`, title: `${p.title} — from ${mpFrom(p)}`, image: mpPreview(p.preview_key) || undefined,
  }));

  // Admin → Marketplace → Google and AI (SQL 20261228_8160). No published words, or an older database: the words below.
  const seo = await shopRead<any>("mp_shop_page").then((r) => r[0]?.page?.seo ?? {}, () => ({}));
  if (seo.index === false) meta.noindex = true;
  if (seo.ai === false) meta.noai = true;

  if (segments.length === 1) {
    const rows = await read("mp_shop_photos", { _limit: 40 });
    if (!rows) return closed();
    const items = shopItems(rows);
    meta.title = applyTitleTemplate("Photo Marketplace — licences for photos", global);
    meta.description = clampDesc(`Buy a Standard or Extended licence for photos by ${SITE_NAME_FALLBACK} photographers. Every photo is checked by our team before it goes on sale.`);
    meta.body = listBody("marketplace", "Photo Marketplace",
      "Licences for photos by real photographers. You see a watermarked preview; the full photo is sent after payment.", items, site);
    if (seo.title) meta.title = plainText(seo.title, 120);
    if (seo.text) meta.description = clampDesc(plainText(seo.text, 320));
    const share = /^https:\/\//.test(String(seo.share ?? "")) ? String(seo.share) : mpPreview(seo.share);
    if (share) meta.ogImage = share;
    meta.jsonLd = collectionJsonLd(meta, "Photo Marketplace", items);
    return;
  }

  if (segments[1] === "photo" && segments[2] && segments.length === 3) {
    if (!/^[0-9a-f-]{36}$/i.test(segments[2])) return missing(meta, "marketplace-photo");
    const rows = await read("mp_shop_photo", { _id: segments[2] });
    if (!rows) return closed();
    const p = rows[0];
    if (!p) return missing(meta, "marketplace-photo");
    const img = mpPreview(p.preview_key);
    const by = p.seller_name || `a ${SITE_NAME_FALLBACK} photographer`;
    const prices = mpPriceText(p);
    const size = p.width && p.height ? `${p.width} × ${p.height} pixels, ${p.file_type}.` : "";
    meta.title = applyTitleTemplate(`${p.title} — photo licence`, global);
    meta.description = clampDesc(`${p.title} by ${by}. ${prices} ${plainText(p.description, 200)}`);
    if (img) meta.ogImage = img;
    meta.body = pageBody("marketplace-photo", p.title, [`Photo by ${by}.`, plainText(p.description, 2000), prices, size],
      [["More photos in the Photo Marketplace", "/marketplace"]], site);
    const page = `${site}/marketplace/photo/${p.id}`;
    meta.jsonLd = [{
      "@context": "https://schema.org",
      "@type": "ImageObject",
      name: p.title,
      ...(p.description ? { description: plainText(p.description, 500) } : {}),
      ...(img ? { contentUrl: img, thumbnailUrl: img } : {}),
      url: page,
      creator: { "@type": "Person", name: by },
      creditText: by,
      copyrightNotice: `© ${by}`,
      license: page,
      acquireLicensePage: page,
    }];
    meta.source = "marketplace-photo";
    return;
  }

  // collections (SQL 20261226_8120): all of them, or one by its address
  if (segments[1] === "collections" && segments.length <= 3) {
    const slug = segments[2] ?? null;
    if (slug && !/^[a-z0-9-]{1,80}$/.test(slug)) return missing(meta, "marketplace-collection");
    const list = await read("mp_shop_collections", { _slug: slug });
    if (!list) return closed();
    if (!slug) {
      const items: ReadableItem[] = list.map((c) => ({ url: `${site}/marketplace/collections/${c.slug}`, title: `${c.name} — ${c.photos} photos`, image: mpPreview(c.covers?.[0]) || undefined }));
      const intro = `Photos on one theme, chosen by the ${SITE_NAME_FALLBACK} team.`;
      meta.title = applyTitleTemplate("Photo collections", global);
      meta.description = clampDesc(`${intro} Licences on the ${SITE_NAME_FALLBACK} Photo Marketplace.`);
      meta.body = listBody("marketplace-collections", "Photo collections", intro, items, site);
      meta.jsonLd = collectionJsonLd(meta, "Photo collections", items);
      meta.source = "marketplace-collections";
      return;
    }
    const c = list[0];
    if (!c) return missing(meta, "marketplace-collection");
    const items = shopItems((await read("mp_shop_photos", { _collection: slug, _limit: 40 })) ?? []);
    const cover = mpPreview(c.covers?.[0]);
    meta.title = applyTitleTemplate(`${c.name} — photo collection`, global);
    meta.description = clampDesc(`${plainText(c.blurb, 200) || `${c.name}: a photo collection.`} Licences on the ${SITE_NAME_FALLBACK} Photo Marketplace.`);
    if (cover) meta.ogImage = cover;
    meta.body = listBody("marketplace-collection", c.name, plainText(c.blurb, 600), items, site);
    meta.jsonLd = collectionJsonLd(meta, c.name, items);
    meta.source = "marketplace-collection";
    return;
  }

  if (segments[1] === "by" && segments[2] && segments.length === 3) {
    const sellers = await read("mp_shop_seller", { _handle: segments[2] });
    if (!sellers) return closed();
    const seller = sellers[0];
    if (!seller) return missing(meta, "marketplace-seller");
    const items = shopItems((await read("mp_shop_photos", { _seller: seller.seller_id, _limit: 40 })) ?? []);
    const name = seller.seller_name || `A ${SITE_NAME_FALLBACK} photographer`;
    meta.title = applyTitleTemplate(`${name} — photos for licence`, global);
    meta.description = clampDesc(`Buy licences for ${seller.photo_count} photos by ${name} on the ${SITE_NAME_FALLBACK} Photo Marketplace. ${plainText(seller.bio, 200)}`);
    meta.body = listBody("marketplace-seller", `Photos by ${name}`, plainText(seller.bio, 600), items, site);
    meta.jsonLd = collectionJsonLd(meta, `Photos by ${name}`, items);
    meta.source = "marketplace-seller";
  }
}

async function listCompetitions(meta: Metadata) {
  const site = SITE_URL();
  const items = await competitionItems(site, 40);
  meta.body = listBody("competitions", "Photography competitions",
    `Photo competitions on ${SITE_NAME_FALLBACK}: enter, get judged by curators and win.`, items, site, answerLinks(COMPETITION_ANSWERS));
  meta.jsonLd = collectionJsonLd(meta, "Competitions", items);
}
async function listJournal(meta: Metadata) {
  const site = SITE_URL();
  const items = await journalItems(site, 40);
  meta.body = listBody("journal", "The 50mm Retina World Journal", "Articles on photography: craft, stories and ethics.", items, site, answerLinks(JOURNAL_ANSWERS));
  meta.jsonLd = collectionJsonLd(meta, "Journal", items);
}
async function listCourses(meta: Metadata) {
  const site = SITE_URL();
  const items = await courseItems(site, 40);
  meta.body = listBody("courses", "Photography courses", `Learn photography with courses on ${SITE_NAME_FALLBACK}.`, items, site, answerLinks(COURSE_ANSWERS));
  meta.jsonLd = collectionJsonLd(meta, "Courses", items);
}

/**
 * On-page 7 Dec: the home page for robots that do not run JavaScript (every AI answer tool). Was its title and
 * description only. Now: the positioning line, the Owner-approved "what is" and "Indian app" answers, what is on
 * now (competitions, articles, courses), every question answered, and the two app stores. Plus WebSite markup so
 * search engines read the site's own name.
 */
async function resolveHome(meta: Metadata) {
  const site = SITE_URL();
  const [comps, articles, courses] = await Promise.all([competitionItems(site, 8), journalItems(site, 6), courseItems(site, 6)]);
  const what = answerBySlug("what-is-50mm-retina-world");
  const indian = answerBySlug("is-50mm-retina-world-an-indian-app");
  const sections: HomeSection[] = [
    { heading: what?.question ?? "What is 50mm Retina World?", paras: what?.answer ?? [], links: what?.links },
    { heading: indian?.question ?? "Is 50mm Retina World an Indian app?", paras: indian?.answer ?? [] },
    { heading: "Photography competitions", items: comps, links: [["All competitions", "/competitions"], ["Winners", "/winners"]] },
    { heading: "From the Journal", items: articles, links: [["The Journal", "/journal"]] },
    { heading: "Photography courses", items: courses, links: [["All courses", "/courses"]] },
    { heading: ANSWERS_TITLE, links: ANSWERS.map((a) => [a.question, `/help/${a.slug}`] as [string, string]) },
    { heading: "Get the app", links: [["Google Play", PLAY_URL], ["App Store", APP_STORE_URL]] },
  ];
  meta.body = homeBody(SITE_NAME_FALLBACK, ORG_DESCRIPTION, sections, site);
  meta.jsonLd = [...(meta.jsonLd ?? []), {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME_FALLBACK,
    url: `${site}/`,
    description: ORG_DESCRIPTION,
    inLanguage: "en",
    publisher: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: `${site}/` },
  }];
}

/**
 * Magazine (plan v3.3, PR-E). PLAIN READS ONLY, like every resolver here: this endpoint is open and holds the
 * service key, so the filters below ARE the protection. A robot is shown an issue only when it is published AND
 * the `magazine` switch is Everyone (the same rule as public.magazine_open() for a signed-out visitor).
 *  - an address that names no published issue → 404 (a draft or trashed issue is "not found" too);
 *  - switch not Everyone → the page is kept out of search (noindex) and nothing of the issue is shown;
 *  - no rating in the markup, ever (Owner 1 Dec: the rating is the editors' figure, shown like Courses).
 */
const MAGAZINE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAGAZINE_NAME = `${SITE_NAME_FALLBACK} Magazine`;

async function magazineForEveryone(): Promise<boolean> {
  const { data } = orThrow(await supabase.from("feature_access").select("mode").eq("feature", "magazine").maybeSingle());
  return (data as any)?.mode === "everyone";
}
/** A published picture's public address. Only live `magazine/` keys — never a Trash copy. */
function magazineImage(key: unknown): string | undefined {
  if (typeof key !== "string" || !key.startsWith("magazine/") || key.includes("..")) return undefined;
  try { return `https://${cdnHost()}/${key}`; } catch { return undefined; } // no CDN_HOST: page without a picture, never broken
}
function issueName(i: { title: string; issue_label?: string | null; issue_number?: number | null }): string {
  const label = String(i.issue_label ?? "").trim() || (i.issue_number ? `Issue ${i.issue_number}` : "");
  return label ? `${i.title} — ${label}` : i.title;
}
function magazinePeriodical(site: string): object {
  return { "@type": "Periodical", name: MAGAZINE_NAME, url: `${site}/magazine`,
    publisher: { "@type": "Organization", name: SITE_NAME_FALLBACK, url: site } };
}

async function resolveMagazineIssue(slug: string, reader: boolean, meta: Metadata, global: any) {
  if (!MAGAZINE_SLUG.test(slug) || slug.length < 3 || slug.length > 80) return missing(meta, "magazine");
  const { data } = orThrow(await supabase.from("magazine_issues")
    .select("id, slug, issue_number, issue_label, title, subtitle, description, cover_key, live_version, page_count, contents, seo_title, seo_description, first_published_at, published_at, updated_at")
    .eq("slug", slug).eq("status", "published").maybeSingle());
  if (!data) return missing(meta, "magazine");
  const site = SITE_URL();
  const issueUrl = `${site}/magazine/${data.slug}`;
  // The reader shows the same issue: one address for search, the issue page.
  meta.canonical = issueUrl;
  if (!(await magazineForEveryone())) {
    meta.noindex = true;
    meta.source = "magazine-not-public";
    return true;
  }
  const { data: pages } = await supabase.from("magazine_pages").select("page_no, key_m, text, description")
    .eq("issue_id", data.id).eq("version_id", data.live_version).order("page_no").limit(12); // ≤3,000 letters used; keep the read small
  const first = ((pages ?? []) as any[])[0];
  const image = magazineImage(data.cover_key) ?? magazineImage(first?.key_m);
  const name = issueName(data);
  const contents = (Array.isArray(data.contents) ? data.contents : []) as Array<{ page?: number; title?: string; photographer?: string }>;
  const contentLines = contents.filter((c) => c?.title).map((c) =>
    `Page ${c.page}: ${plainText(c.title, 160)}${c.photographer ? ` — photographs by ${plainText(c.photographer, 80)}` : ""}.`);
  let budget = 3000;
  const pageText: string[] = [];
  for (const p of (pages ?? []) as any[]) {
    const t = plainText(p.text || p.description, budget);
    if (!t) continue;
    pageText.push(t);
    budget -= t.length;
    if (budget < 80) break;
  }
  const when = data.first_published_at ? String(data.first_published_at).slice(0, 10) : "";
  const intro = [data.subtitle, data.description].map((s) => plainText(s, 1500)).filter(Boolean).join(" ");

  meta.title = data.seo_title?.trim() ? data.seo_title.trim() : applyTitleTemplate(name, global);
  meta.description = clampDesc(data.seo_description?.trim() || intro || `${name} — ${MAGAZINE_NAME}, read online free.`);
  if (image) meta.ogImage = image;
  meta.ogType = "article";
  meta.body = pageBody("magazine", name, [
    intro,
    [when && `Published ${when}.`, data.page_count && `${data.page_count} pages.`].filter(Boolean).join(" "),
    contentLines.length ? `Contents: ${contentLines.join(" ")}` : "",
    ...pageText,
  ], [["Read this issue", `/magazine/${data.slug}/read`], ["All issues", "/magazine"]], site);
  meta.jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "PublicationIssue",
      name,
      url: issueUrl,
      ...(data.issue_number ? { issueNumber: String(data.issue_number) } : {}),
      ...(intro ? { description: plainText(intro, 500) } : {}),
      ...(image ? { image } : {}),
      ...(data.first_published_at ? { datePublished: data.first_published_at } : {}),
      ...(data.updated_at ? { dateModified: data.updated_at } : {}),
      ...(data.page_count ? { numberOfPages: data.page_count } : {}),
      isAccessibleForFree: true,
      inLanguage: "en",
      isPartOf: magazinePeriodical(site),
      ...(contentLines.length ? { hasPart: contents.filter((c) => c?.title).map((c) => ({
        "@type": "Article", headline: plainText(c.title, 160), pageStart: String(c.page),
        ...(c.photographer ? { author: { "@type": "Person", name: plainText(c.photographer, 80) } } : {}),
      })) } : {}),
    },
    breadcrumbs([[SITE_NAME_FALLBACK, `${site}/`], ["Magazine", `${site}/magazine`], [name, issueUrl]]),
  ];
  meta.source = reader ? "magazine-reader" : "magazine-issue";
  return true;
}

async function listMagazine(meta: Metadata, global: any) {
  if (!(await magazineForEveryone())) { meta.noindex = true; meta.source = "magazine-not-public"; return; }
  const site = SITE_URL();
  const { data } = orThrow(await supabase.from("magazine_issues")
    .select("slug, issue_number, issue_label, title, subtitle, cover_key, first_published_at")
    .eq("status", "published").order("first_published_at", { ascending: false }).limit(40));
  const items = ((data ?? []) as any[]).map((i) => ({
    url: `${site}/magazine/${encodeURIComponent(i.slug)}`,
    title: i.subtitle ? `${issueName(i)} — ${snippet(plainText(i.subtitle), 140)}` : issueName(i),
    image: magazineImage(i.cover_key),
    name: issueName(i),
  }));
  const intro = `${MAGAZINE_NAME}: photography stories and portfolios, read online free, page by page.`;
  // An Admin SEO-screen entry for /magazine (seo_pages) stays final, as on every list page.
  if (meta.source !== "seo_pages-override") {
    meta.title = applyTitleTemplate("Magazine", global);
    meta.description = clampDesc(intro);
    if (items[0]?.image) meta.ogImage = items[0].image;
  }
  meta.jsonLd = [
    { "@context": "https://schema.org", ...magazinePeriodical(site), description: intro, isAccessibleForFree: true,
      ...(items.length ? { hasPart: items.map((it) => ({ "@type": "PublicationIssue", name: it.name, url: it.url, ...(it.image ? { image: it.image } : {}) })) } : {}) },
    breadcrumbs([[SITE_NAME_FALLBACK, `${site}/`], ["Magazine", `${site}/magazine`]]),
  ];
  meta.body = listBody("magazine", MAGAZINE_NAME, intro, items.map(({ url, title, image }) => ({ url, title, image })), site);
  meta.source = "magazine";
}

// --------- Main router ---------

async function resolve(path: string): Promise<Metadata> {
  const { global, pages, schemas } = await loadGlobals();
  const meta = baseMeta(path, global);

  // 1) Per-path override from site_settings.seo_pages
  // Admin-saved override titles in seo_pages are already final — do NOT re-apply title_template.
  const override = pages.find((p: any) => p.path === path);
  if (override) {
    if (override.title) meta.title = fillYear(override.title);
    if (override.description) meta.description = clampDesc(fillYear(override.description));
    if (override.og_image) meta.ogImage = override.og_image;
    if (override.noindex) meta.noindex = true;
    meta.source = "seo_pages-override";
  }

  // Strip query/hash, normalize trailing slash (except root)
  const clean = path.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";

  // S6: a public app page without an admin override says its own title, never the site default.
  const fixed = STATIC_PAGES[clean];
  if (fixed) {
    if (!override) {
      meta.title = fixed.title;
      meta.description = clampDesc(fixed.description);
      meta.source = "static-page";
    }
    if (fixed.canonical) meta.canonical = buildCanonical(fixed.canonical);
    if (fixed.noindex) meta.noindex = true; // on-page 8 Dec: /login, same flag the sitemap reads
  }
  // Decoded (item 22): the sitemap's /featured-artist/Mukti%20Bhavan… must find the row whose slug has spaces.
  const segments = clean.split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });

  // 2) Dynamic route resolvers
  try {
    if (clean === "/") {
      await resolveHome(meta); // on-page 7 Dec: a readable home for robots
    } else if (segments[0] === "competitions" && segments[1]) {
      await resolveCompetition(segments[1], meta, global);
    } else if (segments[0] === "journal" && segments[1]) {
      await resolveJournal(segments[1], meta, global);
    } else if (segments[0] === "courses" && segments[1]) {
      await resolveCourse(segments[1], meta, global);
    } else if (segments[0] === "featured-artist" && segments[1]) {
      await resolveFeaturedArtist(segments[1], meta, global);
    } else if (segments[0] === "page" && segments[1]) {
      await resolveManagedPage(segments[1], meta, global);
    } else if ((segments[0] === "post" || segments[0] === "posts") && segments[1]) {
      await resolvePost(segments[1], meta, global);
    } else if (segments[0] === "hashtag" && segments[1] && segments.length === 2) {
      await resolveHashtag(segments[1], meta, global); // B: hashtag pages readable
    } else if (segments[0] === "marketplace") {
      await resolveMarketplace(segments, meta, global); // Photo Marketplace (SQL 8020/8021)
    } else if (segments[0] === "magazine" && segments.length === 1) {
      await listMagazine(meta, global); // Magazine library (plan v3.3)
    } else if (segments[0] === "magazine" && (segments.length === 2 || (segments.length === 3 && segments[2] === "read"))) {
      await resolveMagazineIssue(segments[1], segments.length === 3, meta, global); // issue page / book reader
    } else if (segments[0] === "premium-members" && segments.length === 1) {
      await resolvePremiumMembers(meta); // Premium Members honour list (SQL 6000)
    } else if (segments[0] === "help" && segments.length <= 2) {
      resolveHelp(segments[1], meta); // AEO answer pages
    } else if (segments.length === 3 && segments[1] === "post" && segments[2]) {
      // A3 (Owner 7 Nov): /<handle>/post/<id>, the long form of every post address.
      await resolvePost(segments[2], meta, global);
    } else if (segments[0] === "profile" && segments[1] && segments.length === 2) {
      // /profile/:id — a real member is forwarded to their name by functions/profile/[id].ts before this runs;
      // what reaches here is a member without a name (kept, noindex: the name address is the page) or no member.
      meta.source = "profile-id-fallback";
      meta.noindex = true;
      if (!/^[0-9a-f-]{36}$/i.test(segments[1])) missing(meta, "profile-id");
      else if (!orThrow(await supabase.from("profiles").select("id").eq("id", segments[1]).maybeSingle()).data) missing(meta, "profile-id");
    } else if (segments[0] === "competitions" && segments.length === 1) {
      await listCompetitions(meta);
    } else if (segments[0] === "journal" && segments.length === 1) {
      await listJournal(meta);
    } else if (segments[0] === "courses" && segments.length === 1) {
      await listCourses(meta);
    } else if (segments.length === 1 && !isAppPage(segments[0])) {
      // Single-segment path that is not an app page: a member's name (S2: no member → 404)
      await resolveProfile(segments[0], meta, global);
    }
    // S2: an address no app page can show at all (/a/b/c that matches no route) is "not found".
    if (!meta.status && !isAppRoute(segments)) missing(meta, "route");
  } catch (e) {
    console.error("[seo-route-metadata] resolver error:", (e as Error).message);
    // keep meta as-is (defaults or override) — a failed read is never a 404
  }

  // S3 (item 22): no indexable page is empty for a robot — at least its own title, description and the site's
  // main sections, in plain words.
  // On-page 8 Dec: a fixed app page (Winners, Discover, Sign up …) also links the answers it is about.
  if (!meta.body && !meta.status && !meta.noindex) {
    meta.body = pageBody("page", meta.title, [meta.description], answerLinks([...(fixed?.answers ?? [])]), SITE_URL());
  }

  // 3) Global JSON-LD schemas (only on default/home routes — like the SPA does)
  if (clean === "/" || meta.source === "default" || meta.source === "seo_pages-override") {
    const extras = siteSchemas(schemas);
    if (extras.length) meta.jsonLd = [...meta.jsonLd, ...extras];
  }

  return meta;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const url = new URL(req.url);

  // Health check
  if (url.searchParams.get("health") === "1") {
    return new Response(
      JSON.stringify({ ok: true, function: "seo-route-metadata", time: new Date().toISOString() }),
      { headers: corsHeaders }
    );
  }

  // Accept ?path=/competitions/foo OR POST { path }
  let path = url.searchParams.get("path") || "/";
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (typeof body?.path === "string") path = body.path;
    } catch { /* ignore */ }
  }

  // Hard 5s budget
  const budget = new Promise<Metadata>((_, reject) =>
    setTimeout(() => reject(new Error("metadata-timeout")), 5000)
  );

  try {
    const meta = await Promise.race([resolve(path), budget]);
    return new Response(JSON.stringify(meta), {
      headers: {
        ...corsHeaders,
        // CDN-cache for 5 min, browser 1 min, allow stale for a day
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=86400",
      },
    });
  } catch (e) {
    console.error("[seo-route-metadata] fatal:", (e as Error).message);
    // Always return SOMETHING so the Worker never breaks the page
    const fallback: Metadata = {
      title: DEFAULT_TITLE,
      description: DEFAULT_DESC,
      ogImage: "",
      ogType: "website",
      canonical: buildCanonical(path),
      noindex: false,
      jsonLd: [],
      source: "fallback-error",
    };
    return new Response(JSON.stringify(fallback), {
      headers: { ...corsHeaders, "Cache-Control": "no-store" },
      status: 200, // never fail the Worker
    });
  }
});
