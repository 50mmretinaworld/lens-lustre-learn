import { Link, useLocation } from "react-router-dom";
import { memberPath, CLAIM_URL_PATH } from "@/lib/urlHelpers";
import { Home, Trophy, Rss, LogIn, User, Newspaper, BookOpen, FileText, MessageCircle } from "lucide-react";
import { siteLogoIcon, useSiteLogo } from "@/hooks/core/useSiteLogo";
import { originalOnError } from "@/lib/cdnImage";
import { useAuth } from "@/hooks/core/useAuth";
import { motion } from "framer-motion";
import { footerClasses, homePulse, useFooterStyle } from "@/lib/ui/footerStyle";
import { Suspense, lazy, useState, useEffect } from "react";
// Item 26: the sheet (and its drawer library) loads the first time it is opened, not with the first screen.
const MobileProfileSheet = lazy(() => import("@/components/MobileProfileSheet"));
import { profilesPublic } from "@/lib/profilesPublic";
import { startPart } from "@/lib/appStart";
import { useT } from "@/i18n/I18nContext";
import { useMessagingAllowed } from "@/hooks/messages/useMessagingAllowed";
import { isBottomBarHidden } from "@/lib/appBar";

type Tab = {
  path: string;
  icon: any;
  label: string;
  labelKey?: string;
  auth?: boolean;
  guest?: boolean;
  isSheet?: boolean;
  isCenter?: boolean;
  isChat?: boolean;
};

// the Chat tab's icon + unread count load only for members who may message (P13 entry-bundle ceiling)
const MessagesTabIcon = lazy(() => import("@/components/messages/MessagesTabIcon"));

const MobileBottomNav = () => {
  const t = useT();
  const { user } = useAuth();
  const { pathname } = useLocation();
  const siteLogo = useSiteLogo();
  const canMessage = useMessagingAllowed();   // the admin has switched this member's message box on
  const [sheetOpen, setSheetOpen] = useState(false);
  // once opened it stays mounted, so its closing slide still plays
  const [sheetUsed, setSheetUsed] = useState(false);
  useEffect(() => { if (sheetOpen) setSheetUsed(true); }, [sheetOpen]);
  const [profileData, setProfileData] = useState<{ avatar_url: string | null; full_name: string | null; custom_url: string | null } | null>(null);

  // Classic bar, or the floating one (Admin → Features, apps only): src/lib/ui/footerStyle.ts
  const { floating, compact, reduceMotion } = useFooterStyle(pathname);
  const fc = footerClasses(floating, compact);
  const pulse = homePulse(floating, reduceMotion);

  // F-95 — the wall tab is built from the member's HANDLE, not their id.
  const ownWallPath = memberPath(profileData?.custom_url);

  // Build tabs — Wall route depends on the member's handle, Home is the elevated center
  const tabs: Tab[] = [
    // Feed carries the RSS mark (the universal "feed" symbol); the personal
    // Wall carries the Newspaper. They were the wrong way round — owner,
    // 2026-08-12: "Feed and Wall icons are exchanged … correct them."
    { path: "/feed", icon: Rss, label: "Feed", labelKey: "nav.feed", auth: true },
    // F-95 — the member's own wall by NAME. Signed out it is still /login;
    // signed in with no handle it is the screen that claims one.
    // Owner 21 Nov 2026: for a member whose message box the admin has switched on, this tab is CHAT (with its unread
    // count) instead of Wall — the Profile tab already reaches the wall. Everyone else keeps Wall exactly as before.
    canMessage
      ? { path: "/messages", icon: MessageCircle, label: "Chat", labelKey: "nav.chat", auth: true, isChat: true }
      : { path: !user ? "/login" : (ownWallPath ? `${ownWallPath}?section=wall` : CLAIM_URL_PATH), icon: Newspaper, label: "Wall", labelKey: "nav.wall", auth: true },
    { path: "/courses", icon: BookOpen, label: "Courses", labelKey: "nav.courses", guest: true },
    { path: "/journal", icon: FileText, label: "Journal", labelKey: "nav.journal", guest: true },
    { path: user ? "/home" : "/", icon: Home, label: "Home", labelKey: "nav.home", isCenter: true },
    { path: "/competitions", icon: Trophy, label: "Compete", labelKey: "nav.compete" },
    { path: "/login", icon: LogIn, label: "Join", labelKey: "nav.join", guest: true },
    { path: "/profile", icon: User, label: "Profile", labelKey: "nav.profile", auth: true, isSheet: true },
  ];

  useEffect(() => {
    if (!user) { setProfileData(null); return; }
    let live = true;
    void (async () => {
      // N6-3 (20261124_5210): the one start-up answer carries the member's own profile; asked alone only without it.
      const pre = await startPart<{ avatar_url: string | null; full_name: string | null; custom_url?: string | null } | null>("my_profile", user.id, "nav");
      const data = pre !== undefined
        ? pre
        : (await profilesPublic().select("avatar_url, full_name, custom_url").eq("id", user.id).single()).data;
      if (live && data) setProfileData({ avatar_url: data.avatar_url, full_name: data.full_name, custom_url: data.custom_url ?? null } as any);
    })();
    return () => { live = false; };
  }, [user]);

  const initials = profileData?.full_name
    ? profileData.full_name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : null;

  const visibleTabs = tabs.filter((t) => {
    if (t.guest) return !user;
    if (t.auth) return !!user;
    return true;
  });

  // Sign-in pages, admin and a phone chat (full screen, like every pro messenger): the ONE rule in lib/appBar,
  // which the app frame (Layout) also reads so it keeps no room for a bar that is not there.
  if (isBottomBarHidden(pathname)) return null;

  const isActive = (path: string, isCenter?: boolean) => {
    const cleanPath = path.split("?")[0];
    if (cleanPath === "/") return pathname === "/";
    if (isCenter) return pathname === "/";
    return pathname === cleanPath || pathname.startsWith(cleanPath + "/");
  };

  return (
    <>
      <nav
        data-testid="mobile-bottom-nav"
        className={fc.nav}
        style={{ fontFamily: "var(--font-heading)" }}
      >
        {/* ICONS ONLY, ON A SLIM RIBBON.
            Owner, 2026-08-10, choosing between the two: Instagram's bar has no
            words under the icons, and the words here were 9px uppercase raised
            to 12px by the readability floor, which made the bar look heavy.
            `items-end` existed to hang the icon above its caption; with the
            caption gone the icons centre.

            Then, looking at it on his phone: "from Footer icons are okay but
            the ribbon will be a bit slick." So the bar came down from 56px to
            48px — Instagram's own height — and the hairline above it from
            border/40 to border/25. The icons are untouched at 24px, which is
            what he said was already right; only the strip they sit on is
            thinner. The elevated Home button keeps its own -mt-4 lift and is
            unaffected, because it is positioned from the bar's top edge. */}
        <div className={fc.row}>
          {visibleTabs.map((tab) => {
            const active = isActive(tab.path, tab.isCenter);

            // ── Centered, elevated Home button ──
            if (tab.isCenter) {
              return (
                <Link
                  key="home-center"
                  to={tab.path}
                  className={fc.homeLink}
                  aria-label="Home — 50mm Retina World"
                >
                  <div className={fc.homeBox}>
                    {/* Soft glow halo — breathes in sync */}
                    <motion.span
                      aria-hidden
                      className="absolute inset-0 rounded-full bg-primary/30 blur-md pointer-events-none"
                      animate={pulse.glow}
                      transition={pulse.transition}
                    />
                    {/* Logo button — gentle continuous breathe */}
                    <motion.div
                      animate={pulse.disc}
                      transition={pulse.transition}
                      className={`relative ${fc.homeDisc} rounded-full flex items-center justify-center shadow-[0_4px_20px_-4px_hsl(var(--primary)/0.6)] ring-4 ring-background overflow-hidden ${
                        active
                          ? "bg-gradient-to-br from-primary to-primary/60"
                          : "bg-gradient-to-br from-primary/90 to-primary/55"
                      }`}
                    >
                      {siteLogo ? (
                        <img
                          src={siteLogoIcon(siteLogo)}
                          onError={originalOnError(siteLogo)}
                          alt="50mm Retina World"
                          width={44}
                          height={44}
                          loading="eager"
                          decoding="async"
                          className={`${fc.homeLogo} object-contain rounded-full [image-rendering:auto]`}
                        />
                      ) : (
                        <Home className="h-5 w-5 text-primary-foreground stroke-[2.25]" />
                      )}
                    </motion.div>
                  </div>
                </Link>
              );
            }

            // ── Profile sheet button ──
            if (tab.isSheet) {
              return (
                <button
                  key="profile-sheet"
                  onClick={() => setSheetOpen(true)}
                  /*
                   * ───────────────────────────────────────────────────────────
                   * THE ICONS LOST THEIR NAMES WHEN THEY LOST THEIR CAPTIONS.
                   *
                   * The owner removed the words under these icons on
                   * 2026-08-10 — "Instagram's bar has no words under the
                   * icons" — and that instruction was about PIXELS. The
                   * captions were the only thing naming these controls, so
                   * taking them off the screen also took them out of the
                   * accessibility tree, and this bar has been silent since.
                   *
                   * Measured by the Auditor on the deployed preview,
                   * 2026-09-07: on /discover, "one button on the page has no
                   * accessible name at all". THIS is that button — it is the
                   * only <button> in this nav, and its three possible children
                   * are an <img alt="">, two initials, or a bare icon. None of
                   * them is a name.
                   *
                   * `tab.label`/`tab.labelKey` were never deleted; they are
                   * still on every row of `tabs` above. Announcing them costs
                   * nothing on screen and restores exactly what the caption
                   * used to say — which is why this is the right fix rather
                   * than inventing new wording.
                   * ───────────────────────────────────────────────────────────
                   */
                  aria-label={t(tab.labelKey ?? "nav.profile", tab.label)}
                  className={`flex flex-col items-center justify-center gap-0.5 flex-1 py-1.5 transition-colors duration-200 relative ${fc.tab} ${
                    sheetOpen || active ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  {active && (
                    <motion.div
                      layoutId="bottomNavIndicator"
                      className={fc.indicator}
                      transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    />
                  )}
                  {profileData?.avatar_url ? (
                    <img loading="lazy" decoding="async"
                      src={profileData.avatar_url}
                      alt=""
                      className={`${fc.avatar} rounded-full object-cover ${active || sheetOpen ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : "ring-1 ring-border"}`}
                    />
                  ) : initials ? (
                    <div className={`h-7 w-7 rounded-full flex items-center justify-center text-[9px] font-bold ${active || sheetOpen ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                      {initials}
                    </div>
                  ) : (
                    <User className={`h-6 w-6 ${active ? "stroke-[2.25]" : "stroke-[1.5]"}`} />
                  )}
                </button>
              );
            }

            // ── Standard tab ──
            return (
              <Link
                key={tab.label}
                to={tab.path}
                /* Same cause as the button above, three lines down: these tabs
                   are icons with no text, so they announce nothing either.
                   Fixed here rather than left for a later sweep — an exception
                   list is how the last one missed the sidebar. */
                aria-label={t(tab.labelKey ?? "", tab.label)}
                className={`flex flex-col items-center justify-center gap-0.5 flex-1 py-1.5 transition-colors duration-200 relative ${fc.tab} ${
                  active ? "text-primary" : "text-muted-foreground"
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="bottomNavIndicator"
                    className={fc.indicator}
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                  />
                )}
                {tab.isChat ? (
                  <Suspense fallback={<tab.icon className={`h-6 w-6 ${active ? "stroke-[2.25]" : "stroke-[1.5]"}`} />}>
                    <MessagesTabIcon active={active} />
                  </Suspense>
                ) : (
                  <tab.icon className={`h-6 w-6 ${active ? "stroke-[2.25]" : "stroke-[1.5]"}`} />
                )}
              </Link>
            );
          })}
        </div>
      </nav>

      {(sheetOpen || sheetUsed) && (
        <Suspense fallback={null}>
          <MobileProfileSheet open={sheetOpen} onOpenChange={setSheetOpen} />
        </Suspense>
      )}
    </>
  );
};

export default MobileBottomNav;
