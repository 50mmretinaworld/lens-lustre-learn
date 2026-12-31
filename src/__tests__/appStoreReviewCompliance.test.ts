import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/**
 * App Store review of build 18 (2026-09-28) rejected 1.2, 2.1(b), 4.8 and
 * 5.1.1(v). These guard the code-level answers so a later edit cannot quietly
 * undo them.
 */
describe("App Store review compliance", () => {
  it("4.8 — no Sign in with Apple code remains, and the iOS build offers no Google login", () => {
    for (const f of ["src/pages/Login.tsx", "src/pages/Signup.tsx", "src/lib/oauthHelper.ts", "src/hooks/core/useAuthPageSettings.ts"]) {
      expect(read(f), f).not.toMatch(/show_apple|APPLE_SIGN_IN_ENABLED|continueApple|"apple"/);
    }
    expect(read("src/pages/Login.tsx")).toMatch(/!isNativeIOSApp\(\)/);
    expect(read("src/pages/Signup.tsx")).toMatch(/!isNativeIOSApp\(\)/);
  });

  it("1.2 — terms are agreed before registering, and posts, comments and profiles can block", () => {
    expect(read("src/pages/Signup.tsx")).toMatch(/eulaAccepted/);
    expect(read("src/pages/Login.tsx")).toMatch(/community-guidelines/);
    expect(read("src/components/post/PostCard.tsx")).toMatch(/BlockUserDialog/);
    expect(read("src/components/comments/CommentThread.tsx")).toMatch(/onBlockUser/);
    // a profile's Block lives in the visitor's ⋮ menu (Owner 22 Nov 2026: never a red main button) — still one tap away
    expect(read("src/pages/PublicProfile.tsx")).toMatch(/VisitorMenu/);
    expect(read("src/components/profile/VisitorActions.tsx")).toMatch(/BlockUserDialog/);
    expect(read("src/pages/Feed.tsx")).toMatch(/blockedIds/);
  });

  it("5.1.1(v) — Delete Account is reachable: computer menu item, and Settings in the app / phone menu", () => {
    expect(read("src/components/UserMenu.tsx")).toMatch(/Delete Account/);
    // Owner 7 Nov 2026: the app / phone menu has no separate item; deletion lives in Settings.
    expect(read("src/components/MobileProfileSheet.tsx")).toMatch(/label: "Settings", to: "\/dashboard\?tab=settings", show: true/);
    expect(read("src/pages/Dashboard.tsx")).toMatch(/<DeleteAccountSection \/>/);
  });

  it("3.1.1 — the wallet is not offered in the iOS app", () => {
    expect(read("src/components/UserMenu.tsx")).toMatch(/label: "Wallet"[^\n]*show: !isNativeIOSApp\(\)/);
    expect(read("src/components/MobileProfileSheet.tsx")).toMatch(/label: "Wallet"[^\n]*show: !isNativeIOSApp\(\)/);
    expect(read("src/App.tsx")).toMatch(/path="\/wallet" element=\{isNativeIOSApp\(\)/);
  });

  /**
   * iOS 1.8 (build 42) was rejected 9 Dec 2026 under 2.5.19 "hidden features: card payment
   * collection outside of in-app purchase". Switching the wallet off was not enough — the code
   * was still inside the app file. The iOS build now leaves it out and a CI step proves it.
   */
  it("2.5.19 — the iOS build leaves payment code out of the app file, and CI proves it", async () => {
    const yml = read(".github/workflows/ios-build.yml");
    expect(yml).toMatch(/VITE_APP_TARGET: ios\s*\n\s*run: npm run build/);
    expect(yml).toMatch(/rm -f dist\/_headers dist\/_redirects dist\/llms\.txt dist\/llms-full\.txt[^\n]*\n\s*node scripts\/ios-no-payments-check\.mjs dist/);
    expect(read("vite.config.ts")).toMatch(/plugins: \[\s*iosNoPaymentsPlugin\(\),/);
    // 2.3.1 / 5.6.1: the server-switched "Share your experience" pre-prompt is not in the iPhone app.
    expect(read("src/App.tsx")).toMatch(/\{!isNativeIOSApp\(\) && \(isNativeCapacitorApp\(\) \|\| reviewCardPreview\(\)\) && <Suspense/);

    const mod = await import("../../scripts/ios-no-payments.mjs");
    for (const f of ["src/pages/Wallet.tsx", "src/pages/Referrals.tsx", "src/pages/AdminPanel.tsx", "src/hooks/wallet/useWallet.ts", "src/hooks/wallet/useWalletSummary.ts", "src/components/ReviewCardPrompt.tsx", "src/lib/marketplace/webBuy.ts"]) {
      read(f); // the file it replaces still exists (a rename would silently ship the real one)
      expect(mod.STUB_MODULES[f], f).toBeTruthy();
      expect(mod.STUB_MODULES[f], f).not.toMatch(mod.PAYMENT_WORDS);
    }
    expect(mod.foldIosChecks("if (isNativeIOSApp()) a(); else b();")).toBe("if ((true)) a(); else b();");
    expect(mod.isMoneyLine('  "wal.payViaUpi": "Pay via UPI",')).toBe(true);
    expect(mod.isMoneyLine('  "aw.noWithdrawals": "No withdrawal requests.",')).toBe(true);
    expect(mod.isMoneyLine('  "csub.walletBalance": "Wallet balance:",')).toBe(true);
    expect(mod.isMoneyLine('  "nav.feed": "Feed",')).toBe(false);
    expect(mod.stripMoneyLines('{\n  "a.b": "Feed",\n  "wal.x": "Deposit",\n}')).toBe('{\n  "a.b": "Feed",\n}');
    // The Help page in the iPhone app: every planned edit still finds its sentence (else the build stops),
    // and what is left talks about no money the app never shows.
    const help = mod.iosHelpText(read("src/lib/answers/answers.ts"));
    expect(help).not.toMatch(mod.PAYMENT_WORDS);
    for (const slug of mod.IOS_HELP_DROP_SLUGS) expect(help).not.toContain(`slug: "${slug}"`);
    expect(help).toContain('slug: "what-do-winners-receive"');
    // Off for the website and Android: no VITE_APP_TARGET → no plugin.
    const prev = process.env.VITE_APP_TARGET;
    delete process.env.VITE_APP_TARGET;
    expect(mod.iosNoPaymentsPlugin()).toBeNull();
    if (prev !== undefined) process.env.VITE_APP_TARGET = prev;
  });

  it("user_blocks migration is closed to anon and has a rollback and a probe", () => {
    const m = read("supabase/migrations/20261003_0001_user_blocks.sql");
    expect(m).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(m).toMatch(/REVOKE ALL ON public\.user_blocks FROM anon/);
    expect(m).not.toMatch(/GRANT[^;]*user_blocks[^;]*TO anon/);
    read("supabase/rollback/20261003_0001_user_blocks_ROLLBACK.sql");
    read("supabase/migrations/PROBE_user_blocks_closed.sql");
  });
});

/**
 * App Store review, final round (2026-10-17). One test per point of the
 * Owner's list (1–7), plus the server push filter. Web and Android are
 * untouched: every visible change is behind isNativeIOSApp().
 */
describe("App Store review compliance — final iOS round", () => {
  it("1 — Ask Anything is not rendered in the iOS app", () => {
    expect(read("src/components/Layout.tsx")).toMatch(/isHome && !hideNav && !isNativeIOSApp\(\) && <AskAnything \/>/);
  });

  it("2 — no Google Play badge or Get App action in the iOS app", () => {
    const index = read("src/pages/Index.tsx");
    // Store URLs come from src/lib/native/appLinks.ts (storeLinksOneSource.test.ts).
    const badge = index.indexOf("href: PLAY_STORE_URL");
    expect(badge).toBeGreaterThan(0);
    expect(index.lastIndexOf("{!isNativeIOSApp() && (", badge)).toBeGreaterThan(badge - 600);
    expect(read("src/components/MobileProfileSheet.tsx")).toMatch(/showInstallAction = !isNativeApp && !isNativeIOSApp\(\)/);
    for (const f of ["src/components/SiteFooter.tsx", "src/components/Layout.tsx", "src/components/UserMenu.tsx"]) {
      expect(read(f), f).not.toMatch(/play\.google\.com|PLAY_STORE_URL/);
    }
  });

  it("3 — no wallet, money or reward text in the iOS app", () => {
    const voting = read("src/hooks/competition/useCompetitionVoting.ts");
    expect(voting).toMatch(/if \(isNativeIOSApp\(\)\) \{\s*\/\/[^\n]*\n\s*toast\(\{ title: action === "vote" \? "Vote recorded" : "Vote removed" \}\);/);
    for (const f of ["src/components/VotingLightbox.tsx", "src/components/CompetitionLightbox.tsx", "src/components/EntryCard.tsx"]) {
      expect(read(f), f).toMatch(/isNativeIOSApp\(\)[\s\S]{0,120}(Tap again to remove your vote|Your vote for this photo will be removed)/);
    }
    expect(read("src/components/UserMenu.tsx")).toMatch(/label: "Referrals"[^\n]*show: !isNativeIOSApp\(\)/);
    expect(read("src/components/MobileProfileSheet.tsx")).toMatch(/label: "Referrals"[^\n]*show: !isNativeIOSApp\(\)/);
    expect(read("src/App.tsx")).toMatch(/path="\/referrals" element=\{isNativeIOSApp\(\) \? <Navigate to="\/dashboard" replace \/>/);
    expect(read("src/components/Layout.tsx")).toMatch(/!showOnboarding && !isNativeIOSApp\(\) && <GiftCelebrationModal \/>/);
    const bell = read("src/components/NotificationBell.tsx");
    expect(bell).toMatch(/allUserNotifications\.filter\(\(g\) => !isWalletNotificationType\(g\.type\)\)/);
    expect(bell).toMatch(/\{!ios && giftNotifications\.length > 0/);
    // N7b: the page (and the bell's centre panel) filter through the one shared rule.
    expect(read("src/pages/Notifications.tsx")).toMatch(/visibleCentreGroups\(\(data\?\.pages \?\? \[\]\)\.flat\(\)\)/);
    expect(read("src/lib/notifications/sections.ts")).toMatch(/const ios = isNativeIOSApp\(\);\s*return ios \? groups\.filter\(\(g\) => !isWalletNotificationType\(g\.type\)\) : groups;/);
    expect(read("src/pages/NotificationSettings.tsx")).toMatch(/\{!isNativeIOSApp\(\) && \(\s*<ToggleRow\s*icon=\{<Gift/);
    for (const f of ["src/components/settings/DeleteAccountSection.tsx", "src/pages/HelpSupport.tsx"]) {
      const iosText = [...read(f).matchAll(/isNativeIOSApp\(\)\s*\?\s*"([^"]+)"/g)].map((m) => m[1]).join(" ");
      expect(iosText, f).toMatch(/Deletion removes your profile, photos, posts, comments, competition entries and certificates/);
      expect(iosText, f).not.toMatch(/wallet|withdraw|payout/i);
    }
    expect(read("src/lib/notificationLinks.ts")).toMatch(/if \(isNativeIOSApp\(\) && isWalletNotificationType\(notif\.type\)\) return "\/dashboard";/);
    expect(read("src/components/ads/RewardedAdEntry.tsx")).toMatch(/if \(!eligible \|\| isNativeIOSApp\(\)\) return null;/);
    expect(read("src/components/FeedLeftSidebar.tsx")).toMatch(/isNativeIOSApp\(\) \? t\("sidebar\.voteIos", "Vote"\)/);
    for (const f of ["src/pages/CompetitionDetail.tsx", "src/pages/Competitions.tsx"]) {
      expect(read(f), f).toMatch(/prize_info && !\(isNativeIOSApp\(\) && hasMoneyText\(/);
    }
  });

  it("4 — no Refund Policy in the iOS app: footer link hidden, the page redirects to Help", () => {
    expect(read("src/components/SiteFooter.tsx")).toMatch(/!\(isNativeIOSApp\(\) && page\.slug === "refund-policy"\)/);
    expect(read("src/pages/ManagedPageView.tsx")).toMatch(/if \(isNativeIOSApp\(\) && slug === "refund-policy"\) return <Navigate to="\/help-support" replace \/>;/);
  });

  it("5 — a paid course is hidden from lists and its page redirects on iOS unless enrolled; never 'Enroll for $'", () => {
    expect(read("src/hooks/content/useCourses.ts")).toMatch(/isNativeIOSApp\(\) \? data\.filter\(\(c: any\) => !isPaidCourse\(c\)\)/);
    expect(read("src/components/FeedRightSidebar.tsx")).toMatch(/!\(isNativeIOSApp\(\) && isPaidCourse\(c\)\)/);
    expect(read("src/pages/CourseDetail.tsx")).toMatch(/if \(isNativeIOSApp\(\) && isPaidCourse\(course\) && !courseData\?\.enrolled\) return <Navigate to="\/courses" replace \/>;/);
    // the price and the wallet line stand only outside the iPhone app
    const page = read("src/pages/CourseDetail.tsx");
    expect(page).toMatch(/\{!isNativeIOSApp\(\) && <b>\{price\.now > 0/);
    expect(page).toMatch(/\{!isNativeIOSApp\(\) && price\.now > 0 && \(/);
    expect(page.match(/walletBalance/g)).toHaveLength(1);
  });

  it("6 — lesson videos play from youtube-nocookie.com, and the CSP lets them", () => {
    expect(read("src/components/course/LessonParts.tsx")).toMatch(/src=\{toYouTubeNoCookie\(url\)\}/);
    expect(/frame-src[^;]*https:\/\/www\.youtube-nocookie\.com/.test(read("public/_headers"))).toBe(true);
  });

  it("7 — test pages render only in development builds", () => {
    const app = read("src/App.tsx");
    for (const [path, el] of [["/__crop-test", "CropTest"], ["/dev/phase7-badges", "Phase7BadgesQA"], ["/qa/watermark-matrix", "WatermarkQAMatrix"]]) {
      expect(app, path).toContain(`<Route path="${path}" element={import.meta.env.DEV ? <${el} /> : <NotFound />} />`);
    }
  });

  /**
   * iOS 2.0 (Owner 31 Dec 2026): the Photo Marketplace is not in the iPhone app at all, and neither is the AI chat's code.
   * We told Apple the app sells nothing. A use that does not stand behind isNativeIOSApp() puts the whole shop back.
   */
  it("8 — no Marketplace and no AI chat file in the iOS app: every use is behind isNativeIOSApp(), and the build check names them", async () => {
    const app = read("src/App.tsx");
    const shop = [...app.matchAll(/^const (\w+) = (\/\* @__PURE__ \*\/ )?lazyRetry\(\(\) => import\("\.\/(?:pages\/(?:Marketplace\w*|LicenceCheck)|components\/marketplace\/\w+)"\)/gm)];
    expect(shop.length).toBeGreaterThanOrEqual(11);
    for (const m of shop) expect(m[2], `${m[1]} needs @__PURE__, or the iPhone build keeps its file`).toBeTruthy();
    // what is left of App.tsx once everything behind the check is cut away names no shop page
    const rest = app.replace(/^const .*$/gm, "").replace(/\{!isNativeIOSApp\(\) && <Route element=\{<MarketplaceFrame \/>\}>[\s\S]*?<\/Route>\}/, "").replace(/\{!isNativeIOSApp\(\) && <(?:Route|Suspense)[^\n]*\}$/gm, "");
    for (const m of shop) expect(rest, m[1]).not.toContain(`<${m[1]} `);
    expect(read("src/components/MobileProfileSheet.tsx")).toMatch(/const shopActions: QuickAction\[\] = isNativeIOSApp\(\) \? \[\] : \[/);
    expect(read("src/components/UserMenu.tsx")).toMatch(/\.\.\.\(!isNativeIOSApp\(\) && marketplaceAllowed \? \[\{/);
    expect(read("src/components/SiteFooter.tsx")).toMatch(/\{!isNativeIOSApp\(\) && marketplaceAllowed && \(/);
    expect(read("src/components/Navbar.tsx")).toMatch(/isNativeIOSApp\(\) \? \[\] : \[\{ to: "\/marketplace"/);
    expect(read("src/hooks/core/useNavigationMenu.ts")).toMatch(/select: forThisApp,/);
    expect(read("src/components/Layout.tsx")).toMatch(/const AskAnything = \/\* @__PURE__ \*\/ quiet\(/);
    const mod = await import("../../scripts/ios-no-payments.mjs");
    expect(read("scripts/ios-no-payments-check.mjs")).toMatch(/NOT_IN_APP_WORDS\.source/);
    for (const s of ['to:"/marketplace/purchases"', 'label:"Marketplace"', "Buy a photo licence", "Sell your photos", "My purchases", "functions/v1/ask-anything", "Ask Anything", "Plugins.NativePurchases"])
      expect(s).toMatch(mod.NOT_IN_APP_WORDS);
    for (const s of ['"entry","certificate","marketplace"]', "license-request", "Ask a question"]) expect(s).not.toMatch(mod.NOT_IN_APP_WORDS);
    // the shop's loose files in public/ are taken out too (and still exist under these names)
    for (const s of ["market-upload-sw.js", "fonts/mp-archivo-var.woff2"]) { read(`public/${s}`); expect(mod.isShopFile(s), s).toBe(true); }
    for (const s of ["sw-image-cache.js", "index.html", "images/logo.png"]) expect(mod.isShopFile(s), s).toBe(false);
    expect(mod.isMoneyLine('  "notif.giftCredits": "Gift Credits & Badges",')).toBe(true);
    expect(mod.isMoneyLine('  "adm.nav.vote_rewards": "Vote Rewards",')).toBe(true);
  });

  it("9 — ratings typed by Admin are not shown in the iOS app", () => {
    expect(read("src/components/shared/TrustRatingRow.tsx")).toMatch(/if \(isNativeIOSApp\(\)\) return null;/);
    expect(read("src/pages/Courses.tsx")).toMatch(/\{!isNativeIOSApp\(\) && <div className="flex items-center gap-3">\s*\{\(course\.admin_rating/);
  });

  it("push — send-push skips iOS devices for money notification types", () => {
    const fn = read("supabase/functions/send-push/index.ts");
    expect(fn).toMatch(/select\("token, platform, caps"\)/);
    expect(fn).toMatch(/!\(walletType && t\.platform === "ios"\)/);
    // The server's list and the app's list are the same rule.
    const re = /\/\^\(deposit_\|withdrawal_\|gift_\|referral_\|wallet_\|shop_\)\|\^vote_reward\$\//;
    expect(fn).toMatch(re);
    expect(read("src/lib/native/iosReview.ts")).toMatch(re);
  });
});
