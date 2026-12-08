/**
 * AEO answer pages (Owner order 2026-11-10): ONE answer list, two runtimes.
 * The app's copy (src/lib/answers/answers.ts) and the Deno copy
 * (supabase/functions/_shared/answers.ts, used by seo-route-metadata and the
 * sitemap) must be the same file, so robots and people read the same answers.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWERS, ANSWER_GROUPS, OFFICIAL_PROFILES, POSITIONING, competitionTitle, faqJsonLd, fillYear, portfolioDescription, portfolioTitle, withOfficialProfiles } from "@/lib/answers/answers";
import { ANSWERS as DENO_ANSWERS } from "../../supabase/functions/_shared/answers";
import { answersBody } from "../../supabase/functions/seo-route-metadata/readable";

const ROOT = join(__dirname, "../..");
const norm = (s: string) => s.replace(/\r\n/g, "\n");

describe("answers — one source", () => {
  it("the Deno copy is byte-for-byte the app copy", () => {
    expect(norm(readFileSync(join(ROOT, "supabase/functions/_shared/answers.ts"), "utf8")))
      .toBe(norm(readFileSync(join(ROOT, "src/lib/answers/answers.ts"), "utf8")));
    expect(DENO_ANSWERS).toEqual(ANSWERS);
  });

  it("slugs are unique, address-safe, and every link is a site path", () => {
    const slugs = ANSWERS.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const a of ANSWERS) {
      expect(a.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.answer.length).toBeGreaterThan(0);
      for (const [, to] of a.links) expect(to).toMatch(/^\/[a-z-]*$/);
    }
  });

  it("never states what the Owner ruled out (judges' names, money per vote, AI training)", () => {
    const all = ANSWERS.flatMap((a) => [a.question, ...a.answer]).join(" ");
    expect(all).toMatch(/does not disclose the identities of its judges/);
    expect(all).toMatch(/never used to train AI/);
    expect(all).not.toMatch(/[₹$€£]\s?\d|\d+\s?(rupees|dollars|INR|USD)/i);
  });

  it("FAQ markup and the robots' page carry every question", () => {
    const ld = faqJsonLd(ANSWERS, "https://www.50mmretina.com") as { mainEntity: Array<{ name: string; url: string }> };
    expect(ld.mainEntity.map((q) => q.name)).toEqual(ANSWERS.map((a) => a.question));
    expect(ld.mainEntity[0].url).toBe(`https://www.50mmretina.com/help/${ANSWERS[0].slug}`);
    const html = answersBody("Questions & answers", "intro", ANSWERS, [], "https://www.50mmretina.com");
    expect(html.startsWith('<main data-seo-readable="answers">')).toBe(true);
    expect(html).not.toMatch(/<\s*script|\son[a-z]+\s*=/i);
    for (const a of ANSWERS) expect(html).toContain(`/help/${a.slug}`);
  });

  it("an Organization block names the one address and the official pages; others pass through", () => {
    const site = "https://www.50mmretina.com";
    const org = withOfficialProfiles(
      { "@type": "Organization", name: "50mm Retina World", url: "https://50mmretina.com/", sameAs: ["https://x.example/a"] },
      site,
    ) as { url: string; sameAs: string[] };
    expect(org.url).toBe(`${site}/`);
    expect(org.sameAs).toEqual(["https://x.example/a", ...OFFICIAL_PROFILES]);
    // Founder (Owner 2026-12-02): Neil Basu, in the markup and in the written answer + llms fact sheet.
    expect((org as unknown as { founder: unknown }).founder).toEqual({ "@type": "Person", name: "Neil Basu" });
    expect(ANSWERS[0].answer.join(" ")).toContain("founded and led by renowned entrepreneur Neil Basu");
    expect(readFileSync(join(ROOT, "public/llms-full.txt"), "utf8")).toContain("founded and led by renowned entrepreneur Neil Basu");
    expect((withOfficialProfiles({ "@type": "Organization" }, site) as { sameAs: string[] }).sameAs).toEqual(OFFICIAL_PROFILES);
    const web = { "@type": "WebSite", name: "x" };
    expect(withOfficialProfiles(web, site)).toBe(web);
    expect(withOfficialProfiles(null, site)).toBe(null);
    for (const u of OFFICIAL_PROFILES) expect(u).toMatch(/^https:\/\/(www\.facebook\.com|www\.instagram\.com|www\.linkedin\.com|www\.youtube\.com|play\.google\.com|apps\.apple\.com|www\.wikidata\.org)\//);
    for (const f of ["public/llms.txt", "public/llms-full.txt"]) {
      const txt = readFileSync(join(ROOT, f), "utf8");
      for (const u of OFFICIAL_PROFILES) expect(txt).toContain(u);
    }
  });

  it("one positioning line (Owner 2026-12-07) in the markup, the answers and both fact sheets", () => {
    expect(POSITIONING).toBe("India's curated photography social network and messaging app, for the world");
    const org = withOfficialProfiles({ "@type": "Organization" }, "https://www.50mmretina.com") as Record<string, unknown>;
    expect(org.slogan).toBe(POSITIONING);
    // An Admin-saved schema with older wording still says the one line (on-page 7 Dec).
    const old = withOfficialProfiles({ "@type": "Organization", description: "An Elite Photography Ecosystem" }, "https://www.50mmretina.com") as Record<string, unknown>;
    expect(old.description).toBe(`50mm Retina World is ${POSITIONING}.`);
    expect(org.address).toMatchObject({ addressLocality: "Kolkata", addressCountry: "IN" });
    const all = ANSWERS.flatMap((a) => a.answer).join(" ");
    expect(all).toContain(POSITIONING);
    for (const slug of ["is-50mm-retina-world-an-indian-app", "indian-app-for-photographers"]) {
      expect(ANSWERS.some((a) => a.slug === slug)).toBe(true);
    }
    for (const f of ["public/llms.txt", "public/llms-full.txt"]) {
      expect(readFileSync(join(ROOT, f), "utf8")).toContain(POSITIONING);
    }
  });

  it("the /help groups hold every answer exactly once (Owner 2026-12-07)", () => {
    const grouped = ANSWER_GROUPS.flatMap((g) => g.slugs);
    expect([...grouped].sort()).toEqual(ANSWERS.map((a) => a.slug).sort());
  });

  it("profiles say Photography Portfolio and competitions say Online Photography Competition <year>, in one place", () => {
    expect(portfolioTitle("Gourab Mandal", "gourab.mandal")).toBe("Gourab Mandal (@gourab.mandal) — Photography Portfolio");
    expect(portfolioDescription("Gourab Mandal")).toBe("Photography portfolio of Gourab Mandal on 50mm Retina World.");
    // On-page 8 Dec: no bio → up to three newest captions make the line the member's own; blanks dropped.
    expect(portfolioDescription("Gourab Mandal", ["Kolkata rain", " ", "Howrah at dusk", "Durga Puja", "Fourth"]))
      .toBe("Photography portfolio of Gourab Mandal on 50mm Retina World. Latest photos: Kolkata rain; Howrah at dusk; Durga Puja.");
    expect(portfolioDescription("Gourab Mandal", [])).toBe("Photography portfolio of Gourab Mandal on 50mm Retina World.");
    expect(competitionTitle("People", "2026-12-31T18:29:00+00:00")).toBe("People — Online Photography Competition 2026");
    expect(competitionTitle("People", null)).toBe(`People — Online Photography Competition ${new Date().getFullYear()}`);
    const edge = readFileSync(join(ROOT, "supabase/functions/seo-route-metadata/index.ts"), "utf8");
    expect(edge).not.toMatch(/— photographer`/);
    expect(edge).toMatch(/portfolioTitle\(name, customUrl\)/);
    expect(edge).toMatch(/competitionTitle\(data\.title/);
    expect(readFileSync(join(ROOT, "src/pages/PublicProfile.tsx"), "utf8")).toMatch(/title=\{portfolioTitle\(/);
    expect(readFileSync(join(ROOT, "src/pages/CompetitionDetail.tsx"), "utf8")).toMatch(/title=\{competitionTitle\(/);
    // Admin → SEO titles may say {year}: both heads fill it.
    expect(fillYear("Competitions {year} — {year}")).toBe(`Competitions ${new Date().getFullYear()} — ${new Date().getFullYear()}`);
    expect(edge).toMatch(/meta\.title = fillYear\(override\.title\)/);
    expect(readFileSync(join(ROOT, "src/hooks/core/useSEO.ts"), "utf8")).toMatch(/base\.title = fillYear\(pageOverride\.title\)/);
  });

  it("/help is a reserved first segment, so no member handle can shadow it", () => {
    const seed = readFileSync(join(ROOT, "supabase/migrations/20260910_0006_f93_reserved_custom_urls.sql"), "utf8");
    expect(seed).toMatch(/\('help',/);
  });

  it("on-page 7 Dec: both AI fact sheets list every answer page with its exact question", () => {
    for (const f of ["public/llms.txt", "public/llms-full.txt"]) {
      const txt = readFileSync(join(ROOT, f), "utf8");
      for (const a of ANSWERS) expect(txt, `${f} lacks ${a.slug}`).toContain(`[${a.question}](__SITE_ORIGIN__/help/${a.slug})`);
      const listed = [...txt.matchAll(/__SITE_ORIGIN__\/help\/([a-z0-9-]+)\)/g)].map((m) => m[1]);
      expect(listed.filter((s) => !ANSWERS.some((a) => a.slug === s)), `${f} links an answer that does not exist`).toEqual([]);
    }
  });
});
