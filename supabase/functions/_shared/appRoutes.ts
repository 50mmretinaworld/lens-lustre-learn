/**
 * THE ONE LIST OF REAL ADDRESSES (SEO rule S2, docs/SEO_RULES.md; Owner bug list item 22, 29 Nov 2026).
 *
 * Every <Route path> in src/App.tsx, copied here so the edge can tell Google "this page does not exist" (404)
 * instead of answering an empty "OK" page (Google's "Soft 404"). src/__tests__/seoRulesRatchet.test.ts fails the
 * build if a route is added to App.tsx and not here, or left here after it is removed.
 *
 * ":name" matches one address part; "*" at the end matches the rest. "/:customUrl" is the member page: whether
 * that member exists is decided by the database (seo-route-metadata resolveProfile), not by this list.
 */
export const APP_ROUTES: readonly string[] = [
  "/",
  "/:customUrl",
  "/:handle/post/:postId",
  "/:handle/stories/:storyId",
  "/IDverification",
  "/IDverification/:idNumber",
  "/__crop-test",
  "/ad/:creativeId",
  "/admin/*",
  "/certificate/:token",
  "/certificates",
  "/community-guidelines",
  "/competitions",
  "/competitions/:id",
  "/competitions/:id/entry/:entryId/photo/:photoIndex",
  "/competitions/:id/submit",
  "/cookie-policy",
  "/courses",
  "/courses/:slug",
  "/courses/:slug/lessons/:lessonId",
  "/courses/draft/:token",
  "/courses/edit/:id",
  "/courses/new",
  "/dashboard",
  "/dashboard/submission/:competitionId",
  "/dashboard/submission/:competitionId/entry/:entryId/photo/:photoIndex",
  "/dev/phase7-badges",
  "/discover",
  "/edit-profile",
  "/entry/:entryId",
  "/featured-artist/:slug",
  "/feed",
  "/forgot-password",
  "/friends",
  "/hashtag/:tag",
  "/help",
  "/help-support",
  "/help/:slug",
  "/home",
  "/journal",
  "/journal/:slug",
  "/journal/draft/:token",
  "/journal/edit/:id",
  "/journal/new",
  "/judge",
  "/licence/:code",
  "/login",
  "/magazine",
  "/magazine/:slug",
  "/magazine/:slug/read",
  "/marketplace",
  "/marketplace/by/:handle",
  "/marketplace/cart-emails",
  "/marketplace/collections",
  "/marketplace/collections/:slug",
  "/marketplace/photo/:id",
  "/marketplace/purchases",
  "/marketplace/report",
  "/marketplace/sell",
  "/messages/*",
  "/my-stories",
  "/notifications",
  "/page/:slug",
  "/photos",
  "/post/:postId",
  "/premium-members",
  "/profile",
  "/profile/:userId",
  "/qa/watermark-matrix",
  "/referrals",
  "/reset-password",
  "/scheduled-posts",
  "/settings/notifications",
  "/settings/offline",
  "/signup",
  "/stories/:storyId",
  "/terms-of-use",
  "/unsubscribe",
  "/verify",
  "/verify/:token",
  "/wallet",
  "/winners",
];

function matches(pattern: string, parts: string[]): boolean {
  const pp = pattern.split("/").filter(Boolean);
  for (let i = 0; i < pp.length; i++) {
    if (pp[i] === "*") return true;
    if (i >= parts.length) return false;
    if (!pp[i].startsWith(":") && pp[i] !== parts[i]) return false;
  }
  return pp.length === parts.length;
}

/** Address parts (already split, decoded) that some app route can show. "/" = []. */
export function isAppRoute(parts: string[]): boolean {
  return APP_ROUTES.some((p) => matches(p, parts));
}

/** A one-part address that is an app page (/feed, /admin …), never a member name. Every other /:x is a member page. */
export function isAppPage(part: string): boolean {
  return APP_ROUTES.some((p) => p !== "/:customUrl" && matches(p, [part]));
}
