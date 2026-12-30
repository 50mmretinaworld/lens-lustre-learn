/**
 * Turning a Supabase request into a fixture answer.
 *
 * Deliberately small and deliberately literal. It is NOT a PostgREST
 * implementation: it understands `eq.` and `in.()` and nothing else. It answers
 * the shapes the screens ask for, and everything else falls through to the
 * loud "NO FIXTURE" path in fakeBackend.ts — which is how this list grew, from
 * measurement rather than from reading the code and guessing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DISTINCTION THAT MAKES THIS HONEST: **empty on purpose** vs **empty
 * because nobody wrote a fixture**.
 *
 * Both photograph identically — a tidy screen with nothing on it. One is a
 * state a real member sees (a new member has no stories, no gift, no pending
 * friend request); the other is the harness lying. So a table is either in
 * `TABLES` with rows, or in `EMPTY_BY_DESIGN` with a written reason, or it is
 * REPORTED. There is no fourth case, and "return [] and move on" is exactly the
 * shortcut that would make this whole harness worthless.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { unreadSampleOn, sampleUnreadGroups } from "./storySample";
import { badgeSampleOn, sampleBadgeRows } from "./badgeSample";

/** A4 sample switch: ?review=1 (under-review banner + admin Account Review rows). */
const reviewSampleOn = () => typeof location !== "undefined" && new URLSearchParams(location.search).get("review") === "1";
import { tagRenameOn, sampleTagProfiles, sampleStoryProfiles, storySampleOn, sampleBar, sampleHighlights, sampleUserStories, sampleComments, sampleViewers, sampleOlderComments } from "./storySample";
import { sampleHashtagInfo, sampleHashtagPosts } from "./hashtagSample";
import { answerInside, type FakeRoute } from "./fakeBackend";
import {
  adminUsersSampleOn, sampleSearchV3, samplePlatformCounts, sampleSearchV4, sampleFacets,
  sampleUserRoles, sampleUserBadges, sampleProfiles, sampleRoleDefinitions, sampleBadgeDefinitions,
} from "./adminUsersSample";
import { adminPushSampleOn, sampleAudience, sampleAutomations, sampleBroadcasts, samplePlaces, samplePushCompetitions, sampleSendResult } from "./adminPushSample";
import { adminJobsSampleOn, sampleJobsOverview, sampleJobsList } from "./adminJobsSample";
import {
  marketplaceSampleOn, sampleAdminCollections, sampleCollectionPick, sampleShopCollections, sampleShopSimilar, sampleAdminPhotos, sampleShopPhoto, sampleShopPhotos, sampleShopSeller, sampleShopTags, sampleAdminSellers, sampleMarketHistory, sampleMarketSettings, sampleMarketplaceFeatureState,
  MARKET_PAGE_RPCS,
  sampleMyPhotos, sampleMySellerRows, sampleMyPhotoStats, samplePurchases, sampleMySales, sampleTeamNews,
} from "./marketplaceSample";
import { MARKET_MONEY_RPCS } from "./marketplaceMoneySample";
import { answerJournal } from "./journalSample";
import { sampleMessageBroadcasts, sampleBroadcastReport, sampleBroadcastRecipients, sampleBroadcastAudience } from "./adminBroadcastsSample";
import { adminMessagesSampleOn, sampleMessageAdminState, sampleWordRules, sampleReports, sampleWatchlist, sampleMemberSearch, sampleProfileSearch } from "./adminMessagesSample";
import { messagesFlag, messagesSampleOn, sampleConversations, sampleThread, sampleUnread } from "./messagesSample";
import {
  HARNESS_USER_ID, fixtureImage,
  adCreatives, categories, certificates, dashboardInit, dbAuditLogs, faqEntries, featuredArtists, follows, heroBanners,
  photoOfTheDay, portfolioImages, posts, postComments, postReactions, profiles, profilesPublicData, siteSettings,
  topContributors, userRoles,
} from "./fixtures";

/** ?trending=1 (Trending card scene): twice the posts, so the feed reaches the card below its 4th post. Other scenes: unchanged. */
const feedPosts = () => (typeof location !== "undefined" && location.search.includes("trending=1")
  ? [...posts, ...posts.map((p, i) => ({ ...p, id: p.id.slice(0, -3) + String(900 + i) }))]
  : posts);

/** Tables answered with rows. */
const TABLES: Record<string, unknown[]> = {
  profiles,
  profiles_public_data: profilesPublicData,
  posts,
  post_comments: postComments,
  certificates,
  site_settings: siteSettings,
  categories,
  user_roles: userRoles,
  follows,
  post_reactions: postReactions,
  ad_creatives: adCreatives,
  /** Admin → Video Conversion's History (2026-10-12): the setting's one migration INSERT. */
  db_audit_logs: dbAuditLogs,
  /** The home page's own sources (2026-10-13, screen-home-server-card) — see fixtures.ts. */
  hero_banners: heroBanners,
  portfolio_images: portfolioImages,
  photo_of_the_day: photoOfTheDay,
  featured_artists: featuredArtists,
  faq_entries: faqEntries,
  /**
   * The profile header's follower/following counts, added 2026-08-16 with the
   * Instagram-style header. Deliberately FOUR-DIGIT and uneven: a fixture of
   * 0 and 0 would photograph as "0 0" and prove nothing about whether the row
   * still aligns once real numbers arrive. 1,204 is wide enough to push the
   * columns apart and to exercise `toLocaleString`'s separator.
   */
  profile_stats: [
    { user_id: HARNESS_USER_ID, followers_count: 1204, following_count: 87, friends_count: 41 },
  ],
};

/**
 * Empty because that is a REAL state, each with the reason it is real. Read
 * these before adding to them: the bar is "a member genuinely sees this", not
 * "I did not want to write the fixture".
 */
const EMPTY_BY_DESIGN: Record<string, string> = {
  // A member with no unseen story ring — the commonest state by far, and the
  // one where the feed's top strip must collapse cleanly rather than leave a
  // gap. Worth photographing precisely because it is the default.
  stories: "a member with no active stories; the ordinary case",
  // Nobody has asked to be friends this minute.
  // Nobody has blocked anyone — the ordinary state; the feed filter is a no-op.
  user_blocks: "a member who has blocked nobody; the ordinary case",
  friendships: "no pending request and no accepted edge in this fixture set",
  // "Your account" home (Owner 30 Nov 2026) shows Profile insights, which COUNT these two tables (HEAD requests).
  // Zero is the honest state for the harness member: nobody has opened the profile and they have reacted to nothing.
  profile_views: "nobody has viewed the harness member's profile yet; insights show 0",
  image_reactions: "the harness member has reacted to no photos; insights show 0",
  /*
   * ── post_videos, added 2026-10-10 with VID-1 part 2 (#385). ───────────────
   *
   * useFeedQuery now asks post_videos for every page of posts, and the gate
   * said so: "NO FIXTURE for GET /rest/v1/post_videos?…" on screen-feed and
   * journey-create-from-feed, every viewport (UI gate run 2026-10-10 03:23 UTC).
   *
   * EMPTY IS THE REAL STATE: every post in this fixture set is a photo post, and
   * a photo post has no post_videos row. The video_posts switch is Off on both
   * lanes (R-102/R-103), so this is also what every member's feed returns today.
   * The 9:16 video card is NOT photographed by this answer — it earns its own
   * scene (with a ready video, a poster and a play-token answer) rather than
   * changing the default feed every other scene is read through.
   */
  post_videos: "every fixture post is a photo post; video_posts is Off on both lanes",
  /*
   * ── /dashboard's THREE, added 2026-09-06 with screen-dashboard. ──────────
   *
   * The scene was added without these and the gate said so, three times per
   * viewport: "NO FIXTURE for GET /rest/v1/role_applications…", "…competitions
   * ?status=eq.upcoming…", "…course_enrollments…". A screen rendering with
   * missing data is not a screen that has been checked, and the harness is
   * emphatic about that on purpose.
   *
   * EMPTY IS THE HONEST ANSWER FOR ALL THREE, and empty is a real state rather
   * than an absence: a member who has applied for no role, entered no upcoming
   * competition, and enrolled in no course is the state EVERY new member is in,
   * and it is the layout that has to hold up without a single card to hang on.
   * If a populated version of any of them is ever worth photographing it earns
   * its own scene rather than becoming the default everything else is read
   * through.
   */
  role_applications: "a member who has not applied for a role — every new member",
  /*
   * ⚠ THE TABLE, NOT THE SIDEBAR. dashboard-init already supplies
   * sidebar.competitions, and that is what every other scene reads. Dashboard
   * ALSO queries the competitions table directly for `status=eq.upcoming`, and
   * that path had no fixture. Empty is the honest answer: between competitions
   * is a real and frequent state, and the dashboard must look right in it.
   */
  competitions: "no upcoming competition; the between-competitions state",
  course_enrollments: "a member enrolled in no course; the empty-state layout",
  // No unread gift. The banner it drives is a competition/credit feature and
  // has its own component scenes.
  gift_announcements: "no unread gift credit",
  // Drafts and shares are per-member history; a fresh account has neither.
  post_drafts: "a member who has not saved a draft",
  post_shares: "a member who has not reshared anything",
  // Nobody is tagged in the fixture posts, so the tag pill row is absent —
  // which is the state that must not leave a stray margin behind.
  post_tags: "no tagged members in the fixture posts",
  // No badges: the name row must line up without one. The badge row itself is
  // covered by its own component scene.
  user_badges: "no badges, so the name row is checked without them",
  // ── The wall's optional sections. Each is something a member fills in over
  //    time, and the state that must look right for EVERYBODY on day one is
  //    the state without it. A wall carrying three albums, a highlights ring
  //    and a row of featured photographs is a different screenshot and belongs
  //    in its own scene — not as the default every other check is read through.
  featured_photos: "a member who has not featured any photograph yet",
  premium_featured_posts: "no member has marked a Featured photo; the grid keeps its own order",
  photo_albums: "no albums; the wall's default single-grid state",
  highlights: "no highlights ring, which is what a new wall looks like",
  // Nobody has reacted to a comment. The reaction pill is absent, which is the
  // state where a stray margin under a comment would show.
  post_comment_reactions: "no reactions on the fixture comments",
  // The badge CATALOGUE is admin-curated content; with no member holding a
  // badge (`user_badges` above) an empty catalogue renders identically and
  // keeps the two consistent.
  badge_definitions: "no badges are held, so the catalogue is not consulted",
  /**
   * A member who has never opened this screen has NO ROW —
   * `useNotificationPreferences` returns `DEFAULTS` for exactly that case, and
   * those defaults match the columns' own `NOT NULL DEFAULT true`. So an empty
   * answer here is not a gap: it is the commonest real state, and the one
   * where every switch should read "on".
   */
  notification_preferences: "no saved row; the hook's DEFAULTS path, which every new member takes",
  /**
   * ── The wall's THREE AUTHORED SECTIONS, added 2026-08-19. ────────────────
   *
   * Until today these three had no fixture at all, so every wall scene
   * photographed itself while shouting "NO FIXTURE" into a console nobody was
   * reading — 132 errors across four wall scenes, and the sweep had been
   * failing on them long enough that its red had stopped meaning anything.
   * That is the same rot this file's header warns about, arriving by the other
   * door: not a screen quietly empty, but a checker permanently red.
   *
   * They are empty for the same reason `featured_photos`, `photo_albums` and
   * `highlights` above are: each is something a member accumulates over time,
   * and the state that must look right for EVERY member on day one is the
   * state without it. A wall carrying competition placements, published
   * articles and a course row is a genuinely different screenshot and deserves
   * its own scene rather than being the default every other check is read
   * through.
   */
  competition_entries: "a member who has not entered a competition; the day-one wall",
  journal_articles: "a member who has published no articles; the wall's default",
  courses: "a member who teaches no courses; the wall's default",
};

/**
 * Stored procedures, by name. Filled from what the screens actually called —
 * an unknown name is reported, not answered.
 */
const RPCS: Record<string, (body: Record<string, unknown>, params: URLSearchParams) => unknown> = {
  /**
   * Photo plan 20261110_0109: the OLD photos' credited copies (the web's save
   * target). EMPTY IS A REAL STATE: no copy recorded yet (every lane before
   * the worker runs) — the save then gets the original, as before. The
   * photofeed harness answers it with a real copy (?old=1).
   */
  post_photo_credit_for: () => [],
  /**
   * THE FEED ITSELF. Every post a member sees comes through here — which is
   * why the harness answering it with `[]` produced a perfectly tidy
   * "No posts yet" screen and reported no problem at all.
   *
   * The rows it returns carry the author's name and avatar welded on
   * (migration 20260813171159), and `useFeedQuery` detects that by the SHAPE of
   * the first row — `"author_name" in first`. So the fixture must carry those
   * columns or the harness would silently photograph the OLD code path.
   */
  get_broadcast_feed: () => feedPosts(),
  /** S6-a · the same fixed list by cursor (feed_pos = the delivery position the client pages from). */
  get_feed_page: (body) => feedPosts().map((p, i) => ({ source: null, caught_up_after: false, ...p, feed_pos: Number(body._after ?? 0) + i + 1 })),
  /** The hashtag page's banned/suspended authors: nobody in the fixture set. */
  filter_moderated_user_ids: () => [],
  /** H1 hashtag page: header row (counts, follow, related) and the paged list (hashtagSample.ts, ?hashtag=1). */
  hashtag_page_info: (body) => sampleHashtagInfo(String(body._tag ?? "")),
  hashtag_page_posts: (body) =>
    body._cursor ? [] : sampleHashtagPosts(String(body._sort ?? "top")).map(({ page_cursor, ...post }) => ({ post, page_cursor })),
  follow_hashtag: () => null,
  unfollow_hashtag: () => null,

  /** The home page's Top Contributors card (2026-10-13): three ranked members of the fixture set. */
  get_top_contributors_v3: () => topContributors,

  /**
   * F-89 — A VANITY URL THAT RESOLVES TO NOTHING.
   *
   * Empty ON PURPOSE. CustomUrlProfile asks this first, gets no row, falls
   * through to the `profiles_public_data` ilike (also no match, since no
   * fixture profile carries that handle) and renders <NotFound /> IN PLACE at
   * the member's own typed path. That is the route the Owner photographed, and
   * it is a DIFFERENT route from the catch-all — so it needs its own scene
   * rather than being assumed equivalent to one.
   */
  resolve_custom_url: () => [],

  /**
   * ── THE MEDIA READ PATH (Item E), AND WHY THIS ONE IS EMPTY ON PURPOSE ───
   *
   * Every media surface now asks `post_media_for` for the page's photographs
   * and falls back to `posts.image_urls` for any post the media graph does not
   * hold. Empty here is therefore not a shrug — it is a state 57 of the 254
   * production posts are in RIGHT NOW (84 photographs), because the Phase 2
   * migration population was fenced to
   * `cdn.50mmretina.com/post-images/<owner>/posts/<file>` and those posts live
   * in six older path shapes.
   *
   * So these fixture posts are UNMIGRATED posts, and every screen below is
   * photographed on the legacy fallback — which is exactly the branch that
   * must never be removed, and the one whose loss would blank a fifth of the
   * platform. Delete the fallback and these scenes go blank; that is the
   * regression this fixture makes visible.
   *
   * It could not honestly return rows: `fixtureImage` produces `data:` URLs,
   * and a derivative path is a bucket-relative key that resolves against
   * cdn.50mmretina.com. Rows here would photograph broken images, which is a
   * state the app is never in. The migrated branch is proven instead where it
   * can be proven exactly — 27 unit tests over the shipped module, 19
   * mutations, and 228/228 resolved URLs measured against production.
   */
  post_media_for: () => [],

  /**
   * Real distinct-viewer counts. Zero is honest: no one has opened these
   * fixture posts, and "0 views" is what a just-published post shows.
   */
  get_post_view_counts: () => [],

  // Nobody holds a public role (judge, mentor) in this fixture set, so no role
  // badge appears beside a name — the state most names are in.
  get_public_role_user_ids: () => [],
  get_public_roles_for_users: () => [],

  // Magazine (20261201_7400): the `magazine` switch ships Off, so the menu shows no Magazine entry —
  // every existing scene renders exactly as before.
  magazine_open: () => false,

  // An inbox with nothing unread: the bell shows no dot, which is the layout
  // that must be right for the member who has just caught up.
  get_my_unread_notifications_grouped: () => (unreadSampleOn() ? sampleUnreadGroups() : []),

  /**
   * ── /notifications, AND THE FALSE GREEN IT ALMOST GAVE ME ────────────────
   *
   * screen-notifications was added on 2026-09-05 to measure F-98c's fix, and
   * this route was NOT. The gate said it plainly:
   *
   *   NO FIXTURE for POST /rest/v1/rpc/get_my_notifications_grouped
   *   — this screen is rendering with missing data
   *
   * Meanwhile the dead-name sweep reported "screen-notifications 9 live,
   * 0 dead" and I passed that number on as evidence. Those nine were the
   * SIDEBAR — People You May Know 3, winners 2, milestones 2, birthdays 2 —
   * and not one notification row had rendered. The scene was measuring
   * everything except the thing it was built for.
   *
   * So the rows are here, and they are shaped to exercise the phrase rather
   * than to look tidy:
   *   - two named actors plus a remainder, so ActorPhrase renders
   *     "A, B and N others" and each name must become its own link;
   *   - actor_usernames populated, because that is profiles.custom_url and the
   *     whole defect was that it arrived and was printed as text;
   *   - one actor with NO username, so the data-unlinked="missing" branch is
   *     rendered too rather than only reasoned about;
   *   - one impersonal type carrying no actor at all.
   */
  /**
   * VID-7 · `feature_allowed_me(_feature)`. Every switch ships Off, so the
   * harness answers false: the screens look exactly as they did before video
   * existed — which is the property the Off default promises. A scene that
   * wants the video button sets `window.__harnessFeatures = ["video_posts"]`.
   */
  // A4 account review. Default: an active member (no banner) — every existing
  // scene renders exactly as before. ?review=1: the member is under review
  // (banner shows) and the admin Account Review page has one row of each kind.
  // Admin → Users (scene screen-admin-users, adminUsersSample.ts): the current
  // list (v3 + platform counts) and the new table (v4 + facets), same members.
  admin_search_users_v3: (b) => (adminUsersSampleOn() ? sampleSearchV3(b) : []),
  admin_user_platform_counts: (b) => (adminUsersSampleOn() ? samplePlatformCounts(b) : []),
  admin_search_users_v4: (b) => (adminUsersSampleOn() ? sampleSearchV4(b) : []),
  // SQL 7200: v4's rows + last log-in / app version (sample: no phone reported, so "App" with no number)
  admin_search_users_v5: (b) => (adminUsersSampleOn() ? sampleSearchV4(b) : []),
  admin_user_facets: (b) => (adminUsersSampleOn() ? sampleFacets(b) : []),
  // Feed order switch (screen-admin-feed-order, 20261123_4600): the row as the
  // migration creates it (Off). ?mode=selected shows two members on the list.
  feature_admin_state: () => {
    if (marketplaceSampleOn()) return [sampleMarketplaceFeatureState()];
    const q =typeof location !== "undefined" ? new URLSearchParams(location.search).get("mode") : null;
    const mode = q === "selected" ? "selected" : q === "everyone" ? "everyone" : "off";
    const members = mode === "selected" ? [
      { user_id: "00000000-0000-4000-8000-0000000000a1", full_name: "Asha Rao", username: "asha.rao", avatar_url: null, added_at: "2026-11-23T09:05:00Z", note: null },
      { user_id: "00000000-0000-4000-8000-0000000000a2", full_name: "Vikram Sen", username: "vikram", avatar_url: null, added_at: "2026-11-23T09:06:00Z", note: null },
    ] : [];
    return [{
      feature: "feed_newest_first", mode, note: null, updated_at: "2026-11-23T09:00:00Z", key_configured: null, members,
      history: [{ at: "2026-11-23T09:00:00Z", actor: null, action: "mode", old: null, new: "off", user_id: null, note: "20261123_4600: switch created, Off (feed order = Fair mix for everyone)" }],
    }];
  },
  // PN3 push centre (screen-admin-push). Writes answer as the SQL would.
  admin_push_audience: (b) => (adminPushSampleOn() ? sampleAudience(b) : []),
  admin_push_broadcasts: (b) => (adminPushSampleOn() ? sampleBroadcasts(b) : []),
  admin_push_broadcast_save: (b) => (typeof b._id === "number" ? b._id : 101),
  admin_push_broadcast_schedule: (b) => (typeof b._at === "string" ? b._at : new Date().toISOString()),
  admin_push_broadcast_cancel: () => true,
  admin_push_broadcast_delete: () => true,
  // 7500: places, automatic messages
  admin_push_places: () => (adminPushSampleOn() ? samplePlaces() : []),
  admin_push_automations: () => (adminPushSampleOn() ? sampleAutomations() : []),
  admin_push_automation_save: () => true,
  admin_push_automation_run_now: () => "Sent to 3 new members",
  // J5a Job Engine page (screen-admin-jobs): read-only sample shaped like production 18 Nov.
  admin_jobs_overview: () => (adminJobsSampleOn() ? sampleJobsOverview() : { checked_at: null, switches: {}, kinds: [], alarms: [] }),
  admin_jobs_list: (b) => (adminJobsSampleOn() ? sampleJobsList(b) : []),
  // Photo Marketplace step 1 (screen-admin-marketplace, screen-marketplace-sell). Writes answer as the SQL would.
  admin_mp_sellers: (b) => (marketplaceSampleOn() ? sampleAdminSellers(b) : []),
  admin_mp_history: () => ({ rows: marketplaceSampleOn() ? sampleMarketHistory() : [], more: false, first: null }),
  admin_mp_copies: () => [],
  admin_mp_reports_list: () => ({ total: 0, counts: {}, rows: [] }),
  admin_mp_seller_decide: (b) => ({ approve: "approved", reject: "rejected", suspend: "suspended", reinstate: "approved" } as Record<string, string>)[String(b._decision)] ?? "pending",
  admin_mp_settings_update: (b) => ({ ...sampleMarketSettings, ...(b._patch as Record<string, unknown>), updated_at: new Date().toISOString() }),
  mp_seller_apply: () => "pending",
  // step 2 · photos (20261224_8010)
  mp_my_photos: () => (marketplaceSampleOn() ? sampleMyPhotos() : []),
  // Sell your photos (20261229_8340): own numbers, messages from the team, the sales the money strip reads
  mp_my_photo_stats: () => (marketplaceSampleOn() ? sampleMyPhotoStats() : []),
  mp_my_team_news: () => (marketplaceSampleOn() ? sampleTeamNews() : []),
  mp_my_sales: () => (marketplaceSampleOn() ? sampleMySales() : []),
  mp_photo_seen: () => true,
  mp_photo_category: () => null,
  admin_mp_photos: (b) => (marketplaceSampleOn() ? sampleAdminPhotos(b) : []),
  admin_mp_photo_decide: (b) => ({ approve: "live", reject: "rejected", remove: "removed" } as Record<string, string>)[String(b._decision)] ?? "review",
  mp_photo_update: () => "review",
  mp_photo_remove: () => "removed",
  mp_photo_sale: (b) => ({ state: b._state ?? "on_sale", by: null, note: null, limit: b._limit ?? null, sold: 6, status: b._state === "hidden" ? "hidden" : "live" }),
  mp_my_leave_counts: () => (marketplaceSampleOn() ? { sold: 3, unsold: 11 } : { sold: 0, unsold: 0 }),
  mp_my_purchases: () => (marketplaceSampleOn() ? samplePurchases() : []),
  // Card Design (20261229_8230): the card view is saved as the SQL answers it
  mp_photo_card: (b) => ({ view: b._view ?? null, auto: b._auto ?? null }),
  mp_photo_card_all: () => 3,
  mp_card_auto_fill: (b) => (Array.isArray(b._items) ? b._items.length : 0),
  mp_my_card: () => ({ usual: null }),
  admin_mp_card_missing: () => [],
  // step 3 · shop (20261224_8020)
  mp_shop_open: () => marketplaceSampleOn(),
  mp_shop_public: () => false,
  mp_shop_photos: (b) => (marketplaceSampleOn() ? sampleShopPhotos(b) : []),
  mp_shop_photo: (b) => (marketplaceSampleOn() ? sampleShopPhoto(b) : []),
  mp_shop_seller: (b) => (marketplaceSampleOn() ? sampleShopSeller(b) : []),
  mp_shop_tags: () => (marketplaceSampleOn() ? sampleShopTags() : []),
  // filters, similar photos, collections (20261226_8120)
  mp_shop_similar: (b) => (marketplaceSampleOn() ? sampleShopSimilar(b) : []),
  mp_shop_collections: (b) => (marketplaceSampleOn() ? sampleShopCollections(b) : []),
  admin_mp_collections: () => (marketplaceSampleOn() ? sampleAdminCollections() : []),
  admin_mp_collection_pick: (b) => (marketplaceSampleOn() ? sampleCollectionPick(b) : []),
  admin_mp_collection_save: (b) => b._id ?? "00000000-0000-4000-8000-0000000000c9",
  admin_mp_collection_delete: () => null,
  // the shop page an admin edits, the front page's parts, Admin → Marketplace's pages (20261228_8160, 8170, 8180)
  ...MARKET_PAGE_RPCS,
  // Admin → Marketplace Orders, Coupons, money, Sales box (20261229_8270)
  ...MARKET_MONEY_RPCS,
  // M8b Messages admin page (screen-admin-messages*). Reads answer from the sample; writes answer as the SQL would.
  message_admin_state: () => (adminMessagesSampleOn() ? sampleMessageAdminState() : { mode: "allowed_selected", groups_enabled: false, updated_at: null, members: [], rules: [], log: [] }),
  admin_message_word_rules: () => (adminMessagesSampleOn() ? sampleWordRules() : []),
  admin_message_reports: (b) => (adminMessagesSampleOn() && b._status !== "done" ? sampleReports() : []),
  admin_message_watchlist: () => (adminMessagesSampleOn() ? sampleWatchlist() : []),
  admin_message_report_done: () => true,
  message_report: () => true,
  admin_message_member_search: (b) => (adminMessagesSampleOn() ? sampleMemberSearch(b) : { total: 0, counts: { all: 0, active: 0, reported: 0, paused: 0, listed: 0 }, rows: [] }),
  // M12 Broadcast (screen-admin-messages ?tab=broadcast). Reads answer from the sample; writes answer as the SQL would.
  admin_message_broadcasts: (b) => (adminMessagesSampleOn() ? sampleMessageBroadcasts(b) : { total: 0, counts: {}, rows: [] }),
  admin_message_broadcast_report: (b) => (adminMessagesSampleOn() ? sampleBroadcastReport(b) : null),
  admin_message_broadcast_recipients: (b) => (adminMessagesSampleOn() ? sampleBroadcastRecipients(b) : { total: 0, counts: {}, rows: [] }),
  admin_message_broadcast_audience: (b) => (adminMessagesSampleOn() ? sampleBroadcastAudience(b) : { matched: 0, will_receive: 0, left_out: 0 }),
  admin_message_broadcast_save: () => 9,
  admin_message_broadcast_send: () => ({ broadcast_id: 9, recipients: 5000, batches: 10, engine_on: true }),
  admin_message_broadcast_control: (b) => (b._action === "pause" ? "paused" : b._action === "cancel" ? "cancelled" : "sending"),
  admin_message_broadcast_withdraw: () => "withdrawn",
  admin_view_inbox: (b) => (messagesSampleOn() ? sampleConversations(b) : []),
  admin_view_thread: (b) => (messagesSampleOn() ? sampleThread(b) : []),
  message_admin_set_mode: (b) => b._mode,
  message_admin_set_groups: (b) => b._on === true,
  message_admin_list_add: () => true,
  message_admin_list_remove: () => true,
  message_admin_set_member_rule: () => true,
  message_admin_clear_member_rule: () => true,
  message_admin_word_add: () => 99,
  message_admin_word_set_active: (b) => b._active === true,
  search_profiles_admin: () => (adminMessagesSampleOn() ? sampleProfileSearch() : []),
  // Messages (screen-messages …). EVERY signed-in scene asks message_allowed_me / message_unread_counts (top bar), so they
  // answer in every scene: "not allowed, nothing unread" unless the messages sample is on.
  message_allowed_me: () => messagesSampleOn() && !messagesFlag("sendoff"),
  // the member on the other side has the chat facility too (the Chat button on a profile needs both sides)
  message_can_reach: () => messagesSampleOn(),
  message_mark_delivered: () => 0,
  message_unread_counts: () => (messagesSampleOn() ? sampleUnread() : { inbox: 0, requests: 0 }),
  message_my_conversations: (b) => (messagesSampleOn() ? sampleConversations(b) : []),
  message_thread: (b) => (messagesSampleOn() ? sampleThread(b) : []),
  message_mark_read: () => true,
  message_accept_request: () => true,
  message_decline_request: () => true,
  message_set_muted: () => true,
  message_send: () => ({ message_id: 999, conversation_id: "aaaaaaaa-0000-4000-8000-000000000001", duplicate: false, status: "sent", folder: "inbox", new_chat: false, help: messagesFlag("help") }),
  message_send_photo: () => ({ message_id: 1000, conversation_id: "aaaaaaaa-0000-4000-8000-000000000001", duplicate: false, status: "sent", folder: "inbox", new_chat: false, help: false }),
  my_account_state: () => (reviewSampleOn() ? "under_review" : "active"),
  admin_list_account_reviews: () => (reviewSampleOn() ? [
    { user_id: profiles[1].id, full_name: profiles[1].full_name, state: "deletion_requested", reason: "member asked to delete the account", set_at: "2026-11-14T10:00:00.000Z", set_by_name: profiles[1].full_name, deletion_requested_at: "2026-11-14T10:00:00.000Z", auto_approve_at: "2027-05-13T10:00:00.000Z" },
    { user_id: profiles[2].id, full_name: profiles[2].full_name, state: "under_review", reason: "Copied photos reported by three members", set_at: "2026-11-13T08:30:00.000Z", set_by_name: "Admin", deletion_requested_at: null, auto_approve_at: null },
  ] : []),
  admin_account_state_history: () => (reviewSampleOn() ? [
    { created_at: "2026-11-13T08:30:00.000Z", from_state: "active", to_state: "under_review", reason: "Copied photos reported by three members", actor_name: "Admin" },
  ] : []),

  // @all / @followers sample (?mentionall=1, &verified=0 = no blue tick): what the server would offer.
  mention_groups_me: () => {
    const s = typeof location !== "undefined" ? location.search : "";
    const on = s.includes("mentionall=1");
    // &allused=1: today's @all already used (A2 — listed greyed, never inserted).
    return { on, can_all: on && !s.includes("verified=0"), all_left: s.includes("allused=1") ? 0 : 1, followers_left: 3 };
  },
  feature_allowed_me: (body: Record<string, unknown>) => {
    const f = body?._feature;
    const on = (globalThis as { __harnessFeatures?: string[] }).__harnessFeatures ?? [];
    return typeof f === "string" && on.includes(f);
  },
  // N3 (20261123_5000): every switch in one answer, decided by the same harness list as above.
  features_allowed_me: () => {
    const on = (globalThis as { __harnessFeatures?: string[] }).__harnessFeatures ?? [];
    const all = ["video_posts", "video_ads", "copyright_music_check", "personal_feed", "media_ladder_feed",
      "media_private_photos", "photo_upload_resume", "photo_set_v2", "floating_footer", "review_card", "marketplace", "saved_login"];
    return Object.fromEntries(all.map((f) => [f, on.includes(f)]));
  },
  // N6-1 (20261124_5200): the one start-up answer, built from the SAME harness answers the separate reads get, so a
  // scene looks exactly as before and the request count shows the saving. The empty-by-design tables stay empty.
  get_app_start: (body, params) => {
    const call = (fn: string, b: Record<string, unknown> = {}) => RPCS[fn]?.(b, params);
    const me = (profiles as unknown as Array<Record<string, unknown>>).find((p) => p.id === HARNESS_USER_ID);
    return {
      features: call("features_allowed_me"),
      message_allowed: call("message_allowed_me"),
      account_state: call("my_account_state"),
      admin_ids: call("get_public_role_user_ids", { _role: "admin" }),
      me: me ? { is_banned: me.is_banned ?? false, privacy_settings: me.privacy_settings ?? null } : null,
      blocked: [],
      categories: (categories as unknown as Array<Record<string, unknown>>)
        .filter((c) => c.is_active !== false)
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
        .map(({ slug, name, icon_name, sort_order, is_active }) => ({ slug, name, icon_name, sort_order, is_active })),
      trending: call("get_trending_week"),
      stories_bar: call("get_feed_stories_bar"),
      my_stories: call("get_user_stories", { _user_id: HARNESS_USER_ID }),
      drafts: [],
      bell: {
        friend_requests: [],
        gifts: [],
        groups: call("get_my_unread_notifications_grouped", {
          _limit: body._bell_limit, _exclude_types: body._bell_exclude,
        }) ?? [],
      },
      gift_unread: [],
      // N6-3 (20261124_5210): the member's own profile — the same answer the separate read gets in this scene
      my_profile: (() => {
        const rows = answerInside({
          method: "GET", path: "/rest/v1/profiles_public_data", body: undefined,
          params: new URLSearchParams({ select: "full_name,avatar_url,bio,portfolio_url,photography_interests,created_at,facebook_url,instagram_url,twitter_url,youtube_url,website_url,pronouns,current_city,workplace,education,custom_url", id: `eq.${HARNESS_USER_ID}` }),
        });
        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      })(),
    };
  },

  // N6-2 (20261124_5300): a feed page's one extras answer, composed from the SAME answers the separate reads get in
  // this scene (answerInside runs the scene's own routes first, then these fixtures), so a scene looks exactly as
  // before and the request count shows the saving.
  get_feed_extras: (body) => {
    const b = (body ?? {}) as { _post_ids?: string[]; _author_ids?: string[]; _credits?: boolean };
    const posts = b._post_ids ?? [];
    const authors = b._author_ids ?? [];
    const inList = (ids: string[]) => `in.(${ids.join(",")})`;
    const arr = (v: unknown) => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []);
    const get = (table: string, q: Record<string, string>) =>
      arr(answerInside({ method: "GET", path: `/rest/v1/${table}`, params: new URLSearchParams(q), body: undefined }));
    const rpc = (fn: string, a: Record<string, unknown>) =>
      arr(answerInside({ method: "POST", path: `/rest/v1/rpc/${fn}`, params: new URLSearchParams(), body: a }));
    const tags = get("post_tags", { select: "post_id,tagged_user_id,status", post_id: inList(posts), status: "in.(pending,approved)" });
    const people = [...new Set([...authors, ...tags.map((t) => String(t.tagged_user_id))])].sort();
    return {
      tags,
      profile_ids: people,
      profiles: get("profiles_public_data", { select: "id,full_name,avatar_url,custom_url,last_active_at", id: inList(people) }),
      badges: get("user_badges", { select: "user_id,badge_type", user_id: inList(people) }),
      roles: rpc("get_public_roles_for_users", { _user_ids: people }),
      reactions: get("post_reactions", { select: "post_id,reaction_type,user_id", post_id: inList(posts) }),
      friendships: get("friendships", { select: "requester_id,addressee_id,status" }),
      view_counts: rpc("get_post_view_counts", { _post_ids: posts }),
      media: rpc("post_media_for", { _post_ids: posts }),
      videos: get("post_videos", { select: "post_id,video_id", post_id: inList(posts) }),
      scores: rpc("get_contributor_scores", { _user_ids: authors }),
      ...(b._credits === false ? {} : { credits: rpc("post_photo_credit_for", { p_post_ids: posts }) }),
    };
  },

  // @all / @followers sample bell rows (?mentionall=1, Owner plan 2026-11-12).
  get_my_notifications_grouped: () => [
    // 7850 (?adminpush=1): two admin pushes in the bell — one in the admin's colours, one plain.
    ...(typeof location !== "undefined" && location.search.includes("adminpush=1") ? [
      { group_key: "admin_push|ap1", type: "admin_push", notification_ids: ["ap1"], actor_ids: [], actor_names: [], actor_usernames: [], actor_avatars: [], actor_count: 0, event_count: 1, unread_count: 1, reference_id: null, thumbnail_url: null, title: "Hi {name}, last 24 hours!", message: "Spring Light closes tomorrow at midnight. Enter your best frame now.", latest_at: "2026-09-05T09:40:00.000Z", title_color: "#22c55e", body_color: "#facc15", link: "/competitions" },
      { group_key: "admin_push|ap2", type: "admin_push", notification_ids: ["ap2"], actor_ids: [], actor_names: [], actor_usernames: [], actor_avatars: [], actor_count: 0, event_count: 1, unread_count: 0, reference_id: null, thumbnail_url: null, title: "New course: Street at night", message: "Six short lessons, free for members this week.", latest_at: "2026-09-04T18:00:00.000Z", title_color: null, body_color: null, link: "/courses" },
    ] : []),
    ...(typeof location !== "undefined" && location.search.includes("mentionall=1") ? [
      { group_key: "g-mention-all", type: "mention_all", notification_ids: ["nm1"], actor_ids: [profiles[1].id], actor_names: [profiles[1].full_name], actor_usernames: [profiles[1].custom_url], actor_avatars: [profiles[1].avatar_url ?? ""], actor_count: 1, event_count: 1, unread_count: 1, reference_id: "p1", thumbnail_url: null, title: "", message: "mentioned everyone.", latest_at: "2026-09-05T09:30:00.000Z", actor_known: [true] },
      { group_key: "g-mention-followers", type: "mention_followers", notification_ids: ["nm2"], actor_ids: [profiles[2].id], actor_names: [profiles[2].full_name], actor_usernames: [profiles[2].custom_url], actor_avatars: [profiles[2].avatar_url ?? ""], actor_count: 1, event_count: 1, unread_count: 1, reference_id: "p1", thumbnail_url: null, title: "", message: "mentioned their followers.", latest_at: "2026-09-05T09:20:00.000Z", actor_known: [true] },
    ] : []),
    {
      group_key: "g-following",
      type: "new_post_from_following",
      notification_ids: ["n1", "n2", "n3"],
      actor_ids: [profiles[0].id, profiles[1].id, profiles[2].id],
      actor_names: [profiles[0].full_name, profiles[1].full_name, profiles[2].full_name],
      actor_usernames: [profiles[0].custom_url, profiles[1].custom_url, profiles[2].custom_url],
      actor_avatars: [profiles[0].avatar_url ?? "", "", profiles[2].avatar_url ?? ""],
      actor_count: 5,
      event_count: 33,
      unread_count: 2,
      reference_id: null,
      thumbnail_url: null,
      title: "New photos",
      message: "New photos from people you follow",
      latest_at: "2026-09-05T09:00:00.000Z",
    },
    {
      group_key: "g-follower",
      type: "new_follower",
      notification_ids: ["n4"],
      actor_ids: [profiles[3].id],
      actor_names: [profiles[3].full_name],
      actor_usernames: [profiles[3].custom_url],
      actor_avatars: [profiles[3].avatar_url ?? ""],
      actor_count: 1,
      event_count: 1,
      unread_count: 1,
      reference_id: profiles[3].id,
      thumbnail_url: null,
      title: "New follower",
      message: "started following you",
      latest_at: "2026-09-05T08:30:00.000Z",
    },
    {
      // No handle. The "missing" branch, rendered rather than reasoned about.
      group_key: "g-comment",
      type: "post_comment",
      notification_ids: ["n5"],
      actor_ids: ["99999999-9999-4999-8999-999999999999"],
      actor_names: ["Noor Abadi"],
      actor_usernames: [""],
      actor_avatars: [""],
      actor_count: 1,
      event_count: 1,
      unread_count: 0,
      reference_id: null,
      thumbnail_url: null,
      title: "Comment",
      message: "commented on your photo",
      latest_at: "2026-09-04T18:00:00.000Z",
    },
    {
      // Something that happened TO you: no person belongs on the front of it.
      group_key: "g-entry",
      type: "entry_approved",
      notification_ids: ["n6"],
      actor_ids: [],
      actor_names: [],
      actor_usernames: [],
      actor_avatars: [],
      actor_count: 0,
      event_count: 1,
      unread_count: 0,
      reference_id: null,
      thumbnail_url: null,
      title: "Entry approved",
      message: "Your entry in \"Monsoon\" has been approved!",
      latest_at: "2026-09-03T12:00:00.000Z",
    },
  ],

  /**
   * Telemetry sink. The lightbox writes UI-8007 through this on an image it
   * cannot load, and with no fixture the harness reported the WRITE as missing
   * data on top of the thing it was reporting. A scene should not fail because
   * its own error reporting has nowhere to go.
   */
  log_app_event: () => [],

  /**
   * Unit A (20261102_0102): every signed-in session records its platform on
   * start. A write with nothing to return (RETURNS void → null); the screen
   * renders nothing from it.
   */
  record_session_platform: () => null,

  // No active stories anywhere, matching the empty `stories` table. The two
  // must agree — a ring here and an empty table there would photograph a
  // combination the app can never actually be in.
  // Stories v2: empty, matching the empty `stories` table — unless a scene asks
  // for the approved sample (?stories=1, storySample.ts).
  // Trending this week (20261113_0600): empty like dashboard-init's [] — the
  // approved screens are unchanged — unless a scene asks (?trending=1): 4 photos.
  get_trending_week: () => (typeof location !== "undefined" && location.search.includes("trending=1")
    ? { video: null, photos: [1, 2, 3, 4].map((i) => ({
        id: `trend-${i}`, image_url: fixtureImage(40 + i, `T${i}`), thumb_url: null,
        title: `Trending ${i}`, reaction_count: 6 - i, source: "post" })) }
    : { video: null, photos: [] }),
  get_feed_stories_bar: () => (storySampleOn() ? sampleBar() : []),
  get_user_stories: (body) => (storySampleOn() ? sampleUserStories(String(body._user_id ?? "")) : []),
  story_comments_list: () => (storySampleOn() ? sampleComments() : []),
  story_comments_page: (body) => (storySampleOn() ? sampleOlderComments(String(body._before ?? "")) : []),
  story_viewers: () => (storySampleOn() ? sampleViewers() : []),
  get_my_story_view_counts: () => [],

  // Contributor score drives a small rank chip. Nobody has one here, which is
  // the state a new member and most members are in.
  get_contributor_scores: () => [],

  /**
   * ── THE WALL'S RELATIONSHIP RPCs, added 2026-08-19. ──────────────────────
   *
   * All four must AGREE WITH `friendships` being empty by design above. A
   * fixture set where `are_friends` says yes while the friendship table is
   * empty would photograph a combination the app can never actually be in,
   * which is worse than no fixture: it looks checked.
   *
   * So: not friends, therefore no mutuals, therefore no mutual ids. The
   * visitor wall renders its "Add friend" state and the mutual-friends row is
   * absent — which is exactly the pairing a real visitor sees on the wall of
   * someone they have never met, and the one where a stray margin would show.
   */
  are_friends: () => false,
  mutual_friends_count: () => 0,
  mutual_friend_ids: () => [],

  /**
   * Is the TARGET an admin? No. Consistent with `get_public_role_user_ids`
   * and `get_public_roles_for_users` above, both empty: nobody in this fixture
   * set holds a role, so no badge appears beside any name.
   */
  app_has_role: () => false,

  /**
   * THE PRIVACY-RESOLVED PROFILE FIELDS (BUG-112), AND THE ONE RPC HERE THAT
   * MUST NOT ANSWER EMPTY.
   *
   * `useProfileData` reads `data?.[0]` and falls back to `null`, so returning
   * `[]` would compile, render, and photograph a wall with NO BIO — while the
   * `profiles` fixture plainly carries one. A real member looking at their own
   * wall is the owner, and the owner sees every field. Answering empty would
   * therefore have been the precise failure this file's header describes: a
   * screen starved of data, rendering tidily, passing for checked.
   *
   * So it is resolved from the SAME `profiles` rows the rest of the harness
   * uses, by `_target`, and the two cannot drift apart. The remaining columns
   * are null because this fixture set genuinely carries no city, workplace or
   * social links — null is what the RPC returns for a field with no value, so
   * the wall renders its absent state honestly rather than an invented one.
   */
  get_profile_visible_fields: (body) => {
    const target = String(body._target ?? "");
    const p = profiles.find((x) => x.id === target);
    if (!p) return []; // an unknown member really does resolve to nothing
    return [{
      avatar_url: p.avatar_url ?? null,
      bio: p.bio ?? null,
      current_city: null,
      education: null,
      facebook_url: null,
      instagram_url: null,
      photography_interests: null,
      portfolio_url: null,
      pronouns: null,
      twitter_url: null,
      website_url: null,
      workplace: null,
      youtube_url: null,
    }];
  },
};

/**
 * PostgREST returns a single OBJECT rather than an array when the caller used
 * `.single()`/`.maybeSingle()`, signalled by an Accept header the harness does
 * not see. `limit=1` is the honest proxy available here. Getting it wrong is
 * immediately visible — the screen renders nothing — so simple is safe.
 */
/**
 * ⚠ `select` WAS IGNORED HERE, AND THAT IS HOW A PAGE COULD FORGET A COLUMN
 * AND STILL LOOK PERFECT IN EVERY SCREENSHOT.
 *
 * Found 2026-09-07 while reproducing the Auditor's item 5. `Discover.tsx`
 * asks for
 *
 *   .select("id, full_name, avatar_url, bio, photography_interests, created_at")
 *
 * — no `custom_url`. On the deployed preview every name and avatar in that
 * list is therefore an unlinked span, which is exactly what he measured: zero
 * anchor tags in the row. In this harness the same page rendered two working
 * links per row, because this function handed back the WHOLE fixture row
 * whatever the page had asked for. The instrument could not have failed on the
 * fault it exists to catch.
 *
 * So the projection is applied. Conservatively: a `select` containing `*` or an
 * embedded resource — `posts(id,title)` — is left alone rather than
 * approximated, on the same principle `applyFilters` states above. A missing
 * `select` is PostgREST's "everything", and stays everything.
 *
 * `alias:column` is projected under the ALIAS, which is what PostgREST returns
 * and what the caller then reads.
 */
function project(rows: unknown[], params: URLSearchParams): unknown[] {
  const select = params.get("select");
  if (!select || select.includes("*") || select.includes("(")) return rows;
  const cols = select.split(",").map((c) => c.trim()).filter(Boolean);
  if (cols.length === 0) return rows;
  return (rows as Array<Record<string, unknown>>).map((row) => {
    const out: Record<string, unknown> = {};
    for (const col of cols) {
      const [left, right] = col.includes(":") ? col.split(":", 2) : [col, col];
      const key = right.trim();
      const as = left.trim();
      if (key in row) out[as] = row[key];
    }
    return out;
  });
}

function narrow(rows: unknown[], params: URLSearchParams): unknown {
  const projected = project(rows, params);
  return Number(params.get("limit") ?? "") === 1 ? projected.slice(0, 1) : projected;
}

/**
 * PostgREST reports how many rows matched in `content-range`, and supabase-js
 * reads `count` from there — including for a HEAD request, whose body is
 * discarded. A wrong or missing count renders as "0 comments" beside a
 * thread that plainly has two.
 */
function countable(body: unknown[], method: string, total = body.length) {
  const range = total > 0 ? `0-${total - 1}/${total}` : `*/0`;
  return { body: method === "HEAD" ? [] : body, headers: { "content-range": range } };
}

/** Params that are PostgREST verbs, not column filters. */
const NOT_A_COLUMN = new Set(["select", "order", "limit", "offset", "or", "and", "not"]);

/**
 * Apply the filters we can honestly apply. Anything else is IGNORED rather
 * than approximated: a filter half-implemented would hand a screen rows it
 * would never really receive, and the screenshot would be of an app that does
 * not exist.
 */
function applyFilters(rows: unknown[], params: URLSearchParams): unknown[] {
  let out = rows as Array<Record<string, unknown>>;
  for (const [key, raw] of params.entries()) {
    if (NOT_A_COLUMN.has(key)) continue;
    if (raw.startsWith("eq.")) {
      const want = raw.slice(3);
      out = out.filter((r) => key in r && String(r[key]) === want);
    } else if (raw.startsWith("in.(")) {
      const set = new Set(raw.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, "")));
      out = out.filter((r) => key in r && set.has(String(r[key])));
    }
  }
  return out;
}

/**
 * P23 S10a-2 · `screen-admin-health` (an a11y-only scene, realScreens.tsx) sets
 * `window.__harnessRoles = ["admin"]` before its first render so the harness
 * member reaches the real AdminPanel. Unset — every other scene — this returns
 * undefined and `user_roles` / dashboard-init answer exactly as before.
 */
function harnessRoles(): string[] | undefined {
  return (globalThis as { __harnessRoles?: string[] }).__harnessRoles;
}
function harnessRoleRows(): unknown[] | undefined {
  return harnessRoles()?.map((role) => ({ user_id: HARNESS_USER_ID, role }));
}

export const fixtureRoutes: FakeRoute[] = [
  // The article writing page (screen-journal-*): its own rows and writes; every other scene is untouched.
  answerJournal,
  // ── Table reads ──────────────────────────────────────────────────────────
  ({ method, path, params }) => {
    // HEAD is how supabase-js asks for a COUNT — `{ head: true, count: "exact" }`.
    // Answering it as if it were a GET returns the right number in
    // `content-range`, which is what the caller actually reads; refusing it
    // made three comment counters on the post screen report nothing.
    if (method !== "GET" && method !== "HEAD") return undefined;
    const m = /^\/rest\/v1\/([A-Za-z0-9_]+)$/.exec(path);
    if (!m) return undefined;
    const table = m[1];
    // ?badges=1: every other member holds Verified, so a shot shows whether each name carries its tick.
    if (table === "user_badges" && badgeSampleOn()) return countable(sampleBadgeRows(params), method);
    // ?stories=1 only: the profile's highlights row for the Stories renders.
    if (table === "highlights" && storySampleOn()) return countable(sampleHighlights(), method);
    // Push centre sample: the competitions list of the "Entered / Did not enter" audience.
    if (table === "competitions" && adminPushSampleOn()) return countable(samplePushCompetitions(), method);
    // Messages sample: the harness member follows the second member, so the Message button shows on that wall.
    if (table === "follows" && messagesSampleOn()) {
      const rows = [...((TABLES.follows as unknown[] | undefined) ?? []), { id: "f-msg-1", follower_id: HARNESS_USER_ID, following_id: profiles[1].id, created_at: "2026-11-01T10:00:00.000Z" }];
      const matched = applyFilters(rows, params);
      return countable(narrow(matched, params) as unknown[], method, matched.length);
    }
    // ?tagrename=1: the renamed member's profile (storySample.ts) — the tag shows THIS name.
    if (table === "profiles_public_data" && tagRenameOn()) return countable([...profilesPublicData, ...sampleTagProfiles()], method);
    // ?stories=1: the story authors have profiles with a handle, so tapping a name in the viewer has somewhere to go.
    if (table === "profiles_public_data" && storySampleOn()) return countable([...profilesPublicData, ...sampleStoryProfiles()], method);
    // Photo Marketplace sample: the settings row and the member's own seller row (RLS: own row only).
    if (marketplaceSampleOn() && table === "mp_settings") return countable([sampleMarketSettings], method);
    if (marketplaceSampleOn() && table === "mp_sellers") return countable(sampleMySellerRows(), method);
    // the seller agreement the sell page reads (SQL 20261228_8200), one sample version
    if (marketplaceSampleOn() && table === "mp_agreements") {
      return countable([{ version: "2026-12-v1", points: ["I took every photo I sell, and I own its copyright.", "People who can be recognised gave their signed permission."], is_draft: false, created_at: "2026-12-20T10:00:00.000Z" }], method);
    }
    if (marketplaceSampleOn() && (table === "support_tickets" || table === "admin_notifications")) return countable([], method);
    // Admin → Messages sample: AdminPanel's own header counters (nothing open, nothing unread).
    if ((adminMessagesSampleOn() || (globalThis as { __harnessAdminCounters?: boolean }).__harnessAdminCounters)
        && (table === "support_tickets" || table === "admin_notifications")) return countable([], method);
    // the Broadcast composer names roles in its audience list (the same role / badge definitions Admin → Users uses)
    if (adminMessagesSampleOn() && table === "role_display_config") return countable(sampleRoleDefinitions as unknown[], method);
    if (adminMessagesSampleOn() && table === "badge_definitions") return countable(sampleBadgeDefinitions as unknown[], method);
    // Admin → Users sample: the members' roles, badges and activity rows.
    if (adminUsersSampleOn()) {
      const sample: Record<string, () => unknown[]> = {
        user_roles: () => [...(harnessRoleRows() ?? []), ...sampleUserRoles()],
        user_badges: sampleUserBadges,
        profiles: () => [...profiles, ...sampleProfiles()],
        role_display_config: () => sampleRoleDefinitions,
        badge_definitions: () => sampleBadgeDefinitions,
        // AdminPanel's own header counters: nothing open, nothing unread.
        support_tickets: () => [],
        admin_notifications: () => [],
      };
      if (sample[table]) {
        const matched = applyFilters(sample[table](), params);
        return countable(narrow(matched, params) as unknown[], method, matched.length);
      }
    }
    if (table in EMPTY_BY_DESIGN) return countable([], method);
    const rows = table === "user_roles" ? harnessRoleRows() ?? TABLES[table] : TABLES[table];
    if (!rows) return undefined; // unknown table: report it, never invent it
    const matched = applyFilters(rows, params);
    return countable(narrow(matched, params) as unknown[], method, matched.length);
  },

  // ── Edge functions ───────────────────────────────────────────────────────
  ({ method, path, body }) => {
    if (method !== "POST") return undefined;
    if (path === "/functions/v1/send-broadcast-push" && adminPushSampleOn()) {
      return { body: sampleSendResult(body as Record<string, unknown> | undefined) };
    }
    if (path === "/functions/v1/dashboard-init") {
      // P23 S10a-2 — see harnessRoles(). Unset: answered exactly as before.
      const roles = harnessRoles();
      // ?badges=1: the start-up profile cache carries Verified for every member, as live dashboard-init carries real badges.
      const init = badgeSampleOn()
        ? { ...dashboardInit, badges: Object.fromEntries((dashboardInit.profiles as Array<{ id: string }>).map((p) => [p.id, ["verified"]])) }
        : dashboardInit;
      if (roles) return { body: { ...init, roles: { [HARNESS_USER_ID]: roles } } };
      return { body: init };
    }
    return undefined;
  },

  // ── RPC. Answered by name, and by NOTHING ELSE.
  //
  //    ⚠ THE MISTAKE THIS GUARDS AGAINST WAS MADE HERE, and caught by looking
  //    at a screenshot. The write rule below matched `POST /rest/v1/...`, and
  //    an RPC call IS a POST to `/rest/v1/rpc/<name>` — so the feed's RPC was
  //    quietly answered with `[]`, the feed rendered "No posts yet", the sweep
  //    reported zero missing fixtures, and the screenshot looked entirely
  //    reasonable. That is the exact lie this harness exists to prevent, made
  //    by the harness itself.
  //
  //    So RPC is matched FIRST, by name, and an unknown RPC falls through to
  //    the loud path instead of being mistaken for a write.
  ({ method, path, params, body }) => {
    if (method !== "POST") return undefined;
    const m = /^\/rest\/v1\/rpc\/([A-Za-z0-9_]+)$/.exec(path);
    if (!m) return undefined;
    const fn = RPCS[m[1]];
    if (!fn) return undefined; // unknown RPC: reported, never silently empty
    return { body: fn((body ?? {}) as Record<string, unknown>, params) };
  },

  // ── Writes. A screenshot commits nothing; answer so an optimistic UI
  //    completes instead of raising an error toast that has nothing to do with
  //    the layout under inspection. Reads and RPC are handled above; anything
  //    reaching here is a genuine INSERT/UPDATE/DELETE.
  ({ method, path }) => {
    if (!/^\/rest\/v1\//.test(path)) return undefined;
    if (/^\/rest\/v1\/rpc\//.test(path)) return undefined; // never swallow an RPC
    if (method === "POST" || method === "PATCH" || method === "DELETE") return { body: [] };
    return undefined;
  },
];

/** Exported for the tests. */
export const FIXTURE_TABLE_NAMES = Object.keys(TABLES);
export const EMPTY_BY_DESIGN_NAMES = Object.keys(EMPTY_BY_DESIGN);
export const EMPTY_BY_DESIGN_REASONS = EMPTY_BY_DESIGN;
