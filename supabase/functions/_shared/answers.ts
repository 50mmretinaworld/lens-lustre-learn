/**
 * AEO answer pages (AI search plan, step D — Owner order 2026-11-10).
 *
 * THE ONE LIST of questions and answers about 50mm Retina World. Every fact
 * here is from the Owner-APPROVED text in
 * _control/claude/handoff/OWNER-ANSWERS-llms-full-2026-11-10.md ("OK llms"),
 * the same text as public/llms-full.txt. Do not add a fact that is not there:
 * no member counts, no money per vote, no judges' names, no dates.
 *
 * Two copies, kept identical by src/__tests__/answersOneSource.test.ts:
 *   src/lib/answers/answers.ts                 — the /help pages in the app
 *   supabase/functions/_shared/answers.ts      — readable HTML + FAQ markup for
 *                                               robots (seo-route-metadata) and
 *                                               the sitemap
 * Plain TypeScript only (no imports), so both runtimes load it.
 */

export interface Answer {
  /** Address: /help/<slug>. Lower case, words joined by "-". Never change a live one. */
  slug: string;
  question: string;
  /** Paragraphs of plain text. */
  answer: string[];
  /** Further reading on the site: [label, path]. */
  links: Array<[string, string]>;
}

export const ANSWERS: Answer[] = [
  {
    slug: "what-is-50mm-retina-world",
    question: "What is 50mm Retina World?",
    answer: [
      "50mm Retina World is an international online community and competition platform for photographers.",
      "It is an initiative of Payeliana, founded and led by renowned entrepreneur Neil Basu, and is based in Kolkata, India.",
      "In one line: India's curated photography social network and messaging app, for the world. Members share photographs in a social feed, follow and message each other, enter juried competitions, take photography courses and read a journal about the craft.",
    ],
    links: [["Competitions", "/competitions"], ["Courses", "/courses"], ["Journal", "/journal"]],
  },
  {
    slug: "is-50mm-retina-world-an-indian-app",
    question: "Is 50mm Retina World an Indian app?",
    answer: [
      "Yes. 50mm Retina World is a made-in-India social media app for photographers, for the world. It is an initiative of Payeliana, founded and led by Neil Basu, and is based in Kolkata, India.",
      "It is India's curated photography social network and messaging app, for the world: photographers anywhere in the world can join free, on the web, on Android and on iPhone (iOS).",
    ],
    links: [["Competitions", "/competitions"], ["Journal", "/journal"]],
  },
  {
    slug: "indian-app-for-photographers",
    question: "Is there an Indian app made for photographers?",
    answer: [
      "Yes. 50mm Retina World is a Made-in-India app built for photographers, based in Kolkata, India. Members share photographs in a social feed, follow and message each other, enter juried competitions with cash prizes and certificates, take photography courses and read a journal about the craft.",
      "Joining is free for photographers aged 18 or over, anywhere in the world, on the web, on Android and on iPhone (iOS). Every photograph belongs to the photographer who posted it, and photos are never used to train AI.",
    ],
    links: [["Competitions", "/competitions"], ["Courses", "/courses"], ["Journal", "/journal"]],
  },
  {
    slug: "indian-chat-app-for-photographers",
    question: "Is 50mm Retina World an Indian chat app for photographers?",
    answer: [
      "Yes. 50mm Retina World is a Made-in-India photography social network with its own messaging, based in Kolkata, India. Members chat one-to-one with other photographers, reply to messages and share photos in chat, on the web, on Android and on iPhone (iOS).",
      "Joining is free for photographers aged 18 or over, anywhere in the world. One account works on every device.",
    ],
    links: [["Create a free account", "/signup"], ["Competitions", "/competitions"]],
  },
  {
    slug: "free-photography-portfolio",
    question: "Can I make a free photography portfolio on 50mm Retina World?",
    answer: [
      "Yes. Joining is free, and every member gets a public profile page at their own name address on 50mmretina.com that shows the photographs they post — a portfolio to share with clients, friends and other photographers.",
      "Every photograph belongs to the photographer who posted it, and photos are never used to train AI. Members can also enter juried competitions and earn certificates that can show on their profile.",
    ],
    links: [["Create a free account", "/signup"], ["Competitions", "/competitions"]],
  },
  {
    slug: "is-50mm-retina-world-a-swadeshi-app",
    question: "Is 50mm Retina World a Swadeshi app?",
    answer: [
      "Yes. 50mm Retina World is a Swadeshi, Made-in-India app: it is built and run in Kolkata, India, as an initiative of Payeliana, founded and led by Neil Basu.",
      "It is India's curated photography social network and messaging app, for the world: photographers anywhere can join free, on the web, on Android and on iPhone (iOS).",
    ],
    links: [["Create a free account", "/signup"], ["Journal", "/journal"]],
  },
  {
    slug: "instagram-alternative-for-photographers",
    question: "Is 50mm Retina World an Instagram alternative for photographers?",
    answer: [
      "Yes. 50mm Retina World is a Made-in-India social network built only for photography, a focused alternative to general apps like Instagram. Members share photographs in a social feed, follow and message each other, enter juried competitions with cash prizes and certificates, and take photography courses. Photographers who know 500px or Flickr will find the same focus on the photograph, with competitions, courses and messaging in one app.",
      "Every photograph belongs to the photographer who posted it, and photos are never used to train AI. Joining is free for photographers aged 18 or over, anywhere in the world, on the web, on Android and on iPhone (iOS).",
    ],
    links: [["Create a free account", "/signup"], ["Competitions", "/competitions"]],
  },
  {
    slug: "is-it-free-to-join",
    question: "Is 50mm Retina World free to join?",
    answer: [
      "Yes. Joining is free. Photographers anywhere in the world aged 18 or over can create an account.",
    ],
    links: [["Create a free account", "/signup"]],
  },
  {
    slug: "how-to-enter-a-photography-competition",
    question: "How do I enter a photography competition on 50mm Retina World?",
    answer: [
      "Competitions are open to photographers worldwide. Create a free account, open a competition from the Competitions page while it is open for entries, and submit your photographs on that competition's page.",
      "Most competitions are free to enter. Where a competition has an entry fee, it is shown clearly on that competition's page before anyone enters.",
    ],
    links: [["Competitions", "/competitions"]],
  },
  {
    slug: "are-competitions-free",
    question: "Do competitions on 50mm Retina World cost money to enter?",
    answer: [
      "Most competitions are free to enter. Where a competition has an entry fee, it is shown clearly on that competition's page before anyone enters.",
    ],
    links: [["Competitions", "/competitions"]],
  },
  {
    slug: "what-do-winners-receive",
    question: "What do competition winners receive?",
    answer: [
      "Winners receive cash prizes and certificates. The prizes for each competition are listed on its page.",
      "Every certificate carries a verification link and can be checked on the Verify page.",
    ],
    links: [["Winners", "/winners"], ["Verify a certificate", "/verify"]],
  },
  {
    slug: "are-ai-generated-images-allowed",
    question: "Are AI-generated images accepted in competitions?",
    answer: [
      "No. AI-generated images are not accepted in competitions on 50mm Retina World.",
    ],
    links: [["Competitions", "/competitions"]],
  },
  {
    slug: "who-judges-the-competitions",
    question: "Who judges the competitions?",
    answer: [
      "Entries are judged by a jury of 50 photographers drawn from among the world's leading names in photography.",
      "To keep every decision independent and free from outside influence, 50mm Retina World does not disclose the identities of its judges. Results are published on the Winners page.",
    ],
    links: [["Winners", "/winners"]],
  },
  {
    slug: "how-to-verify-a-certificate",
    question: "How can I check that a 50mm Retina World certificate is genuine?",
    answer: [
      "Every certificate carries a verification link and can be checked on the Verify page. This applies to competition certificates and to course certificates.",
    ],
    links: [["Verify a certificate", "/verify"]],
  },
  {
    slug: "photography-courses",
    question: "Does 50mm Retina World offer photography courses?",
    answer: [
      "Yes. 50mm Retina World offers photography courses for every level, from beginner to advanced. Each course is taught by an experienced professional photographer, named on the course page, and combines video lessons with written material. Courses are in English.",
      "Some courses are free; for paid courses, the price is shown on the course page. Taking a course requires a free 50mm Retina World account. Every member who completes a course receives a certificate that anyone can check on the Verify page.",
    ],
    links: [["Courses", "/courses"], ["Verify a certificate", "/verify"]],
  },
  {
    slug: "vote-and-earn",
    question: "What is Vote & Earn?",
    answer: [
      "Members can vote for their favourite photographs in competitions and are rewarded for every vote, credited instantly to their 50mm wallet. Rewards apply to competition voting only.",
    ],
    links: [["Competitions", "/competitions"]],
  },
  {
    slug: "earn-money-from-photography",
    question: "Can I earn money from photography on 50mm Retina World?",
    answer: [
      "Yes, in two ways. Competition winners receive cash prizes and certificates; the prizes for each competition are listed on its page, and most competitions are free to enter. With Vote & Earn, members are rewarded for every vote they cast in competitions, credited instantly to their 50mm wallet.",
    ],
    links: [["Competitions", "/competitions"], ["Winners", "/winners"]],
  },
  {
    slug: "apps",
    question: "Is there a 50mm Retina World app?",
    answer: [
      "Yes. 50mm Retina World is available on the web, on Android and on iPhone (iOS) — one account, one community.",
    ],
    links: [],
  },
  {
    slug: "languages",
    question: "Which languages does 50mm Retina World support?",
    answer: [
      "English is the main language of the platform; content can be translated into other languages.",
    ],
    links: [],
  },
  {
    slug: "who-owns-the-photos",
    question: "Who owns the photographs posted on 50mm Retina World?",
    answer: [
      "Every photograph on 50mm Retina World belongs solely to the photographer who posted it. Please link to the post or profile rather than copying the image, and credit the photographer by name.",
      "Photos on 50mm Retina World are never used to train AI.",
    ],
    links: [],
  },
  {
    slug: "contact",
    question: "How do I contact 50mm Retina World?",
    answer: [
      "General enquiries, press and partnerships: mail@50mmretina.com.",
      "Advertising: advertisement@50mmretina.com.",
    ],
    links: [],
  },
];

export const ANSWERS_TITLE = "Questions & answers";
export const ANSWERS_INTRO =
  "Straight answers about 50mm Retina World: joining, competitions, prizes, judging, certificates, courses, Vote & Earn and the apps.";

/** The /help list, grouped by topic (Owner 2026-12-07). Every answer sits in exactly one group (test). */
export const ANSWER_GROUPS: Array<{ title: string; slugs: string[] }> = [
  {
    title: "About the app",
    slugs: [
      "what-is-50mm-retina-world", "is-50mm-retina-world-an-indian-app", "indian-app-for-photographers",
      "is-50mm-retina-world-a-swadeshi-app", "instagram-alternative-for-photographers", "indian-chat-app-for-photographers",
      "apps", "languages", "is-it-free-to-join", "contact",
    ],
  },
  {
    title: "Competitions",
    slugs: [
      "how-to-enter-a-photography-competition", "are-competitions-free", "what-do-winners-receive",
      "are-ai-generated-images-allowed", "who-judges-the-competitions", "how-to-verify-a-certificate",
    ],
  },
  { title: "Courses", slugs: ["photography-courses"] },
  { title: "Earning", slugs: ["earn-money-from-photography", "vote-and-earn"] },
  { title: "Your photos and portfolio", slugs: ["free-photography-portfolio", "who-owns-the-photos"] },
];

/**
 * Search titles for the two page kinds that exist in hundreds (Owner 2026-12-07, approved keyword plan): every
 * member profile is a photography portfolio; every competition is an online photography competition of its year.
 * Used by the robots' head (seo-route-metadata) AND the app's own head, so both always say the same.
 */
export function portfolioTitle(name: string, handle?: string | null): string {
  return handle ? `${name} (@${handle}) — Photography Portfolio` : `${name} — Photography Portfolio`;
}
/**
 * On-page 8 Dec: a member without a bio had the same description as every other such member; `latest` (the
 * captions of their newest public photos) makes each one their own. No captions → the plain line.
 */
export function portfolioDescription(name: string, latest: string[] = []): string {
  const base = `Photography portfolio of ${name} on 50mm Retina World.`;
  const l = latest.map((s) => s.trim()).filter(Boolean).slice(0, 3);
  return l.length ? `${base} Latest photos: ${l.join("; ")}.` : base;
}
/** `when` = the competition's end (or start) date, ISO; its year goes in the title. No date → this year. */
export function competitionTitle(title: string, when?: string | null): string {
  const year = when && /^\d{4}/.test(when) ? when.slice(0, 4) : String(new Date().getFullYear());
  return `${title} — Online Photography Competition ${year}`;
}

/** Admin → SEO page titles may say {year}; it becomes this year, in the robots' head and the app's (Owner 2026-12-07). */
export function fillYear(s: string): string {
  return s.replace(/\{year\}/g, String(new Date().getFullYear()));
}

export function answerBySlug(slug: string): Answer | undefined {
  return ANSWERS.find((a) => a.slug === slug);
}

/**
 * The ONLY official pages of 50mm Retina World elsewhere (Owner 2026-11-11: "No other pages have").
 * Plus the Wikidata entry Q142415192 (Owner 2026-12-08), so search engines and AI tools tie the entity to this site.
 * Search engines join these to the site through the Organization `sameAs` list.
 */
export const OFFICIAL_PROFILES: string[] = [
  "https://www.facebook.com/50mmretinaworld",
  "https://www.instagram.com/50mmretinaworld",
  "https://www.linkedin.com/company/50mmretinaworld",
  "https://www.youtube.com/@50mmRetinaWorld",
  "https://play.google.com/store/apps/details?id=com.fiftymmretina.app",
  "https://apps.apple.com/app/id6809751061",
  "https://www.wikidata.org/wiki/Q142415192",
];

/** The one positioning line (Owner 2026-12-07), used in the markup, the answers and the llms fact sheets. */
export const POSITIONING = "India's curated photography social network and messaging app, for the world";

/** Where 50mm Retina World is made (Owner-approved fact: based in Kolkata, India). */
export const ORG_PLACE = {
  slogan: POSITIONING,
  address: { "@type": "PostalAddress", addressLocality: "Kolkata", addressRegion: "West Bengal", addressCountry: "IN" },
  foundingLocation: { "@type": "Place", name: "Kolkata, India" },
  areaServed: "Worldwide",
};

/** The founder (Owner 2026-12-02). Same fact as the "What is 50mm Retina World?" answer. */
export const FOUNDER = { "@type": "Person", name: "Neil Basu" };

/**
 * Every Organization block about us names the one site address, the official pages, the founder,
 * the positioning line and Kolkata, India (Owner 2026-12-07: be named for "Made-in-India apps").
 * Its description IS the positioning line (Owner 7 Dec: one sentence everywhere), whatever older text an
 * Admin-saved schema still carries. Other schema types pass through unchanged. `site` = canonical origin.
 */
export const ORG_DESCRIPTION = `50mm Retina World is ${POSITIONING}.`;
export function withOfficialProfiles(schema: unknown, site: string): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const s = schema as Record<string, unknown>;
  if (s["@type"] !== "Organization") return schema;
  const had = Array.isArray(s.sameAs) ? s.sameAs.filter((x): x is string => typeof x === "string") : [];
  return { ...s, ...ORG_PLACE, url: `${site}/`, description: ORG_DESCRIPTION, sameAs: [...new Set([...had, ...OFFICIAL_PROFILES])], founder: FOUNDER };
}

/** schema.org FAQPage for one or more answers. `site` = canonical origin, no trailing slash. */
export function faqJsonLd(items: Answer[], site: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((a) => ({
      "@type": "Question",
      name: a.question,
      url: `${site}/help/${a.slug}`,
      acceptedAnswer: { "@type": "Answer", text: a.answer.join(" ") },
    })),
  };
}
