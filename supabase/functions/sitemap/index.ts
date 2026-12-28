import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { canonicalOrigin, cdnHost } from "../_shared/laneConfig.ts"; // one address (A2); Magazine covers' host
import { shopPreviewUrl, shopRead, ShopReadError } from "../_shared/marketShop.ts"; // Photo Marketplace, read as a visitor
import { postPath } from "../_shared/postPath.ts"; // A3: one post-address rule
import { ANSWERS } from "../_shared/answers.ts"; // AEO: one answer list
import { moderatedSet } from "../_shared/moderated.ts"; // B: the head's own "not offered to search" rule
import { hideThinProfiles, profileIsThin, staticPageIndexable } from "../_shared/staticPages.ts"; // S7: the page's own "nothing on it yet" rule + admin switch
// Call-time, not module load: a module-level throw would kill the whole function
// before it can report why.
const SITE_URL = () => canonicalOrigin();

const corsHeaders = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=3600",
  "Access-Control-Allow-Origin": "*",
};

// Static routes with their priorities and change frequencies
const staticRoutes = [
  { path: "/", priority: "1.0", changefreq: "daily" },
  { path: "/competitions", priority: "0.9", changefreq: "daily" },
  { path: "/courses", priority: "0.9", changefreq: "weekly" },
  { path: "/journal", priority: "0.8", changefreq: "daily" },
  { path: "/winners", priority: "0.7", changefreq: "weekly" },
  { path: "/discover", priority: "0.7", changefreq: "daily" },
  // Premium Members (Owner 26 Nov 2026): the public honour list (SQL 6000 get_premium_members).
  { path: "/premium-members", priority: "0.8", changefreq: "weekly" },
  { path: "/feed", priority: "0.6", changefreq: "daily" },
  { path: "/certificates", priority: "0.5", changefreq: "monthly" },
  { path: "/signup", priority: "0.5", changefreq: "monthly" },
  { path: "/login", priority: "0.4", changefreq: "monthly" },
  { path: "/help-support", priority: "0.4", changefreq: "monthly" },
  { path: "/cookie-policy", priority: "0.3", changefreq: "monthly" },
  { path: "/verify", priority: "0.3", changefreq: "monthly" },
  // S6: the one address of Terms of Use & Community Guidelines (/community-guidelines names it as canonical).
  { path: "/terms-of-use", priority: "0.3", changefreq: "monthly" },
  // AEO (Owner 2026-11-10): the answer pages, from the one answer list.
  { path: "/help", priority: "0.6", changefreq: "monthly" },
  ...ANSWERS.map((a) => ({ path: `/help/${a.slug}`, priority: "0.5", changefreq: "monthly" })),
];

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Google takes only a full, encoded address. A relative one is not a photograph (members without a photo carry the
// site's drawn fallback, "/avatars/fallback/m4.svg" — Search Console 26 Nov 2026: 89 "Invalid URL"), so that page
// is listed without a picture. Spaces in a stored slug or file name are percent-encoded; "%xx" already there stays.
function urlEntry(loc: string, lastmod?: string, changefreq?: string, priority?: string, image?: string): string {
  const enc = (u: string) => u.replace(/\s/g, "%20");
  let entry = `  <url>\n    <loc>${escapeXml(enc(loc))}</loc>\n`;
  if (lastmod) entry += `    <lastmod>${lastmod}</lastmod>\n`;
  if (changefreq) entry += `    <changefreq>${changefreq}</changefreq>\n`;
  if (priority) entry += `    <priority>${priority}</priority>\n`;
  if (image && /^https?:\/\//i.test(image)) entry += `    <image:image>\n      <image:loc>${escapeXml(enc(image))}</image:loc>\n    </image:image>\n`;
  entry += `  </url>\n`;
  return entry;
}

// SOW §6 Loop C — sitemaps.org limit is 50,000 URLs per file.
// Cap each dynamic section so we never silently exceed the limit.
const HARD_CAP_PER_SECTION = 8000;

Deno.serve(async () => {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    const today = new Date().toISOString().split("T")[0];

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
    xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n`;
    xml += `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n`;

    // 1. Static routes
    // On-page 8 Dec: a page marked noindex (the sign-in form) is not offered here either — same flag as the page.
    for (const route of staticRoutes.filter((r) => staticPageIndexable(r.path))) {
      xml += urlEntry(`${SITE_URL()}${route.path}`, today, route.changefreq, route.priority);
    }

    // 2. Competitions
    const { data: competitions } = await supabase
      .from("competitions")
      .select("id, updated_at, cover_image_url, title")
      // Public-facing competition statuses. 'completed' was never a valid status
      // (check constraint uses result/closed/etc), so the old filter dropped
      // finished + open-for-submission competitions from the sitemap.
      .in("status", ["upcoming", "open", "submission_open", "judging", "result", "closed"])
      .limit(HARD_CAP_PER_SECTION); // BUG-096: cap all sections, not just profiles/posts

    if (competitions) {
      for (const c of competitions) {
        xml += urlEntry(
          `${SITE_URL()}/competitions/${c.id}`,
          c.updated_at?.split("T")[0],
          "weekly",
          "0.7",
          c.cover_image_url || undefined
        );
      }
    }

    // 3. Journal articles
    const { data: articles } = await supabase
      .from("journal_articles")
      .select("slug, updated_at, cover_image_url")
      .eq("status", "published")
      .limit(HARD_CAP_PER_SECTION); // BUG-096

    if (articles) {
      for (const a of articles) {
        xml += urlEntry(
          `${SITE_URL()}/journal/${a.slug}`,
          a.updated_at?.split("T")[0],
          "monthly",
          "0.6",
          a.cover_image_url || undefined
        );
      }
    }

    // 4. Courses
    const { data: courses } = await supabase
      .from("courses")
      .select("slug, updated_at, cover_image_url")
      .eq("status", "published")
      .limit(HARD_CAP_PER_SECTION); // BUG-096

    if (courses) {
      for (const c of courses) {
        xml += urlEntry(
          `${SITE_URL()}/courses/${c.slug}`,
          c.updated_at?.split("T")[0],
          "monthly",
          "0.7",
          c.cover_image_url || undefined
        );
      }
    }

    // 4b. Magazine (plan v3.3, PR-E): offered to search ONLY while the `magazine` switch is Everyone — the same
    // rule seo-route-metadata uses (noindex otherwise). Published issues only; a draft or trashed one never.
    const { data: magSwitch } = await supabase
      .from("feature_access").select("mode").eq("feature", "magazine").maybeSingle();
    if ((magSwitch as any)?.mode === "everyone") {
      xml += urlEntry(`${SITE_URL()}/magazine`, undefined, "weekly", "0.8");
      const { data: issues } = await supabase
        .from("magazine_issues")
        .select("slug, updated_at, cover_key")
        .eq("status", "published")
        .limit(HARD_CAP_PER_SECTION); // BUG-096
      for (const m of (issues ?? []) as any[]) {
        const cover = typeof m.cover_key === "string" && m.cover_key.startsWith("magazine/") ? m.cover_key : null;
        let image: string | undefined;
        try { image = cover ? `https://${cdnHost()}/${cover}` : undefined; } catch { image = undefined; }
        xml += urlEntry(`${SITE_URL()}/magazine/${m.slug}`, m.updated_at?.split("T")[0], "monthly", "0.7", image);
      }
    }

    // 5. Featured artists
    const { data: artists } = await supabase
      .from("featured_artists")
      .select("slug, updated_at, cover_image_url")
      .eq("is_active", true)
      .limit(HARD_CAP_PER_SECTION); // BUG-096

    if (artists) {
      for (const a of artists) {
        xml += urlEntry(
          `${SITE_URL()}/featured-artist/${a.slug}`,
          a.updated_at?.split("T")[0],
          "monthly",
          "0.6",
          a.cover_image_url || undefined
        );
      }
    }

    // 6. Managed pages
    const { data: pagesData } = await supabase
      .from("site_settings")
      .select("value")
      .eq("key", "managed_pages")
      .maybeSingle();

    if (pagesData?.value && Array.isArray(pagesData.value)) {
      for (const p of pagesData.value as any[]) {
        if (p.is_published && !p.noindex) {
          xml += urlEntry(
            `${SITE_URL()}/page/${p.slug}`,
            undefined,
            "monthly",
            "0.4"
          );
        }
      }
    }

    // B: a banned or suspended member's profile and posts are noindex on the page
    // (seo-route-metadata), so the sitemap must not offer them either — same rule, one place.
    const moderated = await moderatedSet(supabase);

    // 7. Public profiles — SOW §5.3: filter out indexing_disabled = true
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, custom_url, updated_at, avatar_url, bio")
      .eq("indexing_disabled", false)
      .not("custom_url", "is", null)
      .limit(HARD_CAP_PER_SECTION);

    // S7: who has a public photo or a curators' honour — a member page with neither and no bio is noindex.
    // If either read fails, the set is unknown and no member is left out (a failed read never hides a page).
    // The Admin → SEO switch "Show empty member pages to Google" (seo_global.index_empty_profiles) turns the rule off.
    const seoGlobalRead = await supabase.from("site_settings").select("value").eq("key", "seo_global").maybeSingle();
    const hideThin = !seoGlobalRead.error && hideThinProfiles(seoGlobalRead.data?.value ?? null);
    // Read in pages of 1,000 (the API's row cap), so no author is missed however many photos there are.
    const withPhoto = new Set<string>();
    let photoReadOk = hideThin;
    for (let from = 0; hideThin && from < HARD_CAP_PER_SECTION * 10; from += 1000) {
      const { data, error } = await supabase.from("posts").select("user_id")
        .eq("privacy", "public").eq("indexing_disabled", false)
        .order("id").range(from, from + 999);
      if (error) { photoReadOk = false; break; }
      for (const r of (data ?? []) as any[]) withPhoto.add(r.user_id);
      if (!data || data.length < 1000) break;
    }
    const honourRead = hideThin
      ? await supabase.from("user_badges").select("user_id").eq("badge_type", "verified")
      : { data: [], error: null };
    const thinKnown = hideThin && photoReadOk && !honourRead.error;
    const honoured = new Set(((honourRead.data ?? []) as any[]).map((r) => r.user_id));

    if (profiles) {
      for (const p of profiles as any[]) {
        if (!p.custom_url || moderated.has(p.id)) continue;
        if (thinKnown && profileIsThin({ bio: p.bio, publicPhotos: withPhoto.has(p.id) ? 1 : 0, honoured: honoured.has(p.id) })) continue;
        xml += urlEntry(
          `${SITE_URL()}/${p.custom_url}`,
          p.updated_at?.split("T")[0],
          "weekly",
          "0.5",
          p.avatar_url || undefined
        );
      }
    }

    // 8. Public posts — SOW §5.3: only privacy=public AND indexing_disabled=false
    const { data: posts } = await supabase
      .from("posts")
      .select("id, created_at, image_url, user_id")
      .eq("privacy", "public")
      .eq("indexing_disabled", false)
      .order("created_at", { ascending: false })
      .limit(HARD_CAP_PER_SECTION);

    if (posts) {
      // A3: each post under its author's handle — one profiles read for all.
      const authorIds = [...new Set((posts as any[]).map((p) => p.user_id).filter(Boolean))];
      const handles = new Map<string, string | null>();
      if (authorIds.length) {
        const { data: authors } = await supabase.from("profiles").select("id, custom_url").in("id", authorIds);
        for (const a of (authors ?? []) as any[]) handles.set(a.id, a.custom_url ?? null);
      }
      for (const p of posts as any[]) {
        if (moderated.has(p.user_id)) continue;
        xml += urlEntry(
          `${SITE_URL()}${postPath(p.id, handles.get(p.user_id) ?? null)}`,
          p.created_at?.split("T")[0],
          "monthly",
          "0.4",
          p.image_url || undefined
        );
      }
    }

    // 9. Hashtag pages (H4) — tags with at least one PUBLIC post (hashtags counts are
    // public-only, kept by recount_hashtags), most photographers first. The address
    // is the same one RichContentRenderer links (encoded, every language).
    const { data: tags } = await supabase
      .from("hashtags")
      .select("tag, last_used_at, unique_user_count, post_count")
      .gt("post_count", 0)
      .order("unique_user_count", { ascending: false })
      .order("post_count", { ascending: false })
      .limit(HARD_CAP_PER_SECTION);

    if (tags) {
      for (const t of tags as any[]) {
        xml += urlEntry(
          `${SITE_URL()}/hashtag/${encodeURIComponent(t.tag)}`,
          t.last_used_at?.split("T")[0],
          "daily",
          "0.5"
        );
      }
    }

    // 10. Photo Marketplace (SQL 8020): the shop, each photo on sale, each photographer's shop. Read AS A VISITOR
    // (_shared/marketShop.ts, publishable key — not the service key): it answers only when the switch is Everyone,
    // so a shop open to selected members only (MP-SHOP-001) adds nothing. Only the watermarked preview is named.
    try {
      // Admin → Marketplace → Google and AI: "Google search" off = no shop address in the sitemap either
      const seo = await shopRead<any>("mp_shop_page").then((r) => r[0]?.page?.seo, () => null);
      if (seo?.index === false) throw new ShopReadError("switched off for search engines", true);
      let page = await shopRead<any>("mp_shop_photos", { _limit: 60, _offset: 0 });
      xml += urlEntry(`${SITE_URL()}/marketplace`, today, "daily", "0.7");
      const sellers = new Map<string, string>();
      for (let off = 0, n = 0; page.length && n < HARD_CAP_PER_SECTION; ) {
        for (const p of page) {
          xml += urlEntry(`${SITE_URL()}/marketplace/photo/${p.id}`, p.listed_at?.split("T")[0], "weekly", "0.6", shopPreviewUrl(p.preview_key) || undefined);
          sellers.set(p.seller_handle || p.seller_id, p.listed_at?.split("T")[0] ?? today);
          n++;
        }
        off += page.length;
        if (page.length < 60 || off >= 5000) break;
        page = await shopRead<any>("mp_shop_photos", { _limit: 60, _offset: off }).catch(() => []);
      }
      for (const [h, last] of sellers) {
        xml += urlEntry(`${SITE_URL()}/marketplace/by/${encodeURIComponent(h)}`, last, "weekly", "0.5");
      }
      const colls = await shopRead<any>("mp_shop_collections").catch(() => []);   // SQL 20261226_8120
      if (colls.length) xml += urlEntry(`${SITE_URL()}/marketplace/collections`, today, "weekly", "0.6");
      for (const c of colls) xml += urlEntry(`${SITE_URL()}/marketplace/collections/${c.slug}`, today, "weekly", "0.6", shopPreviewUrl(c.covers?.[0]) || undefined);
    } catch (e) {
      if (!(e instanceof ShopReadError && e.closed)) console.error("[sitemap] marketplace read failed:", (e as Error).message);
    }

    xml += `</urlset>`;

    return new Response(xml, { headers: corsHeaders });
  } catch (error) {
    console.error("Sitemap generation error:", error);
    return new Response("Internal Server Error", { status: 500 });
  }
});
