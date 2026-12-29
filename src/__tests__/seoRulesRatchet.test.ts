/**
 * THE SEO RULES, ENFORCED (docs/SEO_RULES.md; Owner bug list item 22, 29 Nov 2026: "No structural document —
 * no development guide book — no TOP graded proved process"). Each rule in the guide has a test here; a change
 * that breaks one fails CI, so it cannot reach the website.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_ROUTES, isAppPage, isAppRoute } from "../../supabase/functions/_shared/appRoutes";
import { STATIC_PAGES, hideThinProfiles, profileIsThin, staticPageIndexable } from "../../supabase/functions/_shared/staticPages";
import { ANSWERS } from "../../supabase/functions/_shared/answers";
import { pageBody, SITE_SECTIONS } from "../../supabase/functions/seo-route-metadata/readable";
import { onRequest } from "../../functions/_middleware";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const SITE = "https://www.50mmretina.com";
const parts = (p: string) => p.split("/").filter(Boolean);

describe("S2 — the one list of real addresses matches the app", () => {
  it("every <Route path> in App.tsx is in APP_ROUTES, and nothing extra", () => {
    const app = [...read("src/App.tsx").matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== "*");
    expect([...new Set(app)].sort()).toEqual([...APP_ROUTES].sort());
  });

  it("app pages are never read as member names; anything else of one part is a member page", () => {
    for (const p of ["feed", "admin", "messages", "login", "premium-members", "help", "profile", "competitions"]) expect(isAppPage(p)).toBe(true);
    for (const p of ["neil.basu", "no.such.member", "about"]) expect(isAppPage(p)).toBe(false);
  });

  it("addresses no page can show are not app routes", () => {
    expect(isAppRoute([])).toBe(true);
    expect(isAppRoute(parts("/neil.basu/post/1"))).toBe(true);
    expect(isAppRoute(parts("/admin/users/x"))).toBe(true);
    expect(isAppRoute(parts("/hashtag/a/b"))).toBe(false);
    expect(isAppRoute(parts("/x/y/z/w"))).toBe(false);
  });
});

describe("S2 — a missing page answers 404, a failed read never does", () => {
  const src = read("supabase/functions/seo-route-metadata/index.ts");
  it("no resolver answers a missing row with a bare 'return false' (that was the Soft 404)", () => {
    expect(src).not.toMatch(/if \(!data\) return false;/);
    expect(src).not.toMatch(/if \(!page\) return false;/);
    for (const what of ["competition", "journal", "course", "featured-artist", "managed-page", "profile", "route"]) {
      expect(src).toContain(`missing(meta, "${what}")`);
    }
  });
  it("every lookup that can decide 404 throws on a database error instead (orThrow)", () => {
    const lookups = src.match(/orThrow\(await supabase/g) ?? [];
    expect(lookups.length).toBeGreaterThanOrEqual(10);
  });
  it("address parts are decoded before lookup (/featured-artist/Mukti%20Bhavan…)", () => {
    expect(src).toMatch(/decodeURIComponent\(s\)/);
  });
});

describe("S1 — one address per page", () => {
  const run = (path: string, method = "GET") =>
    onRequest({ request: new Request(`${SITE}${path}`, { method }), env: {}, next: async () => new Response("<html><head></head><body></body></html>", { headers: { "content-type": "text/html" } }) });

  it("a trailing slash forwards (301) to the address without it, query kept", async () => {
    const r = await run("/neil.basu/?ref=x");
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe(`${SITE}/neil.basu?ref=x`);
    expect((await run("/competitions/")).headers.get("location")).toBe(`${SITE}/competitions`);
  });
  it("the home page, files and API addresses are left alone", async () => {
    expect((await run("/")).status).toBe(200);
    expect((await run("/api/media/")).status).toBe(200);
    expect((await run("/neil.basu", "POST")).status).toBe(200);
  });
  it("the bare domain still forwards to www", async () => {
    const r = await onRequest({ request: new Request("https://50mmretina.com/neil.basu"), env: {}, next: async () => new Response("") });
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe(`${SITE}/neil.basu`);
  });
});

describe("S3 — no indexable page is empty for a robot", () => {
  it("pageBody: heading, paragraphs, own links and the site's sections; member text cannot become markup", () => {
    const h = pageBody("page", `Title <script>x</script>`, ["One.", "", "Two <img onerror=1>"], [["All", "/competitions"]], SITE);
    expect(h.startsWith('<main data-seo-readable="page">')).toBe(true);
    expect(h).not.toMatch(/<script|<img/);
    expect(h).toContain("<p>One.</p>");
    expect(h).not.toContain("<p></p>");
    for (const [, to] of SITE_SECTIONS) expect(h).toContain(`href="${SITE}${to}"`);
  });
  it("seo-route-metadata gives every indexable page without its own text at least the floor body", () => {
    const src = read("supabase/functions/seo-route-metadata/index.ts");
    expect(src).toMatch(/if \(!meta\.body && !meta\.status && !meta\.noindex\) \{\s*meta\.body = pageBody\(/);
    for (const fn of ["listCompetitions", "listJournal", "listCourses"]) expect(src).toContain(`await ${fn}(meta)`);
  });
});

describe("S6 — every public app page has its own title (Owner 'go seo', 2 Dec 2026)", () => {
  const sitemap = read("supabase/functions/sitemap/index.ts");
  // Pages whose title comes from their own resolver (lists, honour list, answers) or is the home page.
  const RESOLVED = new Set(["/", "/competitions", "/courses", "/journal", "/premium-members", "/help"]);
  const staticPaths = [...sitemap.matchAll(/\{ path: "(\/[^"]*)", priority/g)].map((m) => m[1]);
  it("every static sitemap page is in STATIC_PAGES (or has its own resolver)", () => {
    expect(staticPaths.length).toBeGreaterThan(10);
    for (const p of staticPaths) if (!RESOLVED.has(p)) expect(STATIC_PAGES[p], p).toBeTruthy();
  });
  it("no two pages share a title unless one names the other as its one address", () => {
    const byTitle = new Map<string, string[]>();
    for (const [p, v] of Object.entries(STATIC_PAGES)) byTitle.set(v.title, [...(byTitle.get(v.title) ?? []), p]);
    for (const [, paths] of byTitle) {
      if (paths.length < 2) continue;
      const one = new Set(paths.map((p) => STATIC_PAGES[p].canonical ?? p));
      expect(one.size, paths.join(" ")).toBe(1);
    }
    for (const v of Object.values(STATIC_PAGES)) {
      expect(v.title).not.toMatch(/Elite Photography Ecosystem/);
      expect(v.description.length).toBeGreaterThan(50);
    }
  });
  it("Terms of Use and Community Guidelines are one page at /terms-of-use, and only that one is in the sitemap", () => {
    expect(STATIC_PAGES["/community-guidelines"].canonical).toBe("/terms-of-use");
    expect(STATIC_PAGES["/terms-of-use"].canonical).toBe("/terms-of-use");
    expect(staticPaths).toContain("/terms-of-use");
    expect(staticPaths).not.toContain("/community-guidelines");
  });
  it("seo-route-metadata uses the list when there is no admin override, and always its one address", () => {
    const src = read("supabase/functions/seo-route-metadata/index.ts");
    expect(src).toMatch(/const fixed = STATIC_PAGES\[clean\];[\s\S]{0,120}if \(!override\)/);
    expect(src).toMatch(/if \(fixed\.canonical\) meta\.canonical = buildCanonical\(fixed\.canonical\)/);
  });
  it("on-page 8 Dec: /login is noindex on the page AND left out of the sitemap, by the one flag", () => {
    expect(STATIC_PAGES["/login"].noindex).toBe(true);
    expect(staticPageIndexable("/login")).toBe(false);
    expect(staticPageIndexable("/signup")).toBe(true);
    expect(read("supabase/functions/seo-route-metadata/index.ts")).toMatch(/if \(fixed\.noindex\) meta\.noindex = true/);
    expect(sitemap).toMatch(/staticRoutes\.filter\(\(r\) => staticPageIndexable\(r\.path\)\)/);
  });
  it("on-page 8 Dec: every answer a fixed page links to exists in the one answer list, and the floor body uses them", () => {
    const slugs = new Set(ANSWERS.map((a) => a.slug));
    let linked = 0;
    for (const [p, v] of Object.entries(STATIC_PAGES)) for (const s of v.answers ?? []) { expect(slugs.has(s), `${p} → ${s}`).toBe(true); linked++; }
    expect(linked).toBeGreaterThan(10);
    expect(read("supabase/functions/seo-route-metadata/index.ts")).toMatch(/answerLinks\(\[\.\.\.\(fixed\?\.answers \?\? \[\]\)\]\)/);
  });
  it("on-page 8 Dec: a course page names its lessons for robots (body + Course syllabus), from the lessons table", () => {
    const src = read("supabase/functions/seo-route-metadata/index.ts");
    expect(src).toMatch(/from\("lessons"\)\.select\("title, sort_order"\)/);
    expect(src).toMatch(/Lessons: \$\{lessons\.join\("; "\)\}/);
    // the points an admin typed in the course editor, and the title and text for Google
    expect(src).toMatch(/What you will learn: \$\{learn\.join\("; "\)\}/);
    expect(src).toMatch(/data\.seo_title \|\| data\.title/);
    expect(src).toMatch(/syllabusSections: lessons\.map/);
  });
});

describe("S7 — a member page with nothing on it is not offered to search", () => {
  it("profileIsThin: no bio, no public photo, no honour → thin; any one of them → offered", () => {
    expect(profileIsThin({ bio: null, publicPhotos: 0, honoured: false })).toBe(true);
    expect(profileIsThin({ bio: "   ", publicPhotos: 0, honoured: false })).toBe(true);
    expect(profileIsThin({ bio: "Street photographer, Kolkata", publicPhotos: 0, honoured: false })).toBe(false);
    expect(profileIsThin({ bio: null, publicPhotos: 1, honoured: false })).toBe(false);
    expect(profileIsThin({ bio: null, publicPhotos: 0, honoured: true })).toBe(false);
  });
  it("the Admin → SEO switch: only an explicit true shows empty member pages (B); missing or false hides them (A)", () => {
    expect(hideThinProfiles(null)).toBe(true);
    expect(hideThinProfiles({})).toBe(true);
    expect(hideThinProfiles({ index_empty_profiles: false })).toBe(true);
    expect(hideThinProfiles({ index_empty_profiles: "true" })).toBe(true);
    expect(hideThinProfiles({ index_empty_profiles: true })).toBe(false);
  });
  it("the page (noindex) and the sitemap (left out) use the same rule and switch; a failed read never hides a member", () => {
    const page = read("supabase/functions/seo-route-metadata/index.ts");
    expect(page).toMatch(/if \(hideThinProfiles\(global\) && profileIsThin\(\{ bio: data\.bio, publicPhotos: items\.length, honoured: !!vb \}\)\) \{\s*meta\.noindex = true;/);
    const sm = read("supabase/functions/sitemap/index.ts");
    expect(sm).toMatch(/const hideThin = !seoGlobalRead\.error && hideThinProfiles\(/);
    expect(sm).toMatch(/const thinKnown = hideThin && photoReadOk && !honourRead\.error;/);
    expect(sm).toMatch(/if \(thinKnown && profileIsThin\(/);
    expect(sm).toMatch(/\.range\(from, from \+ 999\)/); // paged past the API's 1,000-row cap
  });
  it("Admin → SEO carries the switch and the full guide, and its own Save keeps the switch value", () => {
    const guide = read("src/components/admin/seo/SeoGuide.tsx");
    expect(guide).toContain("index_empty_profiles: next");
    expect(guide).toContain("Show empty member pages to Google");
    for (const s of ["1. What this module does", "2. The switch above", "5. Google Search Console", "7. For the developer"]) expect(guide).toContain(s);
    const admin = read("src/components/admin/AdminSEO.tsx");
    expect(admin).toMatch(/<SeoGuide userId=\{user\?\.id\} onSaved=\{\(v\) => setGlobalSEO\(\(p\) => \(\{ \.\.\.p, index_empty_profiles: v \}\)\)\} \/>/);
  });
});

describe("the guide exists and names every rule", () => {
  it("docs/SEO_RULES.md lists S1–S7 and points at this test", () => {
    const g = read("docs/SEO_RULES.md");
    for (const r of ["S1", "S2", "S3", "S4", "S5", "S6", "S7"]) expect(g).toContain(`## ${r}`);
    expect(g).toContain("src/__tests__/seoRulesRatchet.test.ts");
  });
});

describe("Magazine (plan v3.3, PR-E) — search sees only what a signed-out visitor may see", () => {
  const seo = read("supabase/functions/seo-route-metadata/index.ts");
  const sitemap = read("supabase/functions/sitemap/index.ts");
  it("an address naming no published issue is 404 (draft and trashed issues too)", () => {
    expect(seo).toContain('missing(meta, "magazine")');
    expect(seo).toMatch(/from\("magazine_issues"\)[\s\S]{0,400}\.eq\("status", "published"\)/);
    expect(isAppRoute(parts("/magazine/x/read"))).toBe(true);
    expect(isAppRoute(parts("/magazine/x/y"))).toBe(false);
  });
  it("while the switch is not Everyone the pages are noindex and the sitemap leaves them out", () => {
    expect(seo).toMatch(/eq\("feature", "magazine"\)[\s\S]{0,120}mode === "everyone"/);
    expect(seo).toContain('"magazine-not-public"');
    expect(sitemap).toMatch(/eq\("feature", "magazine"\)[\s\S]{0,200}mode === "everyone"/);
    expect(sitemap).toMatch(/from\("magazine_issues"\)[\s\S]{0,200}\.eq\("status", "published"\)/);
  });
  it("never aggregateRating in Magazine markup (Owner 1 Dec: final)", () => {
    expect(seo).not.toMatch(/aggregateRating/);
    expect(seo).not.toMatch(/admin_rating/);
  });
  it("only live magazine/ pictures are shown, never a Trash copy", () => {
    expect(seo).toMatch(/startsWith\("magazine\/"\)/);
    expect(sitemap).toMatch(/startsWith\("magazine\/"\)/);
  });
});
