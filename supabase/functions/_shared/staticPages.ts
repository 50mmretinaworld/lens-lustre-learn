/**
 * SEO rule S6 (docs/SEO_RULES.md, Owner "go seo" 2 Dec 2026): every public app page has its OWN title and
 * description for robots — never the site default. Google's Domain property showed /terms-of-use and
 * /community-guidelines answering with the homepage's title, so Google filed them as copies
 * ("Duplicate, Google chose different canonical than user").
 *
 * An Admin → SEO "page" override (site_settings.seo_pages) still wins; this list is what a page says when there
 * is none. Titles here are final (no title template). `canonical` names the one address of a page that is
 * shown at two addresses (S1). src/__tests__/seoRulesRatchet.test.ts fails if a sitemap page is missing here.
 * Plain TypeScript only (no imports), so Deno and the Vitest tests both load it.
 */
export interface StaticPage {
  title: string;
  description: string;
  /** The one address of this page when it is also shown at another address (path, starts with "/"). */
  canonical?: string;
  /**
   * On-page 8 Dec: a page with nothing to find in search (the sign-in form) — "noindex" on the page and left out
   * of the sitemap. One flag, read by both.
   */
  noindex?: boolean;
  /** On-page 8 Dec: the /help answers this page links to for robots (slugs of the one answer list). */
  answers?: readonly string[];
}

/** True when a sitemap static path is offered to search (not marked noindex here). */
export function staticPageIndexable(path: string): boolean {
  return STATIC_PAGES[path]?.noindex !== true;
}

const TERMS: StaticPage = {
  title: "Terms of Use & Community Guidelines — 50mm Retina World",
  description:
    "The terms of use and community guidelines for 50mm Retina World, including our zero-tolerance policy for objectionable content and abusive users.",
  canonical: "/terms-of-use",
};

export const STATIC_PAGES: Readonly<Record<string, StaticPage>> = {
  "/terms-of-use": TERMS,
  "/community-guidelines": TERMS, // same page (src/App.tsx); one address: /terms-of-use
  "/winners": {
    title: "Competition Winners — Award-Winning Photos | 50mm Retina World",
    description:
      "Explore award-winning photographs from past competitions. See the best of wildlife, street, portrait, and landscape photography.",
    answers: ["what-do-winners-receive", "who-judges-the-competitions", "how-to-enter-a-photography-competition", "how-to-verify-a-certificate"],
  },
  "/discover": {
    title: "Discover Photographers & Photos | 50mm Retina World",
    description:
      "Discover talented photographers, trending photos, and competition entries from the 50mm Retina World community.",
    answers: ["free-photography-portfolio", "instagram-alternative-for-photographers", "who-owns-the-photos", "is-it-free-to-join"],
  },
  "/feed": {
    title: "Community Feed — 50mm Retina World",
    description: "See the latest posts, photos, and updates from the 50mm Retina World photography community.",
    answers: ["what-is-50mm-retina-world", "instagram-alternative-for-photographers", "who-owns-the-photos", "vote-and-earn"],
  },
  "/certificates": {
    title: "Photography Certificates — Verify & Share | 50mm Retina World",
    description:
      "View and verify photography competition certificates. Showcase your achievements from 50mm Retina World competitions.",
    answers: ["how-to-verify-a-certificate", "what-do-winners-receive", "photography-courses"],
  },
  "/signup": {
    title: "Join 50mm Retina World — Create Your Free Account",
    description:
      "Create a free account on 50mm Retina World. Enter photography competitions, enroll in courses, and join a global community.",
    answers: ["is-it-free-to-join", "what-is-50mm-retina-world", "is-50mm-retina-world-an-indian-app", "apps", "languages"],
  },
  "/login": {
    title: "Sign In — 50mm Retina World",
    description:
      "Sign in to your 50mm Retina World account to enter competitions, track progress, and connect with photographers.",
    noindex: true, // a sign-in form: nothing to find in search (sign-up stays, it is the join page)
  },
  "/help-support": {
    title: "Help & Support — 50mm Retina World",
    description:
      "Get help with your 50mm Retina World account, competitions, courses, and more. Submit a support ticket or browse FAQs.",
    answers: ["contact", "apps", "languages", "is-it-free-to-join"],
  },
  "/cookie-policy": {
    title: "Cookie Policy — 50mm Retina World",
    description:
      "Learn about how 50mm Retina World uses cookies and similar technologies to improve your browsing experience.",
  },
  "/verify": {
    title: "Verify Certificate — 50mm Retina World",
    description:
      "Verify the authenticity of a 50mm Retina World photography competition certificate using its unique verification code.",
    answers: ["how-to-verify-a-certificate", "what-do-winners-receive"],
  },
};

/**
 * SEO rule S7 (Owner "go seo" 2 Dec 2026): a member page with nothing on it — no bio, no public photo and no
 * curators' honour — is "noindex" and left out of the sitemap. Google filed such pages (about 17 readable words)
 * as "Soft 404" / "Crawled – not indexed". People still see the page; the moment the member adds a bio or a
 * public photo, or is honoured, it is offered to search again. One rule for the page and the sitemap.
 */
export function profileIsThin(p: { bio?: string | null; publicPhotos: number; honoured: boolean }): boolean {
  return !(p.bio ?? "").trim() && p.publicPhotos === 0 && !p.honoured;
}

/**
 * The Admin → SEO switch "Show empty member pages to Google" (site_settings.seo_global.index_empty_profiles).
 * Only an explicit `true` shows them (choice B); false or missing hides them (choice A, Owner 2 Dec 2026).
 */
export function hideThinProfiles(seoGlobal: unknown): boolean {
  return (seoGlobal as { index_empty_profiles?: unknown } | null)?.index_empty_profiles !== true;
}
