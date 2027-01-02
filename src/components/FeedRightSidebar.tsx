import { useState, useRef, useMemo, useEffect } from "react";
import { getAdminIds } from "@/lib/adminBrand";
import { usePeopleSuggestions, useRememberShownSuggestions } from "@/hooks/social/usePeopleSuggestions";
import AdZone from "@/components/ads/AdZone";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import ProfileLink from "@/components/ProfileLink";
import AutoBadge from "@/components/AutoBadge";
import { UserPlus, Users, Trophy, Clock, BookOpen, Award } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { useT } from "@/i18n/I18nContext";
import UserIdentityBlock from "@/components/UserIdentityBlock";
import { useRowHandles } from "@/hooks/profile/useMemberHandles";
import AnonymousSidebarFallback from "@/components/AnonymousSidebarFallback";
import SidebarTopContributors from "@/components/sidebar/SidebarTopContributors";
import type { SidebarData } from "@/hooks/core/useDashboardInit";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { isPaidCourse } from "@/lib/native/iosReview";
import { memberPhotoSrc } from "@/lib/photoProtection";
import { displayName } from "@/lib/displayName";

const headingFont = { fontFamily: "var(--font-heading)" };
const bodyFont = { fontFamily: "var(--font-body)" };
const displayFont = { fontFamily: "var(--font-display)" };

interface RightSidebarSections {
  sponsored: boolean;
  people_you_may_know: boolean;
  competitions: boolean;
  courses: boolean;
  winners: boolean;
}

const defaultSections: RightSidebarSections = {
  sponsored: true,
  people_you_may_know: true,
  competitions: true,
  courses: true,
  winners: true,
};

interface FeedRightSidebarProps {
  sidebarData?: SidebarData | null;
  isLoading?: boolean;
}

const FeedRightSidebar = ({ sidebarData, isLoading: dashboardLoading }: FeedRightSidebarProps) => {
  const { user, loading } = useAuth();
  const t = useT();
  const hadUserRef = useRef(false);
  const [requestedIds, setRequestedIds] = useState<Set<string>>(new Set());
  const [adminIds, setAdminIds] = useState<Set<string>>(new Set());

  // Derive all data from sidebarData — ZERO independent fetches
  const sections = useMemo<RightSidebarSections>(() => {
    if (!sidebarData?.sections) return defaultSections;
    return { ...defaultSections, ...(sidebarData.sections as any) };
  }, [sidebarData?.sections]);

  // Owner 11 Dec 2026: new names on every refresh — the shared list (usePeopleSuggestions).
  const { seed: suggestionSeed, people: rawSuggestions } = usePeopleSuggestions(sidebarData);
  /*
   * F-98b — dashboard-init does NOT return custom_url.
   *
   * These people arrive from the `dashboard-init` EDGE FUNCTION, not from a
   * client query, which is why the tree-wide 'every select carrying
   * full_name must carry custom_url' rule could not see them: there is no
   * select here to widen. supabase/functions/dashboard-init/index.ts:452
   * builds each row as { id, full_name, avatar_url, mutual_count } and that
   * file is not this lane's to change.
   *
   * So the handle is resolved through the shared batched bridge — ONE lookup
   * for the whole list, never one per link. FeedLeftSidebar already did this
   * for birthdays and milestones from the same payload; this sidebar read
   * s.custom_url directly and got undefined for every member, which is how
   * five names in People You May Know shipped dead.
   */
  /*
   * F-98c — THE HANDLE NOW TRAVELS WITH THE NAME.
   *
   * This read `useMemberHandles(...)`: a second, batched round trip that
   * fetched custom_url for members whose names had already arrived without it.
   * The auditor's ruling on 2026-09-05, and it is the right one — two
   * mechanisms delivering one handle is how the two drift apart, which is the
   * same argument this codebase already made about author_badges. The server
   * now carries custom_url in the row (dashboard-init/index.ts suggestions
   * literal), so the bridge is withdrawn rather than stacked on top of the fix.
   */
  const upcomingComps = sidebarData?.competitions ?? [];
  // App Store 3.1.1: no paid courses in the iOS app.
  const coursePreviews = (sidebarData?.courses ?? []).filter((c: any) => !(isNativeIOSApp() && isPaidCourse(c)));
  const winners = sidebarData?.winners ?? [];

  // Admin profiles cannot receive friend requests (follow-only).
  //
  // 2026-08-01: this used to call `app_has_role` once PER suggestion inside a
  // Promise.all — a textbook N+1, measured at 5 requests on a normal feed load
  // and growing with the suggestion list. `getAdminIds()` answers the same
  // question for everyone in ONE call and memoises the result for the session,
  // and the page already calls it elsewhere, so this costs nothing at all now.
  useEffect(() => {
    if (rawSuggestions.length === 0) return;
    let cancelled = false;
    (async () => {
      const admins = await getAdminIds();
      if (cancelled) return;
      setAdminIds(new Set(rawSuggestions.filter((s: any) => admins.has(s.id)).map((s: any) => s.id)));
    })();
    return () => { cancelled = true; };
  }, [rawSuggestions]);

  // The payload carries up to 12 (the app's feed row); the sidebar keeps its 5.
  const suggestions = rawSuggestions.filter((s: any) => !adminIds.has(s.id)).slice(0, 5);
  // Remember the 5 on screen, so the next reload deals other people.
  useRememberShownSuggestions(suggestionSeed, suggestions.map((s) => s.id));

  /*
   * ITEM 5 — THE NAME AND THE AVATAR WERE NOT LINKS AT ALL.
   *
   * Measured by the Auditor on the deployed preview, on BOTH 75f14f80 and
   * 0e30d46e: walking up from the name text to the row container finds ZERO
   * anchor tags; only Add is interactive; clicking the name leaves
   * location.href unchanged. Reproduced here once the fixture was corrected to
   * the payload this branch's dashboard-init actually sends: zero anchors,
   * nine spans carrying ProfileLink's own `data-unlinked="missing"` marker.
   *
   * The rows are wrapped correctly and always have been — `ProfileLink` on the
   * avatar, `UserIdentityBlock` on the name. Neither can produce an <a> without
   * a handle, because F-95 forbids falling back to /profile/<id> and
   * `noProfileIdLinks.test.ts` enforces it. The handle simply never arrives:
   * dashboard-init builds each suggestion as
   * { id, full_name, avatar_url, mutual_count }. See the long note on
   * `useRowHandles`, including why this is not the second mechanism the
   * Auditor ruled out, and what D1 has to change for this lookup to fall
   * silent on its own.
   */
  const handleFor = useRowHandles(suggestions as Array<{ id: string; custom_url?: string | null }>);

  const sendFriendRequest = async (targetId: string) => {
    if (!user) return;
    const { error } = await supabase.from("friendships").insert({
      requester_id: user.id,
      addressee_id: targetId,
      status: "pending",
    });
    if (!error) {
      setRequestedIds((prev) => new Set(prev).add(targetId));
    }
  };

  const timeUntil = (dateStr: string) => {
    const diff = new Date(dateStr).getTime() - Date.now();
    if (diff <= 0) return "Now";
    const days = Math.floor(diff / 86400000);
    if (days > 0) return `${days}d left`;
    const hrs = Math.floor(diff / 3600000);
    return `${hrs}h left`;
  };

  const placementIcon = (p: string | null) => {
    if (!p) return "🏆";
    const lower = p.toLowerCase();
    if (lower === "gold" || lower === "1st") return "🥇";
    if (lower === "silver" || lower === "2nd") return "🥈";
    if (lower === "bronze" || lower === "3rd") return "🥉";
    return "🏆";
  };

  if (loading || dashboardLoading) return <div className="space-y-5" />;
  if (!user && !hadUserRef.current) return <AnonymousSidebarFallback type="right" />;
  if (!user && hadUserRef.current) return <div className="space-y-5" />;

  hadUserRef.current = true;

  return (
    <div className="space-y-5">
      <AdZone zone="sidebar" />

      {/* People You May Know */}
      {sections.people_you_may_know && (
        <div className="border border-border bg-card/50 rounded-md">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[11px] text-primary flex items-center gap-1.5" style={headingFont}>
              <Users className="h-3 w-3" />
              {t("sidebar.peopleYouMayKnow")}
            </span>
          </div>
          <div className="divide-y divide-border">
            {suggestions.length === 0 ? (
              <div className="p-4 text-center">
                <p className="text-[10px] text-muted-foreground" style={bodyFont}>No suggestions yet</p>
              </div>
            ) : (
              suggestions.map((s: any) => (
                <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                  <ProfileLink userId={s.id} handle={handleFor(s)} className="shrink-0" aria-label={`${s.full_name || "Member"} — profile`}>
                    {s.avatar_url ? (
                      <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={s.avatar_url} alt="" className="w-9 h-9 rounded-full object-cover" />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center">
                        <span className="text-xs text-primary" style={displayFont}>
                          {(s.full_name || "?")[0]?.toUpperCase()}
                        </span>
                      </div>
                    )}
                  </ProfileLink>
                  <div className="flex-1 min-w-0">
                    <UserIdentityBlock
                      userId={s.id}
                      name={s.full_name}
                      handle={handleFor(s)}
                      nameClassName="text-xs font-medium truncate hover:text-primary transition-colors"
                    />
                    {s.mutual_count > 0 && (
                      <span className="text-[11px] text-muted-foreground" style={bodyFont}>
                        {s.mutual_count} mutual {s.mutual_count === 1 ? "friend" : "friends"}
                      </span>
                    )}
                  </div>
                  {requestedIds.has(s.id) ? (
                    <span className="text-[10px] text-muted-foreground px-2 py-1 border border-border rounded-md" style={headingFont}>
                      Sent
                    </span>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => sendFriendRequest(s.id)}
                      /*
                       * ─────────────────────────────────────────────────────
                       * "ADD" IS NOT A SENTENCE, AND 27px IS NOT A TAP TARGET.
                       *
                       * Measured by the Auditor on the deployed preview,
                       * 2026-09-07: five buttons in this widget, all reading
                       * "Add", all with aria-label null, all 57x27. Measured
                       * again here in the harness at 1440px: 55.4x27.4, name
                       * "Add", no hit region of any kind.
                       *
                       * THE NAME. Same treatment as DiscoverCard: the person
                       * goes into the accessible name only. `t("fr.addFriend")`
                       * is the string the Discover card already uses for this
                       * exact action in six languages, so the two surfaces
                       * cannot drift apart — the visible "Add" stays "Add"
                       * because this column is 8px wide and the owner sized it.
                       *
                       * THE TARGET, AND WHY `.tap-44` AND NOT `.tap-44-down`.
                       * F-109's ruling is that the DIRECTION matters, and that
                       * clearance is "a claim to be measured, not assumed". So
                       * it was measured, with elementFromPoint 6px above and
                       * 6px below the painted button in this row:
                       *
                       *   above -> <DIV> (the row itself)   not a link
                       *   below -> <DIV> (the row itself)   not a link
                       *
                       * The name link in this row sits to the LEFT, not above:
                       * this is a three-column row, not a caption over a
                       * control. Nothing is contested vertically — the row is
                       * ~60px tall around a 27px button, so a 44px region
                       * centred on it still lands 8px inside the row's own
                       * padding and cannot reach the row above or below. That
                       * is the case `.tap-44`'s own comment reserves for
                       * itself: "where there is clearance on every side".
                       * `.tap-44-down` would push 17px past the bottom edge
                       * and into the divider, which is the worse choice here.
                       * ─────────────────────────────────────────────────────
                       */
                      aria-label={`${t("fr.addFriend")} — ${displayName(s.full_name)}`}
                      className="tap-44 h-7 gap-1 px-2 text-xs text-primary"
                    >
                      <UserPlus className="h-3 w-3" /> Add
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
          <div className="px-4 py-2 border-t border-border">
            <Link to="/discover" className="text-[11px] text-primary hover:underline" style={headingFont}>
              See All →
            </Link>
          </div>
        </div>
      )}

      {/* Upcoming Competitions */}
      {sections.competitions && (
        <div className="border border-border bg-card/50 rounded-md">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[11px] text-primary flex items-center gap-1.5" style={headingFont}>
              <Trophy className="h-3 w-3" />
              Competitions
            </span>
          </div>
          {upcomingComps.length > 0 ? (
            <div className="divide-y divide-border">
              {upcomingComps.map((comp: any) => (
                <Link key={comp.id} to={`/competitions/${comp.slug || comp.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors">
                  {comp.cover_image_url ? (
                    <img loading="lazy" decoding="async" src={comp.cover_image_url} alt="" className="w-10 h-10 rounded-md object-cover shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                      <Trophy className="h-4 w-4 text-primary/50" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium truncate" style={headingFont}>{comp.title}</p>
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" style={bodyFont}>
                      <Clock className="h-2.5 w-2.5" />
                      {comp.phase === "submission_open"
                        ? timeUntil(comp.ends_at)
                        : comp.phase === "voting"
                        ? `Voting ends ${new Date(comp.voting_ends_at || comp.ends_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                        : comp.phase === "upcoming"
                        ? `Starts ${new Date(comp.starts_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                        : comp.phase === "judging"
                        ? "Judging in progress"
                        : "Results announced"}
                    </span>
                  </div>
                  <span className={`text-[10px]   px-1.5 py-0.5 border rounded-md ${
                    comp.phase === "submission_open" ? "text-green-500 border-green-500/40"
                    : comp.phase === "voting" ? "text-emerald-500 border-emerald-500/40"
                    : comp.phase === "judging" ? "text-yellow-500 border-yellow-500/40"
                    : comp.phase === "upcoming" ? "text-blue-500 border-blue-500/40"
                    : "text-muted-foreground border-muted-foreground/40"
                  }`} style={headingFont}>
                    {comp.phase === "submission_open" ? "Open"
                      : comp.phase === "voting" ? "Voting"
                      : comp.phase === "judging" ? "Judging"
                      : comp.phase === "upcoming" ? "Upcoming"
                      : "Results"}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="p-4 text-center">
              <p className="text-[10px] text-muted-foreground" style={bodyFont}>No upcoming competitions</p>
            </div>
          )}
          <div className="px-4 py-2 border-t border-border">
            <Link to="/competitions" className="text-[11px] text-primary hover:underline" style={headingFont}>
              View All →
            </Link>
          </div>
        </div>
      )}

      {/* Recent Courses */}
      {sections.courses && (
        <div className="border border-border bg-card/50 rounded-md">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[11px] text-primary flex items-center gap-1.5" style={headingFont}>
              <BookOpen className="h-3 w-3" />
              Recent Courses
            </span>
          </div>
          {coursePreviews.length > 0 ? (
            <div className="divide-y divide-border">
              {coursePreviews.map((course: any) => (
                <Link key={course.id} to={`/courses/${course.slug}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors">
                  {course.cover_image_url ? (
                    <img loading="lazy" decoding="async" src={course.cover_image_url} alt="" className="w-12 h-9 rounded-md object-cover shrink-0" />
                  ) : (
                    <div className="w-12 h-9 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                      <BookOpen className="h-4 w-4 text-primary/50" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium truncate" style={headingFont}>{course.title}</p>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-muted-foreground" style={bodyFont}>{course.difficulty}</span>
                      {course.is_free && (
                        <span className="text-[10px] text-green-500 border border-green-500/40 px-1 py-0.5 rounded-md" style={headingFont}>Free</span>
                      )}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="p-4 text-center">
              <p className="text-[10px] text-muted-foreground" style={bodyFont}>No courses available yet</p>
            </div>
          )}
          <div className="px-4 py-2 border-t border-border">
            <Link to="/courses" className="text-[11px] text-primary hover:underline" style={headingFont}>
              Browse Courses →
            </Link>
          </div>
        </div>
      )}

      {/* Top Contributors — anonymous only */}
      {!user && <SidebarTopContributors />}

      {sections.winners && (
        <div className="border border-border bg-card/50 rounded-md">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[11px] text-primary flex items-center gap-1.5" style={headingFont}>
              <Award className="h-3 w-3" />
              Winners
            </span>
          </div>
          {winners.length > 0 ? (
            <div className="divide-y divide-border">
              {/*
                * F-98c, source FIVE-B — this row was dead for BOTH reasons at
                * once: the server dropped user_custom_url (it now carries it),
                * and the client printed w.user_name in a bare span. Suggestions
                * in this same file, ~180 lines up, use ProfileLink. One file,
                * one list linked and the other not.
                *
                * THE WHOLE ROW USED TO BE ONE <Link to="/competitions">, so a
                * member anchor inside it would have been an <a> inside an <a> —
                * invalid HTML, and the browser silently un-nests it. So the row
                * is a div now, and it carries TWO destinations rather than one
                * broken one: the photograph and its title still go to the
                * competitions page, and the photographer's name goes to the
                * photographer. Nothing else about the row changed — same
                * classes, same order, same hover.
                */}
              {winners.map((w: any) => (
                <div key={w.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors">
                  <Link to={`/competitions`} className="shrink-0" aria-label={`${w.title || "Winning photo"} — competitions`}>
                    {w.photos?.[0] ? (
                      <img loading="lazy" decoding="async" src={memberPhotoSrc(w.photos[0], 320) ?? undefined} alt="" className="w-10 h-10 rounded-md object-cover shrink-0" />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                        <Award className="h-4 w-4 text-primary/50" />
                      </div>
                    )}
                  </Link>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {w.user_avatar ? (
                        <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={w.user_avatar} alt="" className="w-4 h-4 rounded-full object-cover" />
                      ) : null}
                      <ProfileLink
                        userId={w.user_id}
                        handle={w.user_custom_url}
                        className="text-[11px] text-muted-foreground truncate hover:underline inline-block pt-[8px] -mt-[8px]"
                        style={bodyFont}
                      >
                        {displayName(w.user_name)}
                      </ProfileLink>
                      {w.user_id && <AutoBadge userId={w.user_id} only="verified" />}
                    </div>
                    <Link to={`/competitions`} className="block min-w-0">
                      <p className="text-xs font-medium truncate" style={headingFont}>{w.title}</p>
                      <span className="text-[10px] text-muted-foreground" style={bodyFont}>
                        {placementIcon(w.placement)} {w.competition_title}
                      </span>
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 text-center">
              <p className="text-[10px] text-muted-foreground" style={bodyFont}>No winners yet</p>
            </div>
          )}
          <div className="px-4 py-2 border-t border-border">
            <Link to="/winners" className="text-[11px] text-primary hover:underline" style={headingFont}>
              View All Winners →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default FeedRightSidebar;
