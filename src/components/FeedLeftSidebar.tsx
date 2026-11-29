import { useState, useRef, useMemo, lazy, Suspense } from "react";
import ProfileLink from "@/components/ProfileLink";
import { Link } from "react-router-dom";
import { Cake, Newspaper, Vote, Coins, PartyPopper } from "lucide-react";
import { useAuth } from "@/hooks/core/useAuth";
import { useT } from "@/i18n/I18nContext";
// Item 26: the voting viewer (with comments and the @mention box) loads when a photo is first opened.
const CompetitionLightbox = lazy(() => import("@/components/CompetitionLightbox"));
import UserIdentityBlock from "@/components/UserIdentityBlock";
import { useRowHandles } from "@/hooks/profile/useMemberHandles";
import AnonymousSidebarFallback from "@/components/AnonymousSidebarFallback";
import type { SidebarData } from "@/hooks/core/useDashboardInit";
import { useCompetitionVoting } from "@/hooks/competition/useCompetitionVoting";
import { useCompetitionVoteRealtime } from "@/hooks/competition/useCompetitionVoteRealtime";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { useTrendingWeek } from "@/hooks/feed/useTrendingWeek";
import { TrendingWeekCard } from "@/components/feed/TrendingWeekCard";
import {
  buildCompetitionVotingPhotoKey,
  mapSidebarVotingEntriesToVotingPhotos,
  mergeCompetitionVotingPhotoPools,
} from "@/lib/competitionVotingPhotos";

const headingFont = { fontFamily: "var(--font-heading)" };
const bodyFont = { fontFamily: "var(--font-body)" };
const displayFont = { fontFamily: "var(--font-display)" };

interface LeftSidebarSections {
  vote_and_earn: boolean;
  trending: boolean;
  milestones: boolean;
  journal: boolean;
  todays_birthday: boolean;
}

const defaultSections: LeftSidebarSections = {
  vote_and_earn: true,
  trending: true,
  milestones: true,
  journal: true,
  todays_birthday: true,
};

interface FeedLeftSidebarProps {
  sidebarData?: SidebarData | null;
  isLoading?: boolean;
}

const FeedLeftSidebar = ({ sidebarData, isLoading: dashboardLoading }: FeedLeftSidebarProps) => {
  const { user, loading } = useAuth();
  const t = useT();
  const hadUserRef = useRef(false);
  const [lightboxSelection, setLightboxSelection] = useState<{ entryId: string; photoIndex: number } | null>(null);
  // Item 26: mounted from the first opening on (its file loads then), so closing still animates.
  const lightboxUsed = useRef(false);
  if (lightboxSelection !== null) lightboxUsed.current = true;
  const { toggleVote, isVoting } = useCompetitionVoting({ competitionId: "", userId: user?.id });

  useCompetitionVoteRealtime({ includeDashboard: true });

  // Derive all data from sidebarData — ZERO independent fetches
  const sections = useMemo<LeftSidebarSections>(() => {
    if (!sidebarData?.sections) return defaultSections;
    return { ...defaultSections, ...(sidebarData.sections as any) };
  }, [sidebarData?.sections]);

  const votingThumbnails = useMemo(
    () => mapSidebarVotingEntriesToVotingPhotos(sidebarData?.voting_thumbnails ?? [], { sort: false }),
    [sidebarData?.voting_thumbnails],
  );
  const votingEntries = useMemo(
    () => mapSidebarVotingEntriesToVotingPhotos(sidebarData?.voting_entries ?? []),
    [sidebarData?.voting_entries],
  );
  const votingPhotos = useMemo(
    () => mergeCompetitionVotingPhotoPools(votingThumbnails, votingEntries),
    [votingEntries, votingThumbnails],
  );
  const visibleVotingEntries = useMemo(() => votingThumbnails.slice(0, 6), [votingThumbnails]);
  const currentLightboxIndex = useMemo(() => {
    if (!lightboxSelection) return 0;
    const key = buildCompetitionVotingPhotoKey(lightboxSelection.entryId, lightboxSelection.photoIndex);
    const index = votingPhotos.findIndex((p) => buildCompetitionVotingPhotoKey(p.entryId, p.photoIndex) === key);
    return index >= 0 ? index : 0;
  }, [lightboxSelection, votingPhotos]);
  // Trending this week: the database decides (get_trending_week); the card is shared with the feed.
  const trendingQ = useTrendingWeek(!!user);
  const milestones = sidebarData?.milestones ?? [];
  /*
   * NOT IN THE ORDER, AND FIXED ANYWAY — because the item-5 probe measured it
   * dead on the way past. Membership Anniversaries comes from the same
   * dashboard-init payload as People You May Know and through the same Q11
   * select, so its names and avatars are unlinked spans for the identical
   * reason. Leaving it would be the exception list this codebase already
   * names. BIRTHDAYS BELOW ARE UNTOUCHED and must stay that way: those rows
   * come from get_todays_birthdays, which really does return custom_url in
   * this tree, so they carry a handle and this bridge would ask for nothing.
   */
  const handleFor = useRowHandles(milestones as Array<{ id: string; custom_url?: string | null }>);
  const journalPreviews = sidebarData?.journal ?? [];
  const birthdayUsers = sidebarData?.birthdays ?? [];
  /*
   * F-98c — THE HANDLE TRAVELS WITH THE NAME FOR *THESE* ROWS, AND THAT IS WHY
   * THEY NEED NO BRIDGE.
   *
   * This read `useMemberHandles(...)`: a second, batched round trip that
   * fetched custom_url for members whose names had already arrived without it.
   * The auditor withdrew it on 2026-09-05 — two mechanisms delivering one
   * handle is how the two drift apart, the same argument this codebase already
   * made about author_badges.
   *
   * ⚠ 2026-09-07 — THAT RULING WAS RIGHT FOR BIRTHDAYS AND WRONG FOR
   * MILESTONES, because the two come from different sources and only one of
   * them was actually fixed. `get_todays_birthdays` really was recreated with
   * custom_url (migration 20260910_0020, in this tree), so the birthday rows
   * below carry a handle and are left exactly as they are. The milestone rows
   * come from dashboard-init's Q11 select, which asks for no handle on this
   * branch — see the note on `handleFor` above.
   */

  if (loading || dashboardLoading) return <div className="space-y-5" />;
  if (!user && !hadUserRef.current) return <AnonymousSidebarFallback type="left" />;
  if (!user && hadUserRef.current) return <div className="space-y-5" />;

  hadUserRef.current = true;

  return (
    <div className="space-y-5">
      {/* Vote & Earn */}
      {sections.vote_and_earn && (
        <div className="border border-border bg-card/50 rounded-sm">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[9px] tracking-[0.3em] uppercase text-primary flex items-center gap-1.5" style={headingFont}>
              <Coins className="h-3 w-3" />
              {isNativeIOSApp() ? t("sidebar.voteIos", "Vote") : t("sidebar.voteEarn")}
            </span>
          </div>
          <div className="p-4 space-y-3">
            <p className="text-xs text-muted-foreground leading-relaxed" style={bodyFont}>
              {isNativeIOSApp() ? t("sidebar.voteIosDesc", "Vote on competition entries.") : t("sidebar.voteEarnDesc")}
            </p>
            {visibleVotingEntries.length > 0 && (
              <div className="grid grid-cols-3 gap-1">
                {visibleVotingEntries.map((entry) => (
                  <button
                    key={`${entry.entryId}-${entry.photoIndex}`}
                    onClick={() => setLightboxSelection({ entryId: entry.entryId, photoIndex: entry.photoIndex })}
                    className="relative aspect-square overflow-hidden rounded-sm group"
                  >
                    <img
                      src={entry.photoUrl}
                      alt={entry.entryTitle}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-110"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                      <Vote className="h-3.5 w-3.5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  </button>
                ))}
              </div>
            )}
            <Link
              to="/competitions"
              className="inline-flex items-center gap-1.5 text-[9px] tracking-[0.15em] uppercase px-3 py-2 bg-primary/10 text-primary hover:bg-primary/20 transition-colors rounded-sm w-full justify-center"
              style={headingFont}
            >
              <Vote className="h-3 w-3" />
              {t("sidebar.startVoting")}
            </Link>
          </div>
        </div>
      )}

      {/* Trending this week — the ONE card (TrendingWeekCard), the same one the phone / app feed shows. */}
      {sections.trending && <TrendingWeekCard variant="sidebar" data={trendingQ.data ?? null} loading={trendingQ.isLoading && !!user} />}

      {/* Membership Anniversaries */}
      {sections.milestones && milestones.length > 0 && (
        <div className="border border-border bg-card/50 rounded-sm">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[9px] tracking-[0.3em] uppercase text-primary flex items-center gap-1.5" style={headingFont}>
              <Cake className="h-3 w-3" />
              Membership Anniversaries
            </span>
          </div>
          <div className="divide-y divide-border">
            {milestones.map((m: any) => (
              <div key={m.id} className="flex items-center gap-3 px-4 py-3">
                <ProfileLink userId={m.id} handle={handleFor(m)} className="shrink-0" aria-label={`${m.full_name || "Member"} — profile`}>
                  {m.avatar_url ? (
                    <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={m.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                      <span className="text-[10px] text-primary" style={displayFont}>{(m.full_name || "?")[0]?.toUpperCase()}</span>
                    </div>
                  )}
                </ProfileLink>
                <div className="flex-1 min-w-0">
                  <UserIdentityBlock
                    userId={m.id}
                    name={m.full_name}
                    handle={handleFor(m)}
                    nameClassName="text-xs font-medium truncate hover:text-primary transition-colors"
                  />
                  <span className="text-[9px] text-muted-foreground" style={bodyFont}>
                    🎉 {m.years} {m.years === 1 ? "year" : "years"} today!
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Latest from Journal */}
      {sections.journal && (
        <div className="border border-border bg-card/50 rounded-sm">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[9px] tracking-[0.3em] uppercase text-primary flex items-center gap-1.5" style={headingFont}>
              <Newspaper className="h-3 w-3" />
              {t("sidebar.latestJournal")}
            </span>
          </div>
          {journalPreviews.length > 0 ? (
            <div className="divide-y divide-border">
              {journalPreviews.map((article: any) => (
                <Link key={article.id} to={`/journal/${article.slug}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors">
                  {article.cover_image_url ? (
                    <img loading="lazy" decoding="async" src={article.cover_image_url} alt="" className="w-12 h-9 rounded-sm object-cover shrink-0" />
                  ) : (
                    <div className="w-12 h-9 rounded-sm bg-primary/10 flex items-center justify-center shrink-0">
                      <Newspaper className="h-4 w-4 text-primary/50" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium line-clamp-2 leading-snug" style={headingFont}>{article.title}</p>
                    {article.published_at && (
                      <span className="text-[9px] text-muted-foreground" style={bodyFont}>
                        {new Date(article.published_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="p-4 text-center">
              <p className="text-[10px] text-muted-foreground" style={bodyFont}>No articles published yet</p>
            </div>
          )}
          <div className="px-4 py-2 border-t border-border">
            <Link to="/journal" className="text-[9px] tracking-[0.15em] uppercase text-primary hover:underline" style={headingFont}>
              {t("sidebar.readMore")} →
            </Link>
          </div>
        </div>
      )}

      {/* Today's Birthday */}
      {sections.todays_birthday && (
        <div className="border border-border bg-card/50 rounded-sm">
          <div className="px-4 py-3 border-b border-border">
            <span className="text-[9px] tracking-[0.3em] uppercase text-primary flex items-center gap-1.5" style={headingFont}>
              <PartyPopper className="h-3 w-3" />
              Today's Birthday
            </span>
          </div>
          {birthdayUsers.length > 0 ? (
            <div className="divide-y divide-border">
              {birthdayUsers.map((u: any) => (
                <div key={u.id} className="flex items-center gap-3 px-4 py-3">
                  <ProfileLink userId={u.id} handle={u.custom_url} className="shrink-0" aria-label={`${u.full_name || "Member"} — profile`}>
                    {u.avatar_url ? (
                      <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={u.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                        <span className="text-[10px] text-primary" style={displayFont}>{(u.full_name || "?")[0]?.toUpperCase()}</span>
                      </div>
                    )}
                  </ProfileLink>
                  <div className="flex-1 min-w-0">
                    <UserIdentityBlock
                      userId={u.id}
                      name={u.full_name}
                      handle={u.custom_url}
                      nameClassName="text-xs font-medium truncate hover:text-primary transition-colors"
                    />
                    <span className="text-[9px] text-muted-foreground" style={bodyFont}>
                      🎂 Happy Birthday!
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 text-center">
              <p className="text-[10px] text-muted-foreground" style={bodyFont}>No birthdays today</p>
            </div>
          )}
        </div>
      )}

      {/* Unified Voting Lightbox */}
      {votingPhotos.length > 0 && (lightboxSelection !== null || lightboxUsed.current) && (
        <Suspense fallback={null}>
        <CompetitionLightbox
          images={votingPhotos}
          currentIndex={currentLightboxIndex}
          isOpen={lightboxSelection !== null}
          onClose={() => setLightboxSelection(null)}
          onPrev={() => {
            const ni = currentLightboxIndex > 0 ? currentLightboxIndex - 1 : votingPhotos.length - 1;
            const p = votingPhotos[ni];
            if (p) setLightboxSelection({ entryId: p.entryId, photoIndex: p.photoIndex });
          }}
          onNext={() => {
            const ni = currentLightboxIndex < votingPhotos.length - 1 ? currentLightboxIndex + 1 : 0;
            const p = votingPhotos[ni];
            if (p) setLightboxSelection({ entryId: p.entryId, photoIndex: p.photoIndex });
          }}
          onVote={(entryId, hasVoted, photoIndex) => {
            if (!isVoting) toggleVote(entryId, hasVoted, photoIndex);
          }}
          competitionPhase="voting"
        />
        </Suspense>
      )}
    </div>
  );
};

export default FeedLeftSidebar;
