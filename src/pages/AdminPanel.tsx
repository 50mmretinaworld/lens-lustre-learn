/**
 * AdminPanel — thin controller / router.
 * Uses URL-based routing (/admin/users, /admin/wallet, etc.) instead of localStorage tabs.
 * All business logic lives in modules under src/modules/admin/.
 * Layout (sidebar, header, RBAC guard) is in AdminLayout.
 */
import { lazy, Suspense, useEffect, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/core/useAuth";
import { useUserRoles } from "@/hooks/profile/useUserRoles";
import { canAccessTab, resolveAdminSubRoles, type AdminTab } from "@/lib/adminRoleAccess";
import { isMarketplaceTab } from "@/lib/marketplace/adminMenu";
import BrandLoader from "@/components/BrandLoader";
import AdminLayout from "@/components/admin/AdminLayout";
import AdminHome from "@/components/admin/AdminHome";
import { Loader2 } from "lucide-react";

import {
  Plus, Pencil, Trash2, Eye, Trophy, Users, CheckCircle, XCircle,
  Briefcase, MessageSquare, Image, Upload, LayoutDashboard, BookOpen,
  Newspaper, Award, UserCog, Vote, AlertTriangle, Star, Settings,
  Heart, FileText, Globe, BarChart3, Megaphone, Zap, Bell, HeartPulse,
  UserPlus, HelpCircle, Mail, ClipboardList, Database, LogIn,
  ExternalLink, Tag, Gavel, Search, Shield, BookMarked, Wallet, Gift, ShieldCheck,
  Bug, Film, Clapperboard, Music2, Server, Sparkles, CloudUpload, Store,
  Palette, Layers, LayoutGrid, Receipt, TicketPercent, Scale, Type, Flag, Lock, History, RectangleVertical,
} from "lucide-react";

// ─── Lazy-loaded modules ────────────────────────────────────
const CompetitionsModule = lazy(() => import("@/modules/admin/CompetitionsModule"));
const EntriesModule = lazy(() => import("@/modules/admin/EntriesModule"));
const CommentsModule = lazy(() => import("@/modules/admin/CommentsModule"));
const UsersModule = lazy(() => import("@/modules/admin/UsersModule"));
const JudgeMonitoringModule = lazy(() => import("@/modules/admin/JudgeMonitoringModule"));
const VoteAuditModule = lazy(() => import("@/modules/admin/VoteAuditModule"));
const JudgeActivityModule = lazy(() => import("@/modules/admin/JudgeActivityModule"));
const RoleApplicationsModule = lazy(() => import("@/modules/admin/RoleApplicationsModule"));
const DatabaseModule = lazy(() => import("@/modules/admin/DatabaseModule"));

// ─── Existing lazy-loaded admin components (unchanged) ──────
const AdminGiftCredit = lazy(() => import("@/components/AdminGiftCredit"));
const AdminBanners = lazy(() => import("@/components/admin/AdminBanners"));
const AdminVoteRewards = lazy(() => import("@/components/admin/AdminVoteRewards"));
const ReportsDesk = lazy(() => import("@/components/admin/reports/ReportsDesk"));
const AdminCourses = lazy(() => import("@/components/admin/AdminCourses"));
const AdminJournal = lazy(() => import("@/components/admin/AdminJournal"));
/* Magazine (plan v3.3 §5): issues, page upload, page text, publish checks, Trash. Admin only. */
const MagazineModule = lazy(() => import("@/modules/admin/MagazineModule"));
const MarketplaceModule = lazy(() => import("@/modules/admin/MarketplaceModule"));
const AdminCertificates = lazy(() => import("@/components/admin/AdminCertificates"));
const AdminPhotoOfDay = lazy(() => import("@/components/admin/AdminPhotoOfDay"));
const AdminExcellence = lazy(() => import("@/components/admin/AdminExcellence"));
const AdminFeaturedArtist = lazy(() => import("@/components/admin/AdminFeaturedArtist"));
const AdminSettings = lazy(() => import("@/components/admin/AdminSettings"));
const AdminSEO = lazy(() => import("@/components/admin/AdminSEO"));
const AdminPageManagement = lazy(() => import("@/components/admin/AdminPageManagement"));
const AdminAnalytics = lazy(() => import("@/components/admin/AdminAnalytics"));
const AdminAdvertisements = lazy(() => import("@/components/admin/AdminAdvertisements"));
const AdminVideoFeature = lazy(() => import("@/components/admin/video/AdminVideoFeature"));
const AdminVideoConversion = lazy(() => import("@/components/admin/video/AdminVideoConversion"));
const AdminFeedMix = lazy(() => import("@/components/admin/feed/AdminFeedMix"));
// PN3: the push centre; it falls back to the one-box AdminPushBroadcast itself when 1500 is not applied.
const AdminPushCentre = lazy(() => import("@/components/admin/push/AdminPushCentre"));
const AdminPerformance = lazy(() => import("@/components/admin/AdminPerformance"));
const AdminAnnouncements = lazy(() => import("@/components/admin/AdminAnnouncements"));
const AdminHealth = lazy(() => import("@/components/admin/AdminHealth"));
const AdminAppHealth = lazy(() => import("@/components/admin/AdminAppHealth"));
const AdminScreenSpeed = lazy(() => import("@/components/admin/AdminScreenSpeed"));
const AdminFirstPostRate = lazy(() => import("@/components/admin/AdminFirstPostRate"));
// The structured application log (owner's logging standard, 2026-08-06).
const AdminAppEvents = lazy(() => import("@/components/admin/AdminAppEvents"));
const AdminEngagement = lazy(() => import("@/components/admin/AdminEngagement"));
const AdminTransactions = lazy(() => import("@/components/admin/AdminTransactions"));
const AdminReferrals = lazy(() => import("@/components/admin/AdminReferrals"));
const AdminSupportTickets = lazy(() => import("@/components/admin/AdminSupportTickets"));
const AdminEmailTemplates = lazy(() => import("@/components/admin/AdminEmailTemplates"));
const AdminActivityLogs = lazy(() => import("@/components/admin/AdminActivityLogs"));
const AdminAuthPages = lazy(() => import("@/components/admin/AdminAuthPages"));
const AdminRedirects = lazy(() => import("@/components/admin/AdminRedirects"));
const AdminMenuBuilder = lazy(() => import("@/components/admin/AdminMenuBuilder"));
const AdminJudgingTags = lazy(() => import("@/components/admin/AdminJudgingTags"));
const AdminTagSemanticsAudit = lazy(() => import("@/pages/admin/AdminTagSemanticsAudit"));
const AdminNotificationsHealth = lazy(() => import("@/pages/admin/AdminNotificationsHealth"));
const AdminNotificationCentre = lazy(() => import("@/components/admin/AdminNotificationCentre"));
const AdminCompetitionHealth = lazy(() => import("@/pages/admin/AdminCompetitionHealth"));
const AdminTestAgent = lazy(() => import("@/pages/admin/AdminTestAgent"));
/* A4: under review / deletion requests / admin delete (20261115_1310, 1330). */
const AdminAccountReviews = lazy(() => import("@/pages/admin/AdminAccountReviews"));
const AdminJobs = lazy(() => import("@/pages/admin/AdminJobs"));
/* M8b: private messages — switch, member rules, word list, held, logged chat viewer. */
const AdminMessages = lazy(() => import("@/pages/admin/AdminMessages"));

const AdminGallery = lazy(() => import("@/components/admin/AdminGallery"));
const AdminOnPageImages = lazy(() => import("@/components/admin/AdminOnPageImages"));
const AdminNotifications = lazy(() => import("@/components/admin/AdminNotifications"));
const AdminNewsletterFaq = lazy(() => import("@/components/admin/AdminNewsletterFaq"));
const AdminKeywordBlocklist = lazy(() => import("@/components/admin/AdminKeywordBlocklist"));
const AdminUserGuide = lazy(() => import("@/components/admin/AdminUserGuide"));
const AdminWalletTab = lazy(() => import("@/components/admin/AdminWalletTab"));
const AdminOrders = lazy(() => import("@/components/admin/AdminOrders"));
const AdminEmployee = lazy(() => import("@/components/admin/AdminEmployee"));

/* All valid admin route segments */
const VALID_ROUTES = new Set([
  "banners", "potd", "on_page_images", "portfolio", "featured_artist",
  "journal", "courses", "certificates", "excellence",
  "magazine", "magazine_trash", "magazine_access",
  "competitions", "competition_health", "entries", "judging_tags", "tag_semantics", "judge_monitoring", "vote_audit", "judge_activity", "vote_rewards",
  "users", "account_reviews", "messages", "applications", "referrals", "engagement", "employee",
  "comments", "keyword_blocklist", "reports", "post_reports",
  "wallet", "gifts", "transactions", "orders",
  "marketplace", "mp_page", "mp_card", "mp_search", "mp_cats", "mp_photos", "mp_colls", "mp_people", "mp_orders", "mp_coupons", "mp_mails", "mp_money", "mp_licence", "mp_words", "mp_copies", "mp_seo", "mp_who", "mp_history",
  "seo", "advertisements", "features", "push_notification", "performance", "announcements", "newsletter_faq", "analytics",
  "video_posts", "video_ads", "video_music_check", "video_conversion", "personal_feed", "feed_order", "app_footer", "app_review", "upload_resume",
  "new_photos", "competition_fullsize", "mention_groups", "mention_all_blocked",
  "page_management", "menu_builder", "redirects",
  "settings", "auth_pages", "email_templates", "database",
  "health", "jobs", "app_events", "activity_logs", "admin_notifications", "notifications_health", "notification_centre", "test_agent",
  "support_tickets", "user_guide",
]);

const DEFAULT_ROUTE: AdminTab = "banners";

const LazyTab = ({ children }: { children: React.ReactNode }) => (
  <Suspense fallback={<div className="flex items-center justify-center py-20"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}>
    {children}
  </Suspense>
);

const tabGroups = [
  { label: "Overview", items: [
    ["health", "Site Health", HeartPulse],
    ["app_events", "Error Log", Bug],
    ["jobs", "Job Engine", Server],
    ["notifications_health", "Notification Drift", Bell],
    ["notification_centre", "Notification Centre", Bell],
    ["test_agent", "Test Agent", HeartPulse],
    ["analytics", "Analytics", BarChart3],
    ["admin_notifications", "Notifications", Bell],
    ["activity_logs", "Activity Logs", ClipboardList],
  ] as const },
  { label: "Content", items: [
    ["banners", "Hero Banners", LayoutDashboard],
    ["potd", "The Curated Wall", Star],
    ["portfolio", "Gallery", Image],
    ["on_page_images", "On-Page Images", Upload],
    ["featured_artist", "Featured Artist", Star],
  ] as const },
  { label: "Editorial", items: [
    ["journal", "Journal", Newspaper],
    ["courses", "Courses", BookOpen],
    ["certificates", "Certificates", Award],
    ["excellence", "Excellence", Star],
  ] as const },
  /* Owner 28 Dec 2026: the Magazine has its own main menu, not under Editorial. */
  { label: "Magazine", items: [
    ["magazine", "Issues", BookMarked],
    ["magazine_trash", "Trash", Trash2],
    ["magazine_access", "Who can see it", Users],
  ] as const },
  { label: "Competitions", items: [
    ["competitions", "Competitions", Trophy],
    ["competition_health", "Competition Health", HeartPulse],
    ["entries", "Entries", Users],
    ["judging_tags", "Judging Tags", Tag],
    ["tag_semantics", "Tag Semantics (Audit)", Tag],
    ["judge_monitoring", "Judge Monitor", Gavel],
    ["vote_audit", "Vote Audit", Vote],
    ["judge_activity", "Judge Activity", ClipboardList],
    ["vote_rewards", "Vote Rewards", Vote],
  ] as const },
  { label: "Users & Community", items: [
    ["users", "Users", UserCog],
    ["account_reviews", "Account Review", Shield],
    ["messages", "Messages", MessageSquare],
    ["applications", "Role Applications", Briefcase],
    ["referrals", "Referrals", UserPlus],
    ["engagement", "Engagement", Heart],
  ] as const },
  { label: "Employment", items: [
    ["employee", "Employee", Briefcase],
  ] as const },
  { label: "Moderation", items: [
    /* Owner 27 Dec 2026: posts, comments, chat, shop and members on ONE desk. */
    ["reports", "Reports", AlertTriangle],
    ["comments", "Comments", MessageSquare],
    ["keyword_blocklist", "Keyword Blocklist", Shield],
  ] as const },
  { label: "Finance", items: [
    ["wallet", "Wallet", Wallet],
    ["gifts", "Gift Credits", Gift],
    ["transactions", "Transactions", FileText],
    ["orders", "Orders", ClipboardList],
  ] as const },
  /* Owner 28 Dec 2026: the Photo Marketplace is its own main menu with 17 pages (lib/marketplace/adminMenu.ts). */
  { label: "Marketplace", items: [
    ["marketplace", "Dashboard", Store],
    ["mp_page", "Shop page", Palette],
    ["mp_card", "Card Design", RectangleVertical],
    ["mp_search", "Search", Search],
    ["mp_cats", "Categories", Layers],
    ["mp_photos", "Photos", Image],
    ["mp_colls", "Collections", LayoutGrid],
    ["mp_people", "Photographers", Users],
    ["mp_orders", "Orders", Receipt],
    ["mp_coupons", "Coupons", TicketPercent],
    ["mp_mails", "Cart emails", Mail],
    ["mp_money", "Prices and money", Wallet],
    ["mp_licence", "Licences", Scale],
    ["mp_words", "Words and pages", Type],
    ["mp_copies", "Copies and reports", Flag],
    ["mp_seo", "Google and AI", Globe],
    ["mp_who", "Who can see it", Lock],
    ["mp_history", "History", History],
  ] as const },
  { label: "Marketing & SEO", items: [
    ["seo", "SEO Settings", Globe],
    ["advertisements", "Advertisements", Megaphone],
    ["push_notification", "Push Notification", Bell],
    ["performance", "Performance", Zap],
    ["announcements", "Announcements", Bell],
    ["newsletter_faq", "Newsletter & FAQ", Mail],
  ] as const },
  /* Owner 2026-10-12: video switches get their own main menu (they were
     "Features" under Marketing & SEO). /admin/features still works: it
     redirects to Video Posts. */
  { label: "Video Feature", items: [
    ["video_posts", "Video Posts", Film],
    ["video_ads", "Video Ads", Clapperboard],
    /* S5: resumable uploads (site_settings photo_upload_resume, written by the switch). */
    ["upload_resume", "Upload Resume", CloudUpload],
    ["video_music_check", "Copyright Music Check", Music2],
    ["video_conversion", "Video Conversion", Server],
  ] as const },
  /* S12-F3: the personal feed's switch (Off / Selected members / All members). */
  { label: "Feed", items: [
    ["personal_feed", "Personal Feed", Sparkles],
    ["feed_order", "Feed Order", Sparkles],
    ["app_footer", "App Footer", Sparkles],
    ["app_review", "App Review", Star],
  ] as const },
  /* Smart photo plan: the Owner's two switches (photo_set_v2, competition_fullsize_purge). */
  { label: "Photos", items: [
    ["new_photos", "New Photos", Image],
    ["competition_fullsize", "Competition Full Size", Trophy],
  ] as const },
  /* @all / @followers (Owner 2026-11-12): who may use the tags, and who lost @all. */
  { label: "Mentions", items: [
    ["mention_groups", "@all and @followers", Megaphone],
    ["mention_all_blocked", "Take @all Away", XCircle],
  ] as const },
  { label: "Pages & Navigation", items: [
    ["page_management", "Page Management", FileText],
    ["menu_builder", "Menu Builder", LayoutDashboard],
    ["redirects", "URL Redirects", ExternalLink],
  ] as const },
  { label: "System", items: [
    ["settings", "Integrations", Settings],
    ["auth_pages", "Login / Signup", LogIn],
    ["email_templates", "Email Templates", Mail],
    ["database", "Database", Database],
  ] as const },
  { label: "Help & Support", items: [
    ["support_tickets", "Support Tickets", HelpCircle],
    ["user_guide", "User Guide", BookOpen],
  ] as const },
];

const AdminPanel = () => {
  const { user, loading: authLoading } = useAuth();
  const { roles: userRoles, loading: rolesLoading } = useUserRoles();
  const adminSubRoles = useMemo(() => resolveAdminSubRoles(userRoles), [userRoles]);
  const navigate = useNavigate();
  const location = useLocation();
  const accessibleRoutes = useMemo<AdminTab[]>(() => {
    const routes: AdminTab[] = [];

    for (const group of tabGroups) {
      for (const item of group.items) {
        const key = item[0] as AdminTab;
        if (canAccessTab(adminSubRoles, key)) {
          routes.push(key);
        }
      }
    }

    return routes;
  }, [adminSubRoles]);
  const hasAdminPanelAccess = accessibleRoutes.length > 0;
  const defaultRoute: AdminTab = accessibleRoutes[0] ?? DEFAULT_ROUTE;

  // Extract current route from URL — /admin/users → "users"
  const rawRoute = location.pathname.split("/")[2] || "";
  /**
   * BARE /admin IS THE ADMIN HOME (Owner 24 Nov 2026: "when click admin, /admin must open with all menus closed —
   * why does Health open?"). It used to forward to the first menu item (Site Health), which opened that group and
   * loaded the heaviest page on every visit. Now /admin stays /admin: no section, every menu group closed.
   */
  const atHome = rawRoute === "";
  const currentRoute: AdminTab =
    VALID_ROUTES.has(rawRoute) && canAccessTab(adminSubRoles, rawRoute as AdminTab)
      ? (rawRoute as AdminTab)
      : defaultRoute;

  // Redirect to the first accessible route only when the address names a section that is invalid or not allowed.
  useEffect(() => {
    if (
      !authLoading &&
      !rolesLoading &&
      hasAdminPanelAccess &&
      !atHome &&
      (!VALID_ROUTES.has(rawRoute) || !canAccessTab(adminSubRoles, rawRoute as AdminTab))
    ) {
      navigate(`/admin/${defaultRoute}`, { replace: true });
    }
  }, [rawRoute, atHome, authLoading, rolesLoading, hasAdminPanelAccess, adminSubRoles, defaultRoute, navigate]);

  // The old Marketing → Features link now lives under Video Feature.
  useEffect(() => {
    if (rawRoute === "features") navigate("/admin/video_posts", { replace: true });
    if (rawRoute === "post_reports") navigate("/admin/reports?kind=post", { replace: true });   // one desk since 27 Dec 2026
  }, [rawRoute, navigate]);

  useEffect(() => {
    if (!authLoading && !rolesLoading && !hasAdminPanelAccess && user !== undefined) navigate("/");
  }, [hasAdminPanelAccess, authLoading, rolesLoading, navigate, user]);

  if (authLoading || rolesLoading) return <BrandLoader fullScreen />;
  if (!hasAdminPanelAccess) return null;

  // ONE layout for the home and every section: with two, the first press on a phone rebuilt the menu and left it on screen.
  // The home ("") selects no section, so every menu group is closed; it asks only for the numbers.
  return (
    <AdminLayout currentRoute={atHome ? "" : currentRoute} tabGroups={tabGroups} adminSubRoles={adminSubRoles}>
      {atHome ? <AdminHome canOpen={(tab) => canAccessTab(adminSubRoles, tab as AdminTab)} /> : <>
      {/* ─── Route-based content ─── */}
      {/* Content */}
      {currentRoute === "banners" && <LazyTab><AdminBanners user={user} /></LazyTab>}
      {currentRoute === "potd" && <LazyTab><AdminPhotoOfDay user={user} /></LazyTab>}
      {currentRoute === "on_page_images" && <LazyTab><AdminOnPageImages user={user} /></LazyTab>}
      {currentRoute === "portfolio" && <LazyTab><AdminGallery user={user} /></LazyTab>}
      {currentRoute === "featured_artist" && <LazyTab><AdminFeaturedArtist user={user} /></LazyTab>}

      {/* Editorial */}
      {currentRoute === "journal" && <LazyTab><AdminJournal /></LazyTab>}
      {currentRoute === "magazine" && <LazyTab><MagazineModule key="issues" section="issues" /></LazyTab>}
      {currentRoute === "magazine_trash" && <LazyTab><MagazineModule key="trash" section="trash" /></LazyTab>}
      {currentRoute === "magazine_access" && <LazyTab><div className="px-4 md:px-0"><AdminVideoFeature feature="magazine" /></div></LazyTab>}
      {isMarketplaceTab(currentRoute) && <LazyTab><MarketplaceModule section={currentRoute} /></LazyTab>}
      {currentRoute === "courses" && <LazyTab><AdminCourses /></LazyTab>}
      {currentRoute === "certificates" && <LazyTab><AdminCertificates user={user} /></LazyTab>}
      {currentRoute === "excellence" && <LazyTab><AdminExcellence user={user} /></LazyTab>}

      {/* Competitions — modularized */}
      {currentRoute === "competitions" && <LazyTab><CompetitionsModule user={user} /></LazyTab>}
      {currentRoute === "competition_health" && <LazyTab><AdminCompetitionHealth /></LazyTab>}
      {currentRoute === "entries" && <LazyTab><EntriesModule /></LazyTab>}
      {currentRoute === "judging_tags" && user && <LazyTab><AdminJudgingTags adminId={user.id} /></LazyTab>}
      {currentRoute === "tag_semantics" && <LazyTab><AdminTagSemanticsAudit /></LazyTab>}
      {currentRoute === "judge_monitoring" && <LazyTab><JudgeMonitoringModule /></LazyTab>}
      {currentRoute === "vote_audit" && user && <LazyTab><VoteAuditModule user={user} /></LazyTab>}
      {currentRoute === "judge_activity" && <LazyTab><JudgeActivityModule /></LazyTab>}
      {currentRoute === "vote_rewards" && <LazyTab><AdminVoteRewards user={user} /></LazyTab>}

      {/* Users — modularized */}
      {currentRoute === "users" && <LazyTab><UsersModule user={user} /></LazyTab>}
      {currentRoute === "account_reviews" && <LazyTab><AdminAccountReviews /></LazyTab>}
      {currentRoute === "messages" && <LazyTab><AdminMessages /></LazyTab>}
      {currentRoute === "applications" && <LazyTab><RoleApplicationsModule userId={user?.id || ""} /></LazyTab>}

      {/* Employment */}
      {currentRoute === "employee" && <LazyTab><AdminEmployee /></LazyTab>}

      {/* Moderation — modularized */}
      {currentRoute === "comments" && <LazyTab><CommentsModule user={user} /></LazyTab>}
      {currentRoute === "keyword_blocklist" && <LazyTab><AdminKeywordBlocklist user={user} /></LazyTab>}
      {(currentRoute === "reports" || currentRoute === "post_reports") && <LazyTab><ReportsDesk /></LazyTab>}

      {/* Finance */}
      {currentRoute === "wallet" && <LazyTab><AdminWalletTab user={user} /></LazyTab>}
      {currentRoute === "gifts" && <LazyTab><AdminGiftCredit user={user} /></LazyTab>}
      {currentRoute === "transactions" && <LazyTab><AdminTransactions user={user} /></LazyTab>}
      {currentRoute === "orders" && <LazyTab><AdminOrders /></LazyTab>}

      {/* Marketing & SEO */}
      {currentRoute === "seo" && <LazyTab><AdminSEO user={user} /></LazyTab>}
      {currentRoute === "advertisements" && <LazyTab><AdminAdvertisements user={user} /></LazyTab>}
      {(currentRoute === "video_posts" || currentRoute === "features") && <LazyTab><AdminVideoFeature feature="video_posts" /></LazyTab>}
      {currentRoute === "video_ads" && <LazyTab><AdminVideoFeature feature="video_ads" /></LazyTab>}
      {currentRoute === "video_music_check" && <LazyTab><AdminVideoFeature feature="copyright_music_check" /></LazyTab>}
      {currentRoute === "video_conversion" && <LazyTab><AdminVideoConversion /></LazyTab>}
      {currentRoute === "personal_feed" && <LazyTab><div className="space-y-4"><AdminVideoFeature feature="personal_feed" /><AdminFeedMix /></div></LazyTab>}
      {currentRoute === "feed_order" && <LazyTab><AdminVideoFeature feature="feed_newest_first" /></LazyTab>}
      {currentRoute === "app_footer" && <LazyTab><AdminVideoFeature feature="floating_footer" /></LazyTab>}
      {currentRoute === "app_review" && <LazyTab><AdminVideoFeature feature="review_card" /></LazyTab>}
      {currentRoute === "upload_resume" && <LazyTab><AdminVideoFeature feature="photo_upload_resume" /></LazyTab>}
      {currentRoute === "new_photos" && <LazyTab><AdminVideoFeature feature="photo_set_v2" /></LazyTab>}
      {currentRoute === "competition_fullsize" && <LazyTab><AdminVideoFeature feature="competition_fullsize_purge" /></LazyTab>}
      {currentRoute === "mention_groups" && <LazyTab><AdminVideoFeature feature="mention_groups" /></LazyTab>}
      {currentRoute === "mention_all_blocked" && <LazyTab><AdminVideoFeature feature="mention_all_blocked" /></LazyTab>}
      {currentRoute === "push_notification" && <LazyTab><AdminPushCentre /></LazyTab>}
      {currentRoute === "performance" && <LazyTab><AdminPerformance user={user} /></LazyTab>}
      {currentRoute === "announcements" && <LazyTab><AdminAnnouncements user={user} /></LazyTab>}
      {currentRoute === "newsletter_faq" && <LazyTab><AdminNewsletterFaq /></LazyTab>}
      {currentRoute === "analytics" && <LazyTab><AdminAnalytics user={user} /></LazyTab>}

      {/* Pages & Navigation */}
      {currentRoute === "page_management" && <LazyTab><AdminPageManagement user={user} /></LazyTab>}
      {currentRoute === "menu_builder" && <LazyTab><AdminMenuBuilder user={user} /></LazyTab>}
      {currentRoute === "redirects" && <LazyTab><AdminRedirects user={user} /></LazyTab>}

      {/* System */}
      {currentRoute === "settings" && <LazyTab><AdminSettings user={user} /></LazyTab>}
      {currentRoute === "auth_pages" && <LazyTab><AdminAuthPages user={user} /></LazyTab>}
      {currentRoute === "email_templates" && <LazyTab><AdminEmailTemplates user={user} /></LazyTab>}
      {currentRoute === "database" && <LazyTab><DatabaseModule /></LazyTab>}

      {/* Overview */}
      {currentRoute === "health" && <LazyTab><div className="space-y-4"><AdminAppHealth /><AdminScreenSpeed /><AdminFirstPostRate /><AdminHealth user={user} /></div></LazyTab>}
      {currentRoute === "app_events" && (
        <LazyTab>
          <div className="space-y-4">
            <header>
              <h2 className="text-lg font-semibold" style={{ fontFamily: "var(--font-heading)" }}>
                Error Log
              </h2>
              <p className="text-[11px] text-muted-foreground mt-1">
                Every recorded failure, with its code, what was expected, what actually happened,
                and where to look next. When a member reports a code such as DB-3002, find it here.
              </p>
            </header>
            <AdminAppEvents />
          </div>
        </LazyTab>
      )}
      {currentRoute === "jobs" && <LazyTab><AdminJobs /></LazyTab>}
      {currentRoute === "notifications_health" && <LazyTab><AdminNotificationsHealth /></LazyTab>}
      {currentRoute === "notification_centre" && <LazyTab><AdminNotificationCentre /></LazyTab>}
      {currentRoute === "test_agent" && <LazyTab><AdminTestAgent /></LazyTab>}
      {currentRoute === "activity_logs" && <LazyTab><AdminActivityLogs /></LazyTab>}
      {currentRoute === "admin_notifications" && <LazyTab><AdminNotifications /></LazyTab>}

      {/* Users & Community */}
      {currentRoute === "engagement" && <LazyTab><AdminEngagement user={user} /></LazyTab>}
      {currentRoute === "referrals" && <LazyTab><AdminReferrals user={user} /></LazyTab>}

      {/* Help & Support */}
      {currentRoute === "support_tickets" && <LazyTab><AdminSupportTickets user={user} /></LazyTab>}
      {currentRoute === "user_guide" && <LazyTab><AdminUserGuide /></LazyTab>}
      </>}
    </AdminLayout>
  );
};

export default AdminPanel;
