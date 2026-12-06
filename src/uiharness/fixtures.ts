/**
 * THE ROWS THE FAKE BACKEND ANSWERS WITH.
 *
 * Imports no app code (only erased types), because `main.tsx` installs the
 * backend before the app is loaded — see fakeBackend.ts.
 *
 * HOW THIS LIST WAS BUILT, and the only way it may be extended: **by running
 * the sweep and reading what the screens actually asked for.** Every request
 * without a fixture prints `[harness] NO FIXTURE for …` and fails the capture
 * gate. Nothing here was guessed from reading the code; each entry exists
 * because a real screen asked for it.
 *
 * WHY THE DATA IS DELIBERATELY AWKWARD: a fixture set of tidy short strings
 * proves only that tidy short strings fit. The rows below carry the things
 * that actually break a layout — a very long display name, a caption with no
 * spaces, a five-digit like count, a missing avatar, a portrait next to a
 * panorama — because those are the screenshots worth looking at.
 */

/** Deterministic stand-in photograph. No network, same pixels every run. */
export function fixtureImage(seed: number, label = ""): string {
  const hue = (seed * 37) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue} 30% 32%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 40) % 360} 26% 18%)"/>
    </linearGradient></defs>
    <rect width="900" height="600" fill="url(#g)"/>
    ${label ? `<text x="450" y="330" font-family="sans-serif" font-size="64" font-weight="700"
        fill="rgba(255,255,255,.5)" text-anchor="middle">${label}</text>` : ""}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const HARNESS_USER_ID = "11111111-1111-4111-8111-111111111111";

/**
 * Names are Title Case here because the owner's rule is that they are Title
 * Case EVERYWHERE — database, backend, web and app. A fixture that shouted
 * "AVIJIT SHEEL" would be testing a state the app is not allowed to be in.
 */
export const FIXTURE_NAMES = [
  "Avijit Sheel",
  "Ranjana Bhattacharya Chowdhury",
  "Li Wei",
  "Maria De La Cruz",
] as const;

export interface FixtureProfile {
  id: string;
  full_name: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  /**
   * THE THREE COLUMNS THAT DECIDE WHETHER A SCREEN IS VISIBLE AT ALL.
   *
   * `Layout` opens the onboarding modal unless `onboarding_completed` is true
   * and `user_type` and `custom_url` are both set. Measured: without them the
   * first real-screen run photographed "Let's set up your profile" instead of
   * the feed, three times, at three widths. A member who has finished signing
   * up is the state worth photographing — the modal itself gets its own scene.
   */
  onboarding_completed: boolean;
  user_type: string;
  custom_url: string;
}

export const profiles: FixtureProfile[] = [
  {
    id: HARNESS_USER_ID,
    full_name: FIXTURE_NAMES[0],
    username: "avijit",
    onboarding_completed: true,
    user_type: "photographer",
    custom_url: "avijit",
    avatar_url: fixtureImage(3),
    bio: "Street and portrait work, mostly at 50mm. Kolkata.",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    // The longest realistic name on the platform: four words, 33 characters.
    // If a card can hold this one it can hold the rest.
    full_name: FIXTURE_NAMES[1],
    username: "ranjana",
    onboarding_completed: true,
    user_type: "photographer",
    custom_url: "ranjana",
    avatar_url: null, // no avatar: the initials fallback must be looked at too
    // a long About only when a shot asks for it (globalThis.__harnessLongBio): See more / See less must be looked at
    bio: (globalThis as { __harnessLongBio?: boolean }).__harnessLongBio
      ? "I am an amateur photographer with a deep passion for capturing life through my lens. My photography focuses on nature, wildlife, and everyday human stories. I enjoy documenting birds in action, street moments, and portraits that reflect real emotions and character."
      : null,
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    full_name: FIXTURE_NAMES[2],
    username: "liwei",
    onboarding_completed: true,
    user_type: "enthusiast",
    custom_url: "liwei",
    avatar_url: fixtureImage(9),
    bio: "Long exposure.",
  },
  /*
   * ───────────────────────────────────────────────────────────────────────────
   * FOUR MORE, SO THE @MENTION LIST CAN OVERFLOW AT ALL.
   *
   * With three members the suggestion list was 3 × 44 = 132px against a 176px
   * cap, so it NEVER SCROLLED in the harness. Measured by the Auditor:
   * scrollable false, rowsFullyVisibleNow 3. The Owner's sliced-row defect was
   * STRUCTURALLY UNREACHABLE in the one scene built to look at that list —
   * exactly like the empty sidebar arrays were, and exactly like the empty
   * suggestions list before F-98b. Three times now, the same shape: a fixture
   * too small to contain the fault.
   *
   * MentionInput queries `.ilike("full_name", "%query%").limit(6)`, so SIX is
   * the most rows that can ever appear and the list must be able to reach six.
   * Every name here contains an "a", because "@a" is what the probe types and a
   * name that cannot match is a row that cannot render.
   *
   * They carry custom_url like everybody else — a fixture member without a
   * handle would show up as a dead name in the F-98 sweep, which is the
   * opposite of what a fixture is for.
   * ───────────────────────────────────────────────────────────────────────────
   */
  {
    id: "44444444-4444-4444-8444-444444444444",
    full_name: "Amara Okonkwo",
    username: "amara",
    onboarding_completed: true,
    user_type: "photographer",
    custom_url: "amara.okonkwo",
    avatar_url: fixtureImage(1),
    bio: null,
  },
  {
    id: "55555555-5555-4555-8555-555555555555",
    full_name: "Rafael Santos",
    username: "rafael",
    onboarding_completed: true,
    user_type: "photographer",
    custom_url: "rafael.santos",
    avatar_url: null, // second initials-fallback row, inside a scrolling list
    bio: null,
  },
  {
    id: "66666666-6666-4666-8666-666666666666",
    full_name: "Hana Takahashi",
    username: "hana",
    onboarding_completed: true,
    user_type: "enthusiast",
    custom_url: "hana.takahashi",
    avatar_url: fixtureImage(5),
    bio: null,
  },
  {
    id: "77777777-7777-4777-8777-777777777777",
    full_name: "Ayaan Farooqi",
    username: "ayaan",
    onboarding_completed: true,
    user_type: "photographer",
    custom_url: "ayaan.farooqi",
    avatar_url: fixtureImage(7),
    bio: null,
  },
];

export interface FixturePost {
  id: string;
  user_id: string;
  content: string;
  /** The single-image column the older code paths still read. */
  image_url: string;
  image_urls: string[];
  thumbnail_urls: string[];
  privacy: string;
  created_at: string;
  author_name: string;
  author_avatar: string | null;
  /**
   * F-95 — REQUIRED, not optional, and that is the lesson from the miss.
   *
   * On the app's own Post type this field is optional, so when I added it the
   * compiler could not tell me which hydration sites still lacked it — and
   * PostDetail was one, which is exactly what the UI gate caught as three
   * author anchors gone. Where the same field was made REQUIRED (the linkTo
   * to handle change on UserIdentityBlock) tsc produced the complete list in
   * one run. Required here so a new fixture post cannot silently render a
   * member with no reachable name.
   */
  author_handle: string | null;
  like_count: number;
  comment_count: number;
  share_count: number;
  is_liked: boolean;
  /** The `*_count` names above are the UI's; these are the columns' own. */
  likes_count: number;
  comments_count: number;
  shares_count: number;
  categories: string[];
}

/** Dimensions are in the filename because that is how the real feed learns a
 *  photo's shape without measuring — see src/lib/imageFrame.ts. */
function sized(seed: number, w: number, h: number, label: string): string {
  return fixtureImage(seed, `${label} -w${w}h${h}`);
}

export const posts: FixturePost[] = [
  {
    id: "aaaaaaa1-0000-4000-8000-000000000001",
    user_id: HARNESS_USER_ID,
    content: "Morning fog on the river. Waited forty minutes for the boat to cross the light.",
    image_url: sized(1, 1800, 1200, "3:2"),
    image_urls: [sized(1, 1800, 1200, "3:2")],
    thumbnail_urls: [sized(1, 1800, 1200, "3:2")],
    privacy: "public",
    created_at: "2026-08-14T04:30:00.000Z",
    author_name: FIXTURE_NAMES[0],
    author_avatar: fixtureImage(3),
    author_handle: "avijit",
    like_count: 12840, // five digits: the counter's widest realistic case
    comment_count: 312,
    share_count: 41,
    is_liked: true,
    likes_count: 12840,
    comments_count: 312,
    shares_count: 41,
    categories: ["street"],
  },
  {
    id: "aaaaaaa1-0000-4000-8000-000000000002",
    user_id: "22222222-2222-4222-8222-222222222222",
    // No spaces anywhere: the one string that cannot wrap, and therefore the
    // one that pushes a card wider than a 360px screen if anything is missing
    // an overflow rule.
    content: "Untitled_series_seventeen_finalexport_v3_lightroom_classic_export_full.jpg",
    image_url: sized(2, 1200, 1500, "4:5"),
    image_urls: [sized(2, 1200, 1500, "4:5")],
    thumbnail_urls: [sized(2, 1200, 1500, "4:5")],
    privacy: "public",
    created_at: "2026-08-13T18:05:00.000Z",
    author_name: FIXTURE_NAMES[1],
    author_avatar: null,
    author_handle: "ranjana",
    like_count: 3,
    comment_count: 0,
    share_count: 0,
    is_liked: false,
    likes_count: 3,
    comments_count: 0,
    shares_count: 0,
    categories: ["portrait"],
  },
  {
    id: "aaaaaaa1-0000-4000-8000-000000000003",
    user_id: "33333333-3333-4333-8333-333333333333",
    content: "",
    // A four-photo album whose cover is a panorama — the frame rule clamps at
    // 1.91:1, so this is where a photo is allowed to be letterboxed.
    image_url: sized(4, 2400, 900, "pano"),
    image_urls: [
      sized(4, 2400, 900, "pano"),
      sized(5, 1200, 1500, "4:5"),
      sized(6, 1800, 1200, "3:2"),
      sized(7, 1500, 1500, "1:1"),
    ],
    thumbnail_urls: [
      sized(4, 2400, 900, "pano"),
      sized(5, 1200, 1500, "4:5"),
      sized(6, 1800, 1200, "3:2"),
      sized(7, 1500, 1500, "1:1"),
    ],
    privacy: "public",
    created_at: "2026-08-12T07:00:00.000Z",
    author_name: FIXTURE_NAMES[2],
    author_avatar: fixtureImage(9),
    author_handle: "liwei",
    like_count: 87,
    comment_count: 9,
    share_count: 2,
    is_liked: false,
    likes_count: 87,
    comments_count: 9,
    shares_count: 2,
    categories: ["landscape", "wildlife"],
  },
];

/**
 * THE TABLE IS `post_comments`, NOT `comments`.
 *
 * The first draft of this file guessed `comments` from the UI wording. Nothing
 * ever read it — and nothing said so, because a fixture nobody asks for is
 * silent. The loud NO-FIXTURE path named the real table on the first run of
 * `screen-post-detail`. Kept as a note because it is the exact reason that
 * path exists.
 */
export const postComments = [
  {
    id: "ccccccc1-0000-4000-8000-000000000001",
    post_id: posts[0].id,
    user_id: "22222222-2222-4222-8222-222222222222",
    content: "The tonality here is remarkable. What were you shooting at?",
    created_at: "2026-08-14T05:10:00.000Z",
    updated_at: "2026-08-14T05:10:00.000Z",
    parent_id: null,
    is_pinned: false,
    author_name: FIXTURE_NAMES[1],
    author_avatar: null,
    author_handle: "ranjana",
  },
  {
    id: "ccccccc1-0000-4000-8000-000000000002",
    post_id: posts[0].id,
    user_id: HARNESS_USER_ID,
    content: "f/8, 1/250. Thank you.",
    created_at: "2026-08-14T05:40:00.000Z",
    updated_at: "2026-08-14T05:40:00.000Z",
    // A reply, so the threaded indent is in the picture and not only the
    // flat case — indentation at 360px is where a comment thread breaks.
    parent_id: "ccccccc1-0000-4000-8000-000000000001",
    is_pinned: false,
    author_name: FIXTURE_NAMES[0],
    author_avatar: fixtureImage(3),
    author_handle: "avijit",
  },
];

/* ───────────────────────────────────────────────────────────────────────────
 * Rows added because a REAL SCREEN ASKED FOR THEM. Every entry below appeared
 * first as `[harness] NO FIXTURE for …` in a capture run; none was written by
 * reading the code and guessing what might be needed.
 * ─────────────────────────────────────────────────────────────────────────── */

/**
 * `profiles_public_data` is the view nearly every screen reads — the name, the
 * avatar and the badges beside a photograph. Its columns are a superset of
 * `profiles`, so it is derived from the same people rather than invented
 * separately: two lists of the same members that could drift apart is a bug
 * waiting to be photographed as a feature.
 */
export const profilesPublicData = profiles.map((p, i) => ({
  id: p.id,
  full_name: p.full_name,
  username: p.username,
  /*
   * C-84 / F-95 — CARRIED, and its absence was a real blind spot.
   *
   * The source rows above have always given every member a custom_url. This
   * DERIVED projection never copied it, so every screen reading
   * profiles_public_data saw undefined and only the no-handle fallback was ever
   * exercised. Harmless while a missing handle only meant "fall back to the id
   * url"; not harmless after F-95, where it means every profile link in every
   * scene renders as plain text — which is exactly what the UI gate reported on
   * e3160bf as three anchors "gone" on screen-post-detail and a vanished QR
   * card on screen-profile.
   *
   * On staging 513 of 513 members carry a handle. A fixture in which none does
   * is not a conservative fixture, it is the wrong one.
   */
  custom_url: p.custom_url,
  avatar_url: p.avatar_url,
  bio: p.bio,
  /*
   * THE TWO MODERATION FLAGS, ADDED 2026-09-07 — and their absence hid a whole
   * page.
   *
   * `profiles_public_data` really does carry these (types.ts:4097-4098), and
   * Discover.tsx filters on BOTH: `.eq("is_suspended", false)
   * .eq("is_banned", false)` — BUG-088, banned members must not surface there.
   * The harness's filter drops any row that does not carry the key at all, so
   * every profile was filtered out and `screen-discover` photographed "No
   * people found matching your criteria" — a tidy empty state, which is the
   * exact lie fakeBackend.ts's own header warns about, produced by a fixture
   * that was a column short rather than by anything wrong with the page.
   *
   * `false` is the state 511 of 513 staging members are in; a fixture where
   * nobody is visible is not the conservative choice, it is the wrong shape.
   */
  is_suspended: false,
  is_banned: false,
  portfolio_url: i === 0 ? "https://example.test/avijit" : null,
  photography_interests: i === 0 ? ["street", "portrait"] : [],
  facebook_url: null,
  instagram_url: i === 0 ? "https://instagram.test/avijit" : null,
  created_at: "2026-01-05T00:00:00.000Z",
  // Fixed, never "now": a relative "active 3 minutes ago" would make two runs
  // of the same scene render different words.
  last_active_at: "2026-08-15T08:30:00.000Z",
}));

/**
 * Site settings. Left as an EMPTY set of rows for the keys the harness does
 * not configure, which is a deliberate choice with a consequence worth stating:
 * the screens are photographed on their DEFAULT branding path — the built-in
 * `SYSTEM_PAGES` menu and the bundled logo. The admin-configured logo and
 * custom navigation are NOT covered here and remain device/staging questions.
 *
 * ONE ROW, added 2026-10-12 with server conversion: `video_conversion`, exactly
 * as migration 20261012_0002 leaves every lane ("device", nobody's edit yet).
 * Only Admin → Video Conversion and the video composer read it, and "device"
 * is what they already assumed without it, so no other scene changes.
 */
export const siteSettings: Array<{ key: string; value: unknown; updated_at?: string; updated_by?: string | null }> = [
  { key: "video_conversion", value: "device", updated_at: "2026-10-12T12:40:49.000Z", updated_by: null },
  // 7850 pictures (?adminpush=1): the notification centre on, as on live since N8.
  ...(typeof location !== "undefined" && location.search.includes("adminpush=1")
    ? [{ key: "notif_centre_ui", value: "on" as unknown, updated_at: "2026-12-06T00:00:00.000Z", updated_by: null }]
    : []),
];

/**
 * The audit trail of that row (audit_site_settings → db_audit_logs): its one
 * INSERT, by the migration (no member), so the admin page's History is drawn
 * with a real entry rather than its empty state.
 */
export const dbAuditLogs = [
  {
    id: "a1", table_name: "site_settings", row_id: "video_conversion", operation: "INSERT",
    created_at: "2026-10-12T12:40:49.000Z", changed_by: null, old_data: null,
    new_data: { key: "video_conversion", value: "device", updated_by: null },
  },
];

/*
 * ── THE HOME PAGE (/home), added 2026-10-13 ─────────────────────────────────
 * The first scene to mount it (screen-home-server-card, the bottom dock).
 * Each source is answered with rows shaped exactly as its query reads them,
 * because the populated page is what members see: an empty hero, gallery or
 * "Photo of the day" shows "Coming Soon" placeholders that no production visit
 * meets. Images are the harness's own fixtures — no network.
 */
const HOME_FIX = "/src/uiharness/fixtures";

/** Index.tsx: hero_banners · id, title, category, image_url, sort_order · is_active. */
export const heroBanners = [
  { id: "hero-1", title: "Monsoon over the Hooghly", category: "Landscape", image_url: `${HOME_FIX}/land-w1500h1000.svg`, sort_order: 1, is_active: true },
  { id: "hero-2", title: "Kumartuli at dusk", category: "Street", image_url: `${HOME_FIX}/port-w1000h1250.svg`, sort_order: 2, is_active: true },
];

/** Index.tsx: portfolio_images · the home gallery, visible ones only. */
export const portfolioImages = ["land-w1500h1000", "port-w1000h1250", "tall-w900h1600", "land-w1500h1000", "port-w1000h1250", "pano-w6000h1000"]
  .map((file, i) => ({
    id: `portfolio-${i + 1}`, title: `Selected work ${i + 1}`, category: i % 2 ? "Street" : "Landscape",
    image_url: `${HOME_FIX}/${file}.svg`, thumbnail_url: `${HOME_FIX}/${file}.svg`, sort_order: i + 1,
    is_pinned: i === 0, is_trending: i === 1, view_count: 1200 - i * 90, active_from: null, active_until: null, is_visible: true,
  }));

/** PhotoOfTheDay.tsx: photo_of_the_day · active ones, newest featured_date first. */
export const photoOfTheDay = [
  { id: "potd-1", image_url: `${HOME_FIX}/land-w1500h1000.svg`, thumbnail_url: `${HOME_FIX}/land-w1500h1000.svg`, title: "Fog lifting off the ghats",
    photographer_name: "Avijit Sheel", description: "Shot at first light from the Howrah side.", featured_date: "2026-10-12", is_active: true },
];

/** FeaturedArtist.tsx: featured_artists · the latest active one (limit 1). */
export const featuredArtists = [
  { id: "fa-1", title: "Seeing the city slowly", slug: "seeing-the-city-slowly", excerpt: "A decade of walking Kolkata with one 50mm lens.",
    cover_image_url: `${HOME_FIX}/port-w1000h1250.svg`, artist_name: "Somnath Roy", artist_avatar_url: null, is_active: true, published_at: "2026-10-01T00:00:00.000Z" },
];

/** useChatSession: faq_entries · what "Ask anything" can answer without a person. */
export const faqEntries = [
  { id: "faq-1", question: "How do I enter a competition?", answer: "Open Compete, choose a competition and upload your photographs.", keywords: ["competition", "enter"], is_active: true },
  { id: "faq-2", question: "What size can a photograph be?", answer: "Up to 20 MB; we keep the original and make smaller copies for the feed.", keywords: ["size", "upload"], is_active: true },
];

/**
 * get_top_contributors_v3 · scores strictly descending (the bar scales by rank 1).
 * The two fixture members WITHOUT a photograph, on purpose: this card's avatar
 * is `loading="lazy"` and the card draws only when its data arrives, which can
 * be after the sweep's lazy-image scroll pass — a photo would then be "not
 * rendered" on some runs and not others. The initials fallback is drawn every
 * run; photographed avatars are covered by every other signed-in scene.
 */
export const topContributors = [
  { user_id: "22222222-2222-4222-8222-222222222222", rank_position: 1, contributor_score: 412, recent_score: 128 },
  { user_id: "55555555-5555-4555-8555-555555555555", rank_position: 2, contributor_score: 301, recent_score: 96 },
];

/** Categories drive the feed's filter row: enough of them to overflow 360px,
 *  which is the only interesting question the row asks. */
export const categories = [
  { slug: "street", name: "Street", icon_name: "Footprints", sort_order: 1, is_active: true },
  { slug: "portrait", name: "Portrait", icon_name: "User", sort_order: 2, is_active: true },
  { slug: "landscape", name: "Landscape", icon_name: "Mountain", sort_order: 3, is_active: true },
  { slug: "wildlife", name: "Wildlife", icon_name: "Bird", sort_order: 4, is_active: true },
  { slug: "architecture", name: "Architecture", icon_name: "Building2", sort_order: 5, is_active: true },
  { slug: "documentary", name: "Documentary", icon_name: "Newspaper", sort_order: 6, is_active: true },
];

/**
 * An ordinary member, not an admin. Deliberate: an admin session would render
 * controls no member ever sees and hide the layout that most of them do.
 */
export const userRoles = [{ user_id: HARNESS_USER_ID, role: "member" }];

/** The harness member follows one of the other two. */
export const follows = [
  { follower_id: HARNESS_USER_ID, following_id: "33333333-3333-4333-8333-333333333333" },
];

/** One post already reacted to by this member — so the "liked" state of the
 *  reaction control is in the picture, not only the resting state. */
export const postReactions = [
  { post_id: posts[0].id, user_id: HARNESS_USER_ID, reaction_type: "like" },
  { post_id: posts[0].id, user_id: "22222222-2222-4222-8222-222222222222", reaction_type: "love" },
];

/**
 * No advertisement. Stated rather than left implicit: the ad slots collapse,
 * and a collapsed slot that leaves a gap behind it is exactly the kind of
 * fault worth seeing. The filled slot has its own component scene.
 */
export const adCreatives: unknown[] = [];

/**
 * The `dashboard-init` edge function's payload, shaped from its own
 * `/* ── 4. Build response ── *`/` block. The sidebar lists are empty on
 * purpose — competitions, courses and journal each have their own scenes, and
 * a sidebar full of invented competitions would make every feed screenshot a
 * picture of the sidebar instead of the feed.
 */
export const dashboardInit = {
  settings: {},
  profiles: profilesPublicData,
  // { member id: [roles] } — exactly what dashboard-init sends. It was the user_roles ROWS, which made
  // preSeedCaches throw (seedAdminIds), so every harness scene called dashboard-init twice (retry) and
  // re-read user_roles / is_banned itself (N3 request count, 23 Nov).
  roles: Object.fromEntries(userRoles.map((r) => [r.user_id, userRoles.filter((x) => x.user_id === r.user_id).map((x) => x.role)])),
  badges: [],
  user_meta: { is_banned: false, notification_sound_enabled: true },
  sidebar: {
    competitions: [],
    courses: [],
    journal: [],
    /*
     * F-98c source FIVE-B — this was `[]`, so the Winners card in the right
     * sidebar rendered "No winners yet" in every scene and the dead
     * photographer name inside it could not be photographed or walked. Same
     * fault as the three lists above, one card over.
     *
     * Shaped exactly as dashboard-init/index.ts builds a winner, INCLUDING
     * user_custom_url, which that file now carries.
     */
    winners: profiles.slice(0, 2).map((p, i) => ({
      id: `winner-${i}`,
      title: i === 0 ? "Monsoon Light" : "Harbour at Dawn",
      photos: [],
      /*
       * ⚠ A REAL PLACEMENT STRING, NOT A NUMBER.
       *
       * This said `i + 1` and it took the whole app down: FeedRightSidebar's
       * placementIcon() calls placement.toLowerCase(), so a number threw
       * `p.toLowerCase is not a function` during render and EVERY scene with a
       * right sidebar came back blank — 16 elements, zero anchors. The probe
       * reported those pages as EMPTY, a cheerful zero, which is how it went
       * unnoticed for several sweeps.
       *
       * dashboard-init's Q6 filters
       *   .in("placement", ["gold","silver","bronze","winner","1st","2nd","3rd"])
       * so those seven strings are the only values that can ever arrive. A
       * fixture is the shape production sends; inventing a value it cannot send
       * is not a conservative test, it is a different program.
       */
      placement: i === 0 ? "gold" : "silver",
      competition_title: "Monsoon 2026",
      user_id: p.id,
      user_name: p.full_name,
      user_avatar: p.avatar_url,
      user_custom_url: p.custom_url,
    })),
    trending: [],
    /*
     * F-98c source FOUR — these were `[]`, and the auditor's wire capture on
     * 2026-09-05 showed staging returning them empty too. An empty array has no
     * shape, so the photographer's name could not be observed by the page, by
     * the probe, or by him. UNMEASURED, NOT GREEN — his words, and they are the
     * whole lesson of the day.
     *
     * Shaped exactly as dashboard-init's toVotingPhoto() builds a row,
     * INCLUDING photographer_handle, which that function now carries.
     *
     * ⚠ THIS STILL DOES NOT RENDER THE NAME. "by <photographer>" lives in
     * CompetitionLightbox, which exists only after a click, so no still
     * screenshot of any scene contains it. Recorded as an open coverage hole
     * rather than counted as covered — see the PR.
     */
    voting_entries: profiles.slice(0, 2).map((p, i) => ({
      id: `entry-${i}`,
      entry_id: `entry-${i}`,
      title: i === 0 ? "Monsoon Light" : "Harbour at Dawn",
      entry_title: i === 0 ? "Monsoon Light" : "Harbour at Dawn",
      /*
       * fixtureImage(), NOT AN INVENTED PATH.
       *
       * This said `/photos/fixture-${i}.jpg`, a URL that does not exist, and
       * the UI gate reported "images not rendered" on SIX SCENES THAT WERE
       * PASSING BEFORE I TOUCHED THEM — post-detail, profile, wall, wall-about,
       * wall-visitor and winners. I damaged six to add one. Same class as
       * writing a number where the app expected a placement string, three hours
       * later, in the same file. The helper has always been there.
       */
      photo_url: fixtureImage(20 + i, "ENTRY"),
      photo_index: 0,
      total_photos: 1,
      competition_id: "comp-1",
      competition_title: "Monsoon 2026",
      user_id: p.id,
      photographer_name: p.full_name,
      photographer_handle: p.custom_url,
      vote_count: 3 - i,
      user_voted: false,
      created_at: "2026-09-01T00:00:00.000Z",
    })),
    /*
     * The SAME rows as voting_entries. dashboard-init builds voting_thumbnails
     * as the first six photos of the same set (recentPhotos), so a fixture that
     * left this empty while filling the other was modelling a payload the
     * server does not send. The auditor's wire capture showed staging
     * returning BOTH empty, which is why neither could be observed.
     */
    voting_thumbnails: profiles.slice(0, 2).map((p, i) => ({
      id: `entry-${i}`,
      entry_id: `entry-${i}`,
      title: i === 0 ? "Monsoon Light" : "Harbour at Dawn",
      entry_title: i === 0 ? "Monsoon Light" : "Harbour at Dawn",
      /*
       * fixtureImage(), NOT AN INVENTED PATH.
       *
       * This said `/photos/fixture-${i}.jpg`, a URL that does not exist, and
       * the UI gate reported "images not rendered" on SIX SCENES THAT WERE
       * PASSING BEFORE I TOUCHED THEM — post-detail, profile, wall, wall-about,
       * wall-visitor and winners. I damaged six to add one. Same class as
       * writing a number where the app expected a placement string, three hours
       * later, in the same file. The helper has always been there.
       */
      photo_url: fixtureImage(20 + i, "ENTRY"),
      photo_index: 0,
      total_photos: 1,
      competition_id: "comp-1",
      competition_title: "Monsoon 2026",
      user_id: p.id,
      photographer_name: p.full_name,
      photographer_handle: p.custom_url,
      vote_count: 3 - i,
      user_voted: false,
      created_at: "2026-09-01T00:00:00.000Z",
    })),
    /*
     * F-98b — THESE THREE WERE EMPTY, AND THAT IS WHY FIVE DEAD NAMES SHIPPED.
     *
     * The right sidebar rendered "No suggestions yet" in every scene, so the UI
     * gate had never once photographed a sidebar member and no probe could walk
     * a name that was not there. An empty fixture is not a conservative
     * fixture — it is a surface the instruments cannot see.
     *
     * F-98c — THEY NOW CARRY custom_url, AND THAT IS NOT THE FIXTURE GOING
     * SOFT. It previously omitted the handle on purpose, to mirror
     * dashboard-init/index.ts, which built each person as
     * { id, full_name, avatar_url, mutual_count } and dropped it. The auditor
     * traced the dead names to that omission on 2026-09-05 and the server was
     * fixed at the source: the Q11 select now asks for custom_url and both
     * literals carry it. A fixture's only job is to be the shape production
     * sends, so it changed with production. Keeping the old shape would now be
     * the fixture LYING in the other direction — testing a payload the server
     * no longer emits, which is how the harness came to model a sidebar nobody
     * ships.
     *
     * The handle is deliberately present on EVERY person here. A member with no
     * handle is a real state, but it belongs in a unit test where the assertion
     * can name it; in a rendered scene it is indistinguishable from the
     * regression this fixture exists to catch.
     */
    milestones: profiles.slice(0, 2).map((p) => ({
      id: p.id,
      full_name: p.full_name,
      avatar_url: p.avatar_url,
      custom_url: p.custom_url,
    })),
    birthdays: profiles.slice(1, 3).map((p) => ({
      id: p.id,
      full_name: p.full_name,
      avatar_url: p.avatar_url,
      custom_url: p.custom_url,
    })),
    suggestions: profiles.slice(0, 3).map((p) => ({
      id: p.id,
      full_name: p.full_name,
      avatar_url: p.avatar_url,
      custom_url: p.custom_url,
      mutual_count: 0,
    })),
  },
  user_id: HARNESS_USER_ID,
  cached: false,
};

/**
 * The wall's own sections, each asked for by `screen-profile` on its first run.
 *
 * All four are EMPTY BY DESIGN and the reason is the same one: they are
 * OPTIONAL sections a member fills in over time, and the state that must look
 * right for everybody on day one is the state without them. A wall carrying
 * five certificates, three albums and a highlights ring is a different
 * screenshot, and it belongs in its own scene rather than being the default
 * every other check is read through.
 *
 * They are declared in fixtureRoutes' EMPTY_BY_DESIGN rather than here.
 */

/** One certificate, so the row is not always empty in every screenshot. */
export const certificates = [
  {
    id: "eeeeeee1-0000-4000-8000-000000000001",
    user_id: HARNESS_USER_ID,
    title: "Monsoon Open 2026 — Finalist",
    type: "competition",
    issued_at: "2026-07-20T00:00:00.000Z",
  },
];
