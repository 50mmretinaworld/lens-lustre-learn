import AutoBadge from "@/components/AutoBadge";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ownDisplayName } from "@/lib/ownDisplayName";
import { fadeUp } from "@/lib/motionVariants";
import ProfileLink from "@/components/ProfileLink";
import {
  User, Camera, Trophy, Calendar, Edit2, Shield, 
  Clock, Award, GraduationCap, Wallet, UserCheck, UserX, Users,
  MessageSquare, Heart, Globe, Lock, Settings, ImageIcon, Rss, ExternalLink,
  KeyRound, Mail, MapPin, Phone, ChevronRight, Eye, TrendingUp, Star
} from "lucide-react";
import ParticipantStageBadge, { ParticipantStageTimeline } from "@/components/judge/ParticipantStageBadge";
import { PARTICIPANT_PLACEMENT_LABELS, participantLabelForJudgingTag, normalizePlacementKey, canonicalMention } from "@/lib/judging/participantStageLabels";
import UserNextStepPanel from "@/components/UserNextStepPanel";
import JudgingStampBadge from "@/components/JudgingStampBadge";
import PhaseWatermark from "@/components/competition/PhaseWatermark";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Suspense, lazy, useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { supabase } from "@/integrations/supabase/client";
import { usePasswordReset } from "@/hooks/dashboard/useDashboardMutations";
import { useProfileCore } from "@/hooks/profile/useProfileData";
import { memberPath, CLAIM_URL_PATH } from "@/lib/urlHelpers";
import { useAcceptFriendRequest, useRemoveFriendship } from "@/hooks/social/useFriendshipMutations";
import { motion, AnimatePresence } from "framer-motion";

import ActiveDevices from "@/components/ActiveDevices";
import DeleteAccountSection from "@/components/settings/DeleteAccountSection";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import BlockedUsersSection from "@/components/settings/BlockedUsersSection";
import ProfileAnalytics from "@/components/profile/ProfileAnalytics";
import UserBadgeInline from "@/components/UserBadgeInline";
import UserIdentityBlock from "@/components/UserIdentityBlock";
import { getAdminIds, resolveBadges } from "@/lib/adminBrand";
import { useDashboardData, type MyCompEntry, type FriendRequest, type RecentPost } from "@/hooks/dashboard/useDashboardData";
import { useEntryPublicStatus, type EntryPublicStatusRow } from "@/hooks/judging/useEntryPublicStatus";
import { useUserEntriesInfinite } from "@/hooks/competition/useUserEntries";
import InfiniteScrollSentinel from "@/components/InfiniteScrollSentinel";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import { useI18n, useT } from "@/i18n/I18nContext";
import { LANGS } from "@/i18n/translations";
import { ArrowLeft } from "lucide-react";
import { ACCOUNT_ICONS, AccountCards, AccountSearch, type AccountCard, type SearchItem } from "@/components/account/AccountHome";
import { memberPhotoSrc } from "@/lib/photoProtection";
import MemberText from "@/components/MemberText";
import { PanelSection, SettingsCard, SettingsLinkRow, SettingsSection } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import { PreferencesSettings, PrivacySettings } from "@/components/settings/AppPreferencesSettings";
/* ───── animation helpers ───── */
/*
 * F-99 — STARTS VISIBLE, AND KEEPS ITS EXIT. A tab panel is page body: it is
 * always there, only its contents swap. `exit` is not a reason to start
 * invisible — F-89's own fix kept its exit and changed only the initial. Fading
 * OUT on the way to another tab is fine; starting at zero means a member whose
 * reveal never completes is looking at an empty tab.
 */
const tabContent = {
  initial: { opacity: 1, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.35 } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.2 } },
};

/* ───── types ───── */
interface Profile { full_name: string | null; avatar_url: string | null; bio: string | null; portfolio_url: string | null; photography_interests: string[] | null; created_at: string; city?: string; state?: string; country?: string; phone?: string; }
interface UserRole { role: string; created_at: string; }
interface ImageReport { photo_index: number; scores: { score: number; feedback: string | null }[]; comments: string[]; avg: number | null; }
interface CompGroup { competition_id: string; competition_slug: string | null; competition_title: string; competition_status: string; competition_current_round: string | null; competition_cover: string | null; entries: MyCompEntry[]; all_tags: { label: string; color: string; icon?: string; image_url?: string | null }[]; has_certificate: boolean; certificate_id: string | null; }

// Pages of "Your account" (Owner 30 Nov 2026: Google hub — no tab menu; ?tab= keeps old links working).
type TabKey = "overview" | "submissions" | "social" | "settings" | "preferences";

/* ================================================================ */
// Premium Members 4b: a follow asked for before joining is done once here (Sign-up lands on /dashboard). On demand (P13).
const PendingFollowRunner = lazy(() => import("@/pages/PremiumMembers").then((m) => ({ default: m.PendingFollowRunner })));

const Dashboard = () => {
  const t = useT();
  const { lang } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const { isAdmin } = useIsAdmin();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const acceptFriendMutation = useAcceptFriendRequest();
  const removeFriendMutation = useRemoveFriendship();
  const passwordResetMutation = usePasswordReset();
  const queryClient = useQueryClient();

  const activeTab = (searchParams.get("tab") as TabKey) || "overview";
  const setTab = (t: TabKey) => setSearchParams({ tab: t }, { replace: true });

  const { data: profileCore } = useProfileCore(user?.id);
  const profile = profileCore as (Profile | null);
  const { data: dashboardData, isLoading: dashLoading } = useDashboardData(user?.id);

  const roles = dashboardData?.roles || [];
  const friendRequests = dashboardData?.friendRequests || [];
  const recentPosts = dashboardData?.recentPosts || [];
  const myEntries = dashboardData?.myEntries || [];
  const upcomingComps = dashboardData?.upcomingComps || [];
  const certificates = dashboardData?.certificates || [];
  const enrollments = dashboardData?.enrollments || [];
  const suggestedPeople = dashboardData?.suggestedPeople || [];
  const userBadges = dashboardData?.userBadges || [];
  const loading = dashLoading;

  const [friendActionLoading, setFriendActionLoading] = useState<string | null>(null);
  const sendingReset = passwordResetMutation.isPending;
  const [statusFilter, setStatusFilter] = useState<string>("all");

  /* ── stats ── */
  const totalVotes = useMemo(() => myEntries.reduce((s, e) => s + e.vote_count, 0), [myEntries]);

  // Audit v6 P-01..P-06 — Single Source of Truth: entry status displayed
  // anywhere on the dashboard MUST come from useEntryPublicStatus / useGated-
  // EntryStatus, never from the raw `entry.status` column. Reading the raw
  // column leaks unpublished round outcomes (e.g. "rejected" / "shortlisted"
  // appearing on the photographer's submission card before the admin clicks
  // Publish Round N).
  const allEntryIdsForStatus = useMemo(
    () => myEntries.map(e => e.id).filter(Boolean),
    [myEntries],
  );
  const { data: publicStatusMap = {} } = useEntryPublicStatus(allEntryIdsForStatus);
  const gatedStatusOf = useCallback((e: MyCompEntry): string => {
    const ps = publicStatusMap[e.id];
    return ps?.public_status || "judging_in_progress";
  }, [publicStatusMap]);

  const filteredEntries = statusFilter === "all"
    ? myEntries
    : myEntries.filter(e => gatedStatusOf(e) === statusFilter);
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: myEntries.length };
    myEntries.forEach(e => {
      const s = gatedStatusOf(e);
      counts[s] = (counts[s] || 0) + 1;
    });
    return counts;
  }, [myEntries, gatedStatusOf]);

  useEffect(() => {
    if (!authLoading && !user) navigate("/login");
  }, [user, authLoading, navigate]);

  // Realtime: listen to friendships filtered to current user only
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel('dashboard-live')
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'friendships',
        filter: `requester_id=eq.${user.id}`,
      }, () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard(user.id) });
      })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'friendships',
        filter: `addressee_id=eq.${user.id}`,
      }, () => {
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard(user.id) });
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user, queryClient]);

  /* ── handlers ── */
  const handleFriendAction = async (friendshipId: string, action: "accept" | "decline", requesterId?: string) => {
    setFriendActionLoading(friendshipId);
    try {
      if (action === "accept") {
        await acceptFriendMutation.mutateAsync({ friendshipId, targetUserId: requesterId || friendshipId });
      } else {
        await removeFriendMutation.mutateAsync(friendshipId);
      }
      if (user) queryClient.invalidateQueries({ queryKey: queryKeys.dashboard(user.id) });
    } catch { /* errors handled by mutation hooks */ }
    setFriendActionLoading(null);
  };

  const handlePasswordReset = async () => {
    if (!user?.email) return;
    passwordResetMutation.mutate(user.email);
  };

  if (authLoading || loading || !user) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-xs text-muted-foreground animate-pulse">{t("common.loading")}</div>
      </main>
    );
  }

  const memberSince = profile?.created_at ? new Date(profile.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long" }) : "—";
  const displayName = ownDisplayName(profile?.full_name, user);
  const initials = displayName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  const hasRole = (role: string) => roles.some((r) => r.role === role);
  const getRoleDate = (role: string) => { const r = roles.find((r) => r.role === role); return r ? new Date(r.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : ""; };


  /* ───── "Your account" (Owner 30 Nov 2026: Google hub) ─────
   * No tab menu. ?tab= still names the page so every old link keeps working:
   *   (none) | overview → home · submissions → My entries · social → People
   *   settings → Privacy & security · preferences → Preferences
   */
  const view = activeTab === ("overview" as TabKey) ? "home" : activeTab;
  const goHome = () => setSearchParams({}, { replace: false });
  const firstName = displayName.split(" ")[0];
  const iosApp = isNativeIOSApp();
  const inJudging = statusCounts["judging_in_progress"] || 0;
  const langLabel = LANGS.find((l) => l.code === lang)?.label ?? "English";
  const personalStatus = !profile?.avatar_url
    ? "Add a profile photo"
    : !profile?.bio
    ? "Add a short bio so people know you"
    : !(profile?.photography_interests?.length)
    ? "Pick your photography interests"
    : "Photo, bio, contact, links and interests";
  const cards: AccountCard[] = [
    { key: "personal", icon: ACCOUNT_ICONS.Personal, title: "Personal info", status: personalStatus, attention: !profile?.avatar_url || !profile?.bio, to: "/edit-profile", action: "Manage your info" },
    { key: "entries", icon: ACCOUNT_ICONS.Entries, title: "My entries",
      status: myEntries.length === 0 ? "No competition entries yet" : `${myEntries.length} ${myEntries.length === 1 ? "entry" : "entries"}${inJudging ? ` · ${inJudging} in judging` : ""}`,
      to: "/dashboard?tab=submissions", action: myEntries.length ? "See entries and results" : "See entries" },
    { key: "people", icon: ACCOUNT_ICONS.People, title: "People",
      status: friendRequests.length ? `${friendRequests.length} friend ${friendRequests.length === 1 ? "request" : "requests"} waiting` : "Friends, requests and your wall",
      attention: friendRequests.length > 0, to: "/dashboard?tab=social", action: friendRequests.length ? "Review requests" : "Open" },
    { key: "privacy", icon: ACCOUNT_ICONS.Privacy, title: "Privacy & security", status: "Password, who sees you, signed-in devices", to: "/dashboard?tab=settings", action: "Review" },
    { key: "prefs", icon: ACCOUNT_ICONS.Preferences, title: "Preferences", status: `${langLabel} · notifications · mobile data`, to: "/dashboard?tab=preferences", action: "Change" },
    iosApp
      ? { key: "certs", icon: ACCOUNT_ICONS.Certificates, title: "Certificates", status: certificates.length ? `${certificates.length} earned` : "None yet", to: "/certificates", action: "Open" }
      : { key: "wallet", icon: ACCOUNT_ICONS.Wallet, title: "Wallet & certificates", status: certificates.length ? `${certificates.length} ${certificates.length === 1 ? "certificate" : "certificates"} earned` : "Balance, history and certificates", to: "/wallet", action: "Wallet",
          links: [{ label: "Wallet", to: "/wallet" }, { label: "Certificates", to: "/certificates" }] },
  ];
  const searchItems: SearchItem[] = [
    { label: "Name", hint: "Personal info", to: "/edit-profile", words: "full name" },
    { label: "Profile photo", hint: "Personal info", to: "/edit-profile", words: "picture avatar" },
    { label: "Bio", hint: "Personal info", to: "/edit-profile", words: "about me description" },
    { label: "Birthday", hint: "Personal info", to: "/edit-profile", words: "date of birth dob age" },
    { label: "Phone and WhatsApp", hint: "Personal info · contact", to: "/edit-profile", words: "mobile number" },
    { label: "Address", hint: "Personal info · contact", to: "/edit-profile", words: "city country postal" },
    { label: "Links", hint: "Personal info", to: "/edit-profile", words: "facebook instagram x twitter youtube website portfolio" },
    { label: "Photography interests", hint: "Personal info", to: "/edit-profile", words: "categories genres" },
    { label: "Password", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "reset change login" },
    { label: "Hide from search engines", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "google bing seo" },
    { label: "Active status", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "online green dot" },
    { label: "Read receipts", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "seen tick messages" },
    { label: "Signed-in devices", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "sessions logout sign out" },
    { label: "Blocked members", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "block" },
    { label: "Delete account", hint: "Privacy & security", to: "/dashboard?tab=settings", words: "remove close" },
    { label: "Language", hint: "Preferences", to: "/dashboard?tab=preferences", words: "english hindi bangla" },
    { label: "Notifications", hint: "Preferences", to: "/settings/notifications", words: "alerts push email" },
    { label: "Saved for no internet", hint: "Preferences", to: "/settings/offline", words: "offline videos download" },
    { label: "Save mobile data", hint: "Preferences", to: "/dashboard?tab=preferences", words: "data saver" },
    { label: "My entries", hint: "Competition entries and results", to: "/dashboard?tab=submissions", words: "submissions competition results score" },
    { label: "Friend requests", hint: "People", to: "/dashboard?tab=social", words: "friends network" },
    ...(iosApp ? [] : [{ label: "Wallet", hint: "Balance and history", to: "/wallet", words: "money credits" }]),
    { label: "Certificates", hint: "Earned in competitions", to: "/certificates", words: "awards" },
  ];
  const pageTitle: Record<string, string> = {
    submissions: "My entries",
    social: "People",
    settings: "Privacy & security",
    preferences: "Preferences",
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Suspense fallback={null}><PendingFollowRunner /></Suspense>
      <div className="container mx-auto max-w-4xl px-3 py-4 md:px-4 md:py-8">
        {view === "home" ? (
          <div className="space-y-6">
            {/* Hero: photo, name, one line */}
            <motion.div initial="hidden" animate="visible" variants={fadeUp} custom={0} className="flex flex-col items-center text-center">
              <Link to="/profile" className="shrink-0" aria-label="Open my profile">
                {profile?.avatar_url ? (
                  <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={profile.avatar_url} alt={displayName} className="h-20 w-20 rounded-full object-cover border border-border" />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10">
                    <span className="text-2xl font-medium text-primary">{initials}</span>
                  </div>
                )}
              </Link>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                {/*
                  * F-98c — THE MEMBER'S OWN NAME, ON THEIR OWN DASHBOARD. Deliberately NOT a link (the photo above
                  * is); "deliberate" is a stated answer, "missing" is nobody having decided.
                  */}
                <h1 className="text-xl font-semibold md:text-2xl" data-unlinked="deliberate">{displayName}</h1>
                {userBadges.length > 0 && <UserBadgeInline badges={userBadges} size="full" userId={user?.id} name={profile?.full_name ?? null} />}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                {hasRole("admin") && <span title={`Since ${getRoleDate("admin")}`} className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground">{t("msheet.admin")}</span>}
                {hasRole("judge") && <span title={`Since ${getRoleDate("judge")}`} className="rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground">{t("msheet.judge")}</span>}
                {hasRole("registered_photographer") && <span title={`Verified ${getRoleDate("registered_photographer")}`} className="rounded-md bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">{t("menu.badge.photographer")}</span>}
                {hasRole("content_editor") && <span title={`Since ${getRoleDate("content_editor")}`} className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">{t("dash.badge.contributor")}</span>}
                {hasRole("student") && <span title={`Since ${getRoleDate("student")}`} className="rounded-md bg-accent/20 px-2 py-0.5 text-[11px] font-medium text-accent-foreground">{t("menu.badge.student")}</span>}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Welcome, {firstName}. Manage your info, entries, people and privacy.
              </p>
            </motion.div>

            <AccountSearch items={searchItems} />

            <AccountCards cards={cards} />

            {/* Profile insights — only the member sees these */}
            {profile && <ProfileAnalytics userId={user.id} createdAt={profile.created_at} />}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Button type="button" variant="ghost" size="sm" onClick={goHome} className="-ml-2 h-8 px-2 text-muted-foreground">
                <ArrowLeft /> Your account
              </Button>
              <h1 className="mt-1 text-xl font-semibold md:text-2xl">{pageTitle[view] ?? "Your account"}</h1>
            </div>
            <AnimatePresence mode="wait">
              {view === "submissions" && (
                <motion.div key="submissions" {...tabContent}>
                  <SubmissionsTab
                    myEntries={filteredEntries} statusFilter={statusFilter}
                    setStatusFilter={setStatusFilter} statusCounts={statusCounts}
                    certificates={certificates}
                    userId={user?.id}
                    loadedCount={myEntries.length}
                  />
                </motion.div>
              )}
              {view === "social" && (
                <motion.div key="social" {...tabContent}>
                  <SocialTab
                    friendRequests={friendRequests} recentPosts={recentPosts}
                    user={user} profile={profile} handleFriendAction={handleFriendAction}
                    friendActionLoading={friendActionLoading}
                  />
                </motion.div>
              )}
              {view === "settings" && (
                <motion.div key="settings" {...tabContent}>
                  <SettingsTab
                    user={user} profile={profile}
                    sendingReset={sendingReset} handlePasswordReset={handlePasswordReset}
                  />
                </motion.div>
              )}
              {view === "preferences" && (
                <motion.div key="preferences" {...tabContent}>
                  <PreferencesSettings />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </main>
  );
};
/* ================================================================
   SUBMISSIONS TAB — Competition-grouped 1:1 cards
   ================================================================ */
// Plan Phase 5 / Task 5.6 — labels sourced from PARTICIPANT_PLACEMENT_LABELS
// (mirror of v3_stage_catalog). Only gradient + emoji live here.
const PLACEMENT_CONFIG: Record<string, { label: string; gradient: string; emoji: string }> = {
  winner:          { label: PARTICIPANT_PLACEMENT_LABELS.winner,          gradient: "from-yellow-500 via-amber-400 to-yellow-600", emoji: "🏆" },
  "1st_runner_up": { label: PARTICIPANT_PLACEMENT_LABELS["1st_runner_up"], gradient: "from-slate-300 via-gray-200 to-slate-400",    emoji: "🥈" },
  "2nd_runner_up": { label: PARTICIPANT_PLACEMENT_LABELS["2nd_runner_up"], gradient: "from-amber-700 via-orange-600 to-amber-800",  emoji: "🥉" },
  honorary_mention: { label: PARTICIPANT_PLACEMENT_LABELS.honorary_mention, gradient: "from-purple-600 via-violet-500 to-purple-700", emoji: "🎖️" },
  special_jury:     { label: PARTICIPANT_PLACEMENT_LABELS.special_jury,     gradient: "from-cyan-600 via-sky-500 to-cyan-700",       emoji: "🏅" },
  top_50:           { label: PARTICIPANT_PLACEMENT_LABELS.top_50,           gradient: "from-emerald-600 via-green-500 to-emerald-700", emoji: "⭐" },
  top_100:          { label: PARTICIPANT_PLACEMENT_LABELS.top_100,          gradient: "from-teal-600 via-emerald-500 to-teal-700",   emoji: "🌟" },
  finalist:         { label: PARTICIPANT_PLACEMENT_LABELS.finalist,         gradient: "from-indigo-600 via-blue-500 to-indigo-700",  emoji: "🏵️" },
};

const PlacementBadge = ({ placement }: { placement: string }) => {
  // BUG-032: public_placement arrives in token form (runner_up_1) or enum
  // form (1st_runner_up); normalize before lookup so badges always render.
  const normalized = normalizePlacementKey(placement) ?? placement;
  const config = PLACEMENT_CONFIG[normalized];
  if (!config) return null;
  return (
    <motion.div
      initial={{ scale: 0, rotate: -20 }}
      animate={{ scale: 1, rotate: 0 }}
      transition={{ type: "spring", stiffness: 300, damping: 15, delay: 0.2 }}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r ${config.gradient} text-white shadow-lg`}
    >
      <motion.span
        animate={{ scale: [1, 1.2, 1] }}
        transition={{ repeat: Infinity, duration: 2, ease: "easeInOut" }}
        className="text-sm"
      >
        {config.emoji}
      </motion.span>
      <span className="text-[10px] font-bold">
        {config.label}
      </span>
    </motion.div>
  );
};

/**
 * U-4 (Audit v6 P-01/P-05) — gated participant pill.
 *
 * Previous behaviour read raw `entryStatus` (DB `competition_entries.status`)
 * which leaks unpublished round outcomes (rejected / shortlisted / winner)
 * to the participant before the admin clicks "Declare Round N". Per Spec v3
 * §7 and the publish-gate contract, every participant-facing surface MUST
 * derive its display status from the gated source (`useEntryPublicStatus` /
 * `useGatedEntryStatus`).
 *
 * Caller (SubmissionsTab) now passes the already-loaded gated row from
 * `publicStatusMap`. We honour the verification override and fall back to
 * `judging_in_progress` whenever the row is missing or unpublished.
 *
 * The `compStatus === "result"` short-circuit kept the old "Results Declared"
 * pill — but only fires when there is NO gated outcome yet (i.e. competition
 * is in result phase but THIS entry's round has not yet been declared).
 */
const CompetitionStatusLabel = ({
  gatedRow,
  compStatus,
}: {
  gatedRow: EntryPublicStatusRow | undefined;
  compStatus: string;
}) => {
  const t = useT();
  const gated = gatedRow?.public_status;
  const placement = gatedRow?.public_placement;
  const isPublished = gated && gated !== "judging_in_progress";

  // Competition is being judged and this entry has no published outcome yet.
  if (!isPublished && (compStatus === "judging" || compStatus === "result")) {
    if (compStatus === "result") {
      return <ParticipantStageBadge status="results_declared" tags={[]} compact />;
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 border border-yellow-500/40 text-yellow-600 bg-yellow-500/5 rounded-full font-semibold">
        <Clock className="h-2.5 w-2.5" /> {t("dash.judgingInProgress")}
      </span>
    );
  }

  // Submission phase or pre-publish for any other state — show neutral.
  if (!gated) {
    return <ParticipantStageBadge status="submitted" tags={[]} compact />;
  }

  // R4 Awards integrity (mem://judging/awards-integrity-phase2.4):
  // when an award placement is set (special_jury / honorary_mention /
  // runner_up_1 / runner_up_2 / winner), the badge MUST reflect the AWARD,
  // not the bare "finalist" progression status. Without this, a Special
  // Jury entry looks identical to a non-awarded finalist on the dashboard.
  const PLACEMENT_AWARDS = new Set([
    "winner",
    "runner_up_1",
    "runner_up_2",
    "honorary_mention",
    "special_jury",
  ]);
  // S11: any Mention spelling is the one honorary_mention award.
  if (placement && PLACEMENT_AWARDS.has(canonicalMention(placement))) {
    return <ParticipantStageBadge status={canonicalMention(placement)} tags={[]} compact />;
  }

  return <ParticipantStageBadge status={gated} tags={[]} compact />;
};

const SubmissionsTab = ({ myEntries, statusFilter, setStatusFilter, statusCounts, certificates, userId, loadedCount }: { myEntries: MyCompEntry[]; statusFilter: string; setStatusFilter: (s: string) => void; statusCounts: Record<string, number>; certificates: any[]; userId: string | undefined; loadedCount: number }) => {
  const navigate = useNavigate();
  const t = useT();
  const statuses = ["all", "submitted", "approved", "round1_qualified", "round2_qualified", "finalist", "winner", "rejected", "hold"];
  const STATUS_KEYS: Record<string, string> = {
    all: "dash.status.all", submitted: "dash.status.submitted", approved: "dash.status.approved",
    round1_qualified: "dash.status.round1", round2_qualified: "dash.status.round2",
    finalist: "dash.status.finalist", winner: "dash.status.winner",
    rejected: "dash.status.rejected", hold: "dash.status.hold",
  };

  // Judging v5 / Rule #5 + #6 — photographer sees nothing about their entry's
  // round status/tags until the admin explicitly publishes that round's results.
  const allEntryIds = useMemo(() => myEntries.map(e => (e as any).id).filter(Boolean), [myEntries]);
  const { data: publicStatusMap = {} } = useEntryPublicStatus(allEntryIds);

  // Audit v6 / P-05 — surface entries beyond the dashboard's first 50 so heavy
  // participants don't silently lose visibility of older submissions. The dashboard
  // pre-loads the enriched first page (used for stats + filters above); anything
  // older is paginated in here as a lightweight "older entries" section.
  const olderEntriesQuery = useUserEntriesInfinite(userId);
  const olderEntries = useMemo(() => {
    const all = olderEntriesQuery.data?.pages.flat() ?? [];
    // Drop rows we already have in the enriched first page (stable de-dupe by id).
    const known = new Set(allEntryIds);
    return all.filter((row) => !known.has(row.id));
  }, [olderEntriesQuery.data, allEntryIds]);

  // Group entries by competition
  const compGroups = useMemo(() => {
    const groups: Record<string, CompGroup> = {};
    // Certificates are written with reference_id = ENTRY id (Certificates.tsx
    // handleRequest), while legacy rows hold the COMPETITION id. Dual-match
    // both so "View Certificate" surfaces for entry-referenced certs.
    const entryIdToCompId = new Map(myEntries.map(e => [e.id, e.competition_id]));
    const certForCompetition = (competitionId: string) =>
      certificates.find(c =>
        c.reference_id === competitionId || entryIdToCompId.get(c.reference_id) === competitionId
      );
    myEntries.forEach(entry => {
      if (!groups[entry.competition_id]) {
        const cert = certForCompetition(entry.competition_id);
        groups[entry.competition_id] = {
          competition_id: entry.competition_id,
          competition_slug: entry.competition_slug,
          competition_title: entry.competition_title,
          competition_status: entry.competition_status,
          competition_current_round: entry.competition_current_round,
          competition_cover: entry.competition_cover,
          entries: [],
          all_tags: [],
          has_certificate: !!cert,
          certificate_id: cert?.id || null,
        };
      }
      groups[entry.competition_id].entries.push(entry);
      entry.tags.forEach(tag => {
        if (!groups[entry.competition_id].all_tags.some(t => t.label === tag.label)) {
          groups[entry.competition_id].all_tags.push(tag);
        }
      });
    });
    return Object.values(groups);
  }, [myEntries, certificates]);

  return (
    <div className="space-y-4">
      {/* Filter pills */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] text-muted-foreground mr-1">{t("dash.filter")}</span>
        {statuses.map(s => (
          <button key={s} onClick={() => setStatusFilter(s)}
            className={`text-[11px] px-3 py-1 border transition-all duration-300 ${statusFilter === s ? "border-primary text-primary bg-primary/10" : "border-border text-muted-foreground hover:border-primary/50"}`}
           
          >
            {STATUS_KEYS[s] ? t(STATUS_KEYS[s]) : s}
            {statusCounts[s] ? <span className="ml-1 text-[10px] opacity-60">({statusCounts[s]})</span> : null}
          </button>
        ))}
      </div>

      {/* Competition Cards Grid — click navigates to inner page */}
      {compGroups.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {compGroups.map((group, i) => {
            // Judging v5: only reveal placement/tags if at least one of this
            // group's entries has a public_status other than `judging_in_progress`
            // (i.e. the admin has published this round's results).
            const anyPublished = group.entries.some(e => {
              const ps = publicStatusMap[(e as any).id];
              return ps && ps.public_status && ps.public_status !== "judging_in_progress";
            });
            const judgingInProgress = !anyPublished &&
              (group.competition_status === "judging" || group.competition_status === "result");
            // Audit v6 P-01: derive winner / placement from the gated public_status map,
            // never from raw entry.status / entry.placement (those leak before publish).
            const gatedFor = (e: any) => publicStatusMap[e.id];
            const hasWinner = anyPublished && group.entries.some(e => {
              const g = gatedFor(e);
              return g?.public_status === "winner" || g?.public_placement === "winner";
            });
            const hasRunnerUp = anyPublished && group.entries.some(e => {
              const g = gatedFor(e);
              return g?.public_placement === "1st_runner_up" || g?.public_placement === "2nd_runner_up";
            });
            const bestPlacement = anyPublished
              ? (group.entries.map(gatedFor).find(g => g?.public_placement)?.public_placement
                  || (group.entries.map(gatedFor).find(g => g?.public_status === "winner") ? "winner" : null))
              : null;
            const firstPhoto = group.entries[0]?.photos[0];

            return (
              <motion.div
                key={group.competition_id}
                variants={fadeUp}
                custom={i * 0.06}
                initial="hidden"
                animate="visible"
                className="col-span-1"
              >
                <div
                  className="group relative cursor-pointer border-2 border-border hover:border-primary/50 transition-all duration-300 overflow-hidden"
                  onClick={() => navigate(`/dashboard/submission/${group.competition_id}`)}
                >
                  <div className="aspect-square relative overflow-hidden">
                    {/* Show cover image or first entry photo as fallback */}
                    {(group.competition_cover || firstPhoto) ? (
                      <img
                        src={group.competition_cover || (memberPhotoSrc(firstPhoto, 600) ?? undefined)}
                        alt={group.competition_title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                        loading="lazy"
                        onContextMenu={(e) => e.preventDefault()}
                        draggable={false}
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20 flex items-center justify-center">
                        <Trophy className="h-10 w-10 text-primary/30" />
                      </div>
                    )}

                    {/* Step 20: phase watermark on competition cover during judging */}
                    <PhaseWatermark
                      phase={group.competition_status}
                      currentRound={group.competition_current_round}
                      surface="card"
                    />

                    {/* Dark gradient overlay */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />

                    {/* Placement badge — always shows */}
                    {bestPlacement && (
                      <div className="absolute top-2 right-2 z-10">
                        <PlacementBadge placement={bestPlacement} />
                      </div>
                    )}

                    {/* Competition title overlay */}
                    <div className="absolute bottom-0 left-0 right-0 p-3">
                      <h4 className="text-white text-sm font-light leading-tight line-clamp-2">
                        {group.competition_title}
                      </h4>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <span className="text-white/60 text-[11px]">
                          {group.entries.length} {group.entries.length === 1 ? t("dash.entry") : t("dash.entriesLower")}
                        </span>
                        <CompetitionStatusLabel
                          gatedRow={publicStatusMap[(group.entries[0] as any)?.id]}
                          compStatus={group.competition_status}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Tags + Certificate below card — gated by Publish (Rule #5/#6) */}
                  <div className="p-2 bg-card space-y-1.5">
                    {judgingInProgress ? (
                      <p className="text-[11px] text-muted-foreground/70">
                        {t("dash.judgingInProgress")}
                      </p>
                    ) : (
                      <>
                        {anyPublished && group.all_tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {group.all_tags.map(tag => (
                              <JudgingStampBadge key={tag.label} label={participantLabelForJudgingTag(tag.label)} color={tag.color} icon={tag.icon} imageUrl={tag.image_url} size="sm" />
                            ))}
                          </div>
                        )}
                        {group.has_certificate && group.certificate_id && (
                          <Link
                            to="/certificates"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline"
                           
                          >
                            <Award className="h-3 w-3" /> {t("dash.viewCertificate")}
                          </Link>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className="border border-dashed border-border p-10 text-center">
          <ImageIcon className="h-6 w-6 text-muted-foreground/20 mx-auto mb-2" />
          <p className="text-xs text-muted-foreground mb-3">
            {statusFilter === "all" ? t("dash.noEntriesCta") : t("dash.noEntriesFilter")}
          </p>
          <Link to="/competitions" className="inline-flex items-center gap-2 text-[10px] px-4 py-2 border border-border hover:border-primary hover:text-primary transition-all duration-500">
            <Trophy className="h-3 w-3" /> {t("dash.browseCompetitions")}
          </Link>
        </div>
      )}

      {/*
        Audit v6 / P-05 — paginated tail for participants with >50 entries.
        Only shown on the unfiltered view (status filter operates on the
        enriched dashboard slice). Older entries are listed in compact form
        and link out to the per-competition submission page for full detail.
      */}
      {statusFilter === "all" && loadedCount >= 50 && userId && (
        <div className="space-y-3">
          {olderEntries.length > 0 && (
            <>
              <div className="border-t border-border pt-4">
                <span className="text-[11px] text-muted-foreground">
                  {t("dash.olderEntries")}
                </span>
              </div>
              <div className="rounded-2xl border border-border/50 bg-card/30 divide-y divide-border/40 overflow-hidden">
                {olderEntries.map((entry) => (
                  <Link
                    key={entry.id}
                    to={`/dashboard/submission/${entry.competition_id}`}
                    className="flex items-center gap-3 p-3 hover:bg-muted/30 transition-colors group"
                  >
                    {entry.photos[0] && (
                      <img
                        src={memberPhotoSrc(entry.photos[0], 320) ?? undefined}
                        alt={entry.title}
                        className="h-12 w-12 object-cover border border-border"
                        loading="lazy"
                        onContextMenu={(e) => e.preventDefault()}
                        draggable={false}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-foreground truncate group-hover:text-primary transition-colors">
                        {entry.title}
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {entry.competition?.title ?? "—"} · {new Date(entry.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <ChevronRight className="h-3 w-3 text-muted-foreground/40 group-hover:text-primary transition-colors" />
                  </Link>
                ))}
              </div>
            </>
          )}
          <InfiniteScrollSentinel
            onLoadMore={() => olderEntriesQuery.fetchNextPage()}
            hasNextPage={!!olderEntriesQuery.hasNextPage}
            isFetching={olderEntriesQuery.isFetchingNextPage || olderEntriesQuery.isLoading}
            showEndMarker={olderEntries.length > 0}
            endLabel={t("dash.noMoreEntries")}
            loadingLabel={t("dash.loadingOlder")}
          />
        </div>
      )}
    </div>
  );
};
/* ================================================================
   SETTINGS TAB
   ================================================================ */
const SettingsTab = ({ user, profile, sendingReset, handlePasswordReset }: any) => {
  const t = useT();
  return (
  <div className="space-y-3">
    {/* Account — the ONE place for e-mail + password (Owner 30 Nov 2026: no duplicates in Edit Profile) */}
    <SettingsSection icon={Mail} title={t("dash.accountInfo")}>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <span className="block text-sm">{t("dash.emailAddress")}</span>
          <span className="block truncate text-xs text-muted-foreground">{user.email} · {t("dash.fixed")}</span>
        </div>
      </div>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <KeyRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <span className="block text-sm">{t("auth.password")}</span>
          <span className="block text-xs text-muted-foreground">We'll e-mail you a link to set a new one.</span>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={handlePasswordReset} disabled={sendingReset} className="shrink-0">
          {sendingReset ? t("dash.sending") : t("dash.resetPassword")}
        </Button>
      </div>
    </SettingsSection>

    {/* Privacy switches (moved here from Edit Profile) */}
    {user && <PrivacySettings userId={user.id} />}

    {/* Active Devices */}
    {user && <ActiveDevices userId={user.id} />}

    {/* Danger Zone — self-serve permanent account deletion (Play/Apple requirement) */}
    <BlockedUsersSection />

    <DeleteAccountSection />
  </div>
  );
};

/* ================================================================
   SOCIAL TAB
   ================================================================ */
const SocialTab = ({ friendRequests, recentPosts, user, profile, handleFriendAction, friendActionLoading }: any) => {
  const t = useT();
  return (
  <div className="space-y-4">
    <div className="flex flex-wrap gap-2">
      {[
        { icon: Users, labelKey: "dash.friendsNetwork", to: "/friends" },
        // F-95 — by NAME, never by id. `profile` is the member's own row.
        { icon: MessageSquare, labelKey: "menu.myWall", to: memberPath(profile?.custom_url) ? `${memberPath(profile?.custom_url)}?section=wall` : CLAIM_URL_PATH },
        { icon: Rss, labelKey: "nav.feed", to: "/feed" },
        { icon: Star, labelKey: "dash.discoverPhotographers", to: "/discover" },
      ].map(l => (
        <Link key={l.to} to={l.to} className="inline-flex items-center gap-1.5 text-[10px] px-3 py-2 border border-border hover:border-primary hover:text-primary transition-all duration-300">
          <l.icon className="h-3 w-3" /> {t(l.labelKey)}
        </Link>
      ))}
    </div>
    <div>
      <div className="flex items-center gap-2 mb-2">
        <Users className="h-3.5 w-3.5 text-primary" />
        <span className="text-[11px] text-muted-foreground">
          {t("notif.friendRequests")}
          {friendRequests.length > 0 && <span className="ml-1.5 inline-flex items-center justify-center h-4 min-w-[1rem] px-1 text-[10px] bg-primary text-primary-foreground rounded-full">{friendRequests.length}</span>}
        </span>
      </div>
      {friendRequests.length > 0 ? (
        <div className="rounded-2xl border border-border/50 bg-card/30 divide-y divide-border/40 overflow-hidden">
          {friendRequests.map((req: FriendRequest) => {
            const name = req.requester_name || t("dash.unknownUser");
            const reqInitials = name.split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2);
            return (
              <div key={req.id} className="flex items-center gap-3 p-3">
                <ProfileLink userId={req.requester_id} handle={req.requester_handle} className="shrink-0">
                  {req.requester_avatar ? <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={req.requester_avatar} alt={name} className="w-9 h-9 rounded-full object-cover" /> : <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center"><span className="text-xs font-light text-primary">{reqInitials}</span></div>}
                </ProfileLink>
                <div className="flex-1 min-w-0">
                  <ProfileLink userId={req.requester_id} handle={req.requester_handle} className="text-xs font-light hover:text-primary transition-colors">{name}</ProfileLink>
                  <AutoBadge userId={req.requester_id} only="verified" />
                  <p className="text-[11px] text-muted-foreground"><TimeAgo date={req.created_at} /></p>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button onClick={() => handleFriendAction(req.id, "accept", req.requester_id)} disabled={friendActionLoading === req.id} className="text-[11px] px-2.5 py-1 border border-primary/50 text-primary hover:bg-primary hover:text-primary-foreground transition-all duration-300 disabled:opacity-50">{t("dash.accept")}</button>
                  <button onClick={() => handleFriendAction(req.id, "decline")} disabled={friendActionLoading === req.id} className="text-[11px] px-2.5 py-1 border border-border text-muted-foreground hover:border-destructive hover:text-destructive transition-all duration-300 disabled:opacity-50">{t("dash.decline")}</button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="border border-dashed border-border p-6 text-center">
          <p className="text-[10px] text-muted-foreground">{t("dash.noPendingRequests")}</p>
        </div>
      )}
    </div>
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] text-muted-foreground">{t("dash.wallPosts")}</span>
        <Link to={memberPath(profile?.custom_url) ?? "/friends"} className="text-[11px] text-primary hover:underline">{t("dash.viewAllArrow")}</Link>
      </div>
      {recentPosts.length > 0 ? (
        <div className="rounded-2xl border border-border/50 bg-card/30 divide-y divide-border/40 overflow-hidden">
          {recentPosts.map((post: RecentPost) => (
            <div key={post.id} className="p-3">
              <p className="text-xs text-foreground line-clamp-2 mb-1"><MemberText text={post.content} /></p>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <TimeAgo date={post.created_at} />
                {post.like_count > 0 && <span className="inline-flex items-center gap-0.5"><Heart className="h-2.5 w-2.5" />{post.like_count}</span>}
                {post.comment_count > 0 && <span className="inline-flex items-center gap-0.5"><MessageSquare className="h-2.5 w-2.5" />{post.comment_count}</span>}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="border border-dashed border-border p-6 text-center">
          <p className="text-[10px] text-muted-foreground">{t("dash.noPostsYet")}</p>
        </div>
      )}
    </div>
  </div>
  );
};

/* ================================================================
   SHARED COMPONENTS
   ================================================================ */
const StatusBadge = ({ status }: { status: string }) => (
  <ParticipantStageBadge status={status} tags={[]} compact />
);

const TimeAgo = ({ date }: { date: string }) => {
  const t = useT();
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  let text = t("dash.justNow");
  if (mins >= 1 && mins < 60) text = `${mins}m`;
  else if (mins >= 60 && mins < 1440) text = `${Math.floor(mins / 60)}h`;
  else if (mins >= 1440 && mins < 10080) text = `${Math.floor(mins / 1440)}d`;
  else if (mins >= 10080) text = new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return <span>{text}</span>;
};

const ActivityItem = ({ icon, title, description, time }: { icon: React.ReactNode; title: string; description: string; time: string; }) => (
  <div className="flex items-start gap-3 p-3">
    <div className="mt-0.5 text-primary">{icon}</div>
    <div className="flex-1 min-w-0">
      <p className="text-xs font-light">{title}</p>
      <p className="text-[10px] text-muted-foreground">{description}</p>
    </div>
    <span className="text-[11px] text-muted-foreground shrink-0">{time}</span>
  </div>
);

export default Dashboard;
