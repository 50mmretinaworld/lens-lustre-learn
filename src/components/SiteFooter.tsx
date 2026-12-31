import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getSiteSetting } from "@/lib/siteSettingsCache";
import { useCookieConsent } from "@/hooks/core/useCookieConsent";
import { Cookie } from "lucide-react";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { useFeatureAllowed } from "@/hooks/core/useFeatureAllowed";

const bodyFont = { fontFamily: "var(--font-body)" };

interface FooterPage {
  id: string;
  title: string;
  slug: string;
  is_published: boolean;
  nav_placement: string;
}

const SiteFooter = () => {
  const { setShowPreferences, cookieChoicesAvailable } = useCookieConsent();
  const marketplaceAllowed = useFeatureAllowed("marketplace");

  // dashboard-init pre-seeds ["footer-pages"] — this queryFn is a fallback only
  const { data: footerPages = [] } = useQuery<FooterPage[]>({
    queryKey: ["footer-pages"],
    queryFn: async () => {
      // N3 · the ONE settings reader (edge copy first, batched): no separate round trip to the database.
      const value = await getSiteSetting("managed_pages");
      if (!value || !Array.isArray(value)) return [];
      return (value as unknown as FooterPage[]).filter(
        (p) => p.is_published && (p.nav_placement === "footer" || p.nav_placement === "both")
      );
    },
    staleTime: 30 * 60_000, // 30 min — pre-seeded by dashboard-init
  });

  return (
    <footer className="border-t border-border/40 bg-card/50 backdrop-blur-sm mt-auto" style={bodyFont}>
      <div className="container mx-auto px-4 py-2.5 pb-14 lg:pb-2.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <Link to="/" className="font-semibold text-foreground/80 hover:text-primary transition-colors text-[11px]">
          50mm Retina World
        </Link>

        <span className="text-border hidden sm:inline">|</span>

        {/* Photo Marketplace (Owner 25 Dec): one link to the shop from every page, for everyone the switch allows. */}
        {!isNativeIOSApp() && marketplaceAllowed && (
          <Link to="/marketplace" className="hover:text-primary transition-colors">
            Marketplace
          </Link>
        )}

        {/* Owner 28 Dec 2026: Winners moved here from the top menu. */}
        <Link to="/winners" className="hover:text-primary transition-colors">
          Winners
        </Link>

        {/* App Store 3.1.1: no refund policy in the iOS app (nothing is sold there). */}
        {footerPages.filter((page) => !(isNativeIOSApp() && page.slug === "refund-policy")).map((page) => (
          <Link
            key={page.id}
            to={`/page/${page.slug}`}
            className="hover:text-primary transition-colors"
          >
            {page.title}
          </Link>
        ))}

        {/* AEO (Owner 2026-11-10): one link to the answer pages from every page. */}
        <Link to="/help" className="hover:text-primary transition-colors">
          Questions &amp; answers
        </Link>

        <Link to="/cookie-policy" className="hover:text-primary transition-colors">
          Cookie Policy
        </Link>

        {/* min-h-11 = 44px. This was 59x17 and it is the ONE control in this
            footer — every other item here is a <Link>, which the sweep treats
            as flowing text because it is. A button is a control by definition,
            it opens the cookie preferences dialog, and it was reported on
            EVERY screen in the app because this footer is shared. The height
            is on the tap area only: `py-0 leading-none` keeps the row from
            growing, so the footer looks identical. */}
        {cookieChoicesAvailable && (
          <button
            onClick={() => setShowPreferences(true)}
            className="inline-flex min-h-11 items-center gap-1 py-0 leading-none hover:text-primary transition-colors"
          >
            <Cookie className="w-3 h-3" />
            Cookies
          </button>
        )}

        <span className="text-border hidden sm:inline">|</span>

        <span className="text-muted-foreground/50">
          © {new Date().getFullYear()} 50mm Retina World
        </span>
      </div>
    </footer>
  );
};

export default SiteFooter;
