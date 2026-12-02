import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
// The served origin (www on production, staging host on staging) — never a written-out host: the staging build's
// isolation guard (R8) refuses production hosts in the bundle.
import { SITE_ORIGIN } from "@/lib/env";
import { toast } from "@/hooks/core/use-toast";
import { Panel } from "@/components/ui/page-kit";
import { Switch } from "@/components/ui/switch";

/**
 * Admin → SEO: "How search works here" (Owner 2 Dec 2026: "write full detail on this section as later I will forget
 * about the module").
 *
 * 1. The one switch for SEO rule S7: show empty member pages to Google or not. Stored as
 *    site_settings.seo_global.index_empty_profiles (false / missing = hidden, the Owner's choice "A").
 *    Read by supabase/functions/seo-route-metadata (the page) and supabase/functions/sitemap (the sitemap) through
 *    hideThinProfiles() in supabase/functions/_shared/staticPages.ts.
 * 2. The full plain-English guide to the SEO module, so nobody has to rediscover it.
 */

function H({ children }: { children: ReactNode }) {
  return <h4 className="mt-6 text-sm font-semibold text-foreground">{children}</h4>;
}
function P({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{children}</p>;
}
function L({ items }: { items: ReactNode[] }) {
  return (
    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
      {items.map((it, i) => <li key={i}>{it}</li>)}
    </ul>
  );
}
function Row({ a, b, c }: { a: ReactNode; b: ReactNode; c: ReactNode }) {
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-3 text-foreground">{a}</td>
      <td className="py-2 pr-3">{b}</td>
      <td className="py-2">{c}</td>
    </tr>
  );
}

export default function SeoGuide({ userId, onSaved }: { userId?: string; onSaved?: (indexEmptyProfiles: boolean) => void }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);

  useEffect(() => {
    supabase.from("site_settings").select("value").eq("key", "seo_global").maybeSingle().then(({ data }) => {
      setShowEmpty((data?.value as { index_empty_profiles?: boolean } | null)?.index_empty_profiles === true);
      setLoading(false);
    });
  }, []);

  const save = async (next: boolean) => {
    setSaving(true);
    // Read-then-write so the other Global SEO fields are kept exactly as they are.
    const { data, error: readError } = await supabase.from("site_settings").select("value").eq("key", "seo_global").maybeSingle();
    if (readError) {
      setSaving(false);
      toast({ title: "Not saved", description: readError.message, variant: "destructive" });
      return;
    }
    const value = { ...((data?.value as Record<string, unknown> | null) ?? {}), index_empty_profiles: next };
    const { error } = await supabase.from("site_settings").upsert({
      key: "seo_global",
      value: value as never,
      updated_at: new Date().toISOString(),
      updated_by: userId,
    });
    setSaving(false);
    if (error) {
      toast({ title: "Not saved", description: error.message, variant: "destructive" });
      return;
    }
    setShowEmpty(next);
    onSaved?.(next); // keeps the Global SEO form in step, so its own Save never writes the old value back
    toast({
      title: next ? "Empty member pages: shown to Google" : "Empty member pages: hidden from Google",
      description: "Pages change within about 5 minutes, the sitemap within 1 hour, Google itself over days to weeks.",
    });
  };

  return (
    <Panel className="mb-8 p-5">
      <div className="flex items-start gap-3">
        <BookOpen className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-foreground">How search works here</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            One switch, and the full guide to what Google and AI tools are told about the site.
          </p>
        </div>
      </div>

      <div className="mt-5 flex items-start justify-between gap-4 rounded-xl border border-border p-4">
        <div className="min-w-0">
          <label htmlFor="seo-index-empty-profiles" className="text-sm font-medium text-foreground">
            Show empty member pages to Google
          </label>
          <p className="mt-1 text-sm text-muted-foreground">
            {showEmpty
              ? "ON (choice B, like Facebook): every member page is offered to Google, even with no bio and no public photo."
              : "OFF (choice A, recommended now): a member page with no bio, no public photo and no curators' honour is hidden from Google until the member adds one."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {(loading || saving) && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          <Switch id="seo-index-empty-profiles" checked={showEmpty} disabled={loading || saving} onCheckedChange={save} />
        </div>
      </div>

      <details className="mt-4 group">
        <summary className="cursor-pointer text-sm font-medium text-primary">Read the full guide</summary>

        <H>1. What this module does</H>
        <P>
          People see the app. Google, Bing and AI tools (ChatGPT, Gemini, Perplexity) mostly do not run the app: they
          read a short, plain copy of each page that our edge server puts in front of it. That copy holds the page
          title, the description, the one official address of the page, whether Google may list it, readable text and
          hidden labels (structured data) such as the founder of the site. This module decides all of that.
        </P>

        <H>2. The switch above: empty member pages</H>
        <P>
          An <b>empty member page</b> has no bio, no public photo and no curators' honour (Verified / Premium). In
          December 2026 that was about 98 of the 190 member pages in the sitemap. Google showed each of them about
          17 words, marked them "Soft 404" or "Crawled – currently not indexed", and did not list them.
        </P>
        <L items={[
          <><b>OFF (choice A, chosen by the Owner on 2 Dec 2026).</b> Empty member pages tell Google "do not list"
            (noindex) and are left out of the sitemap. People still see the page normally. The moment the member adds a
            bio or a public photo, or is honoured, the page is offered to Google again by itself — nobody has to do
            anything.</>,
          <><b>ON (choice B, the Facebook / Instagram way).</b> Every member page is offered to Google. Facebook can do
            this because Google trusts it completely, so even an empty profile shows up when someone searches a
            person's name.</>,
          <><b>Why A now.</b> Google already refuses our empty pages, so offering them gains nothing; it only sends
            Google's limited visits to dead ends instead of photos, competitions and new posts, and lowers its view of the
            site's overall quality. The gain is steady, not dramatic.</>,
          <><b>When to switch to B.</b> When Search Console shows that Google lists most of what we offer (the "Not
            indexed" count is small next to "Indexed"), name searches start bringing visitors, and B becomes worth it.
            Turn the switch ON; no new app build is needed.</>,
          <>A member's own choice always wins: "hide my profile from search engines" in their settings keeps the page
            hidden in both A and B.</>,
          <>After a change: pages answer the new way within about 5 minutes, the sitemap within 1 hour, Google itself over
            days to weeks as it re-visits.</>,
        ]} />

        <H>3. The rules every page follows</H>
        <L items={[
          <><b>One address per page.</b> http://, the address without www and a trailing "/" all forward to
            {` ${SITE_ORIGIN}/… `}. A post's address is /member-name/post/…; old /post/… addresses point there.
            Google lists the forwarded ones as "Page with redirect" — that is expected, not an error.</>,
          <><b>A page that does not exist says so.</b> A missing member, post, competition, article or address answers
            "not found" (404), never an empty page.</>,
          <><b>No page is empty for Google.</b> Every listed page carries readable text: the article, the competition
            brief and prizes, the member's photos and bio, the list of items on list pages.</>,
          <><b>The sitemap lists only real, listable pages.</b> Nothing forwarded, missing, private, moderated or hidden.
            Address: {`${SITE_ORIGIN}/sitemap.xml`}.</>,
          <><b>Every main page has its own title.</b> Winners, Discover, Feed, Certificates, Sign up, Sign in, Help &amp;
            Support, Cookie Policy, Verify and Terms each send their own title and description. An entry in the
            "Page-Level" tab here replaces it for that page. Terms of Use and Community Guidelines are one page; its one
            address is /terms-of-use.</>,
          <><b>Empty member pages</b> follow the switch above.</>,
          <><b>Banned or suspended members</b> and anything a member set to private or "hide from search" are never
            offered to Google.</>,
        ]} />

        <H>4. What Google and AI tools are told about the company</H>
        <L items={[
          <>The "What is 50mm Retina World?" answer at /help/what-is-50mm-retina-world and the fact sheet for AI tools at
            /llms-full.txt both say: "It is an initiative of Payeliana, founded and led by renowned entrepreneur Neil
            Basu, and is based in Kolkata, India." (Owner, 2 Dec 2026.)</>,
          <>The home page's hidden label names the founder as Neil Basu and lists the official Facebook, Instagram and
            Play Store pages.</>,
          <>All /help answers and the fact sheet are approved text kept in the app's code, not editable here; ask the
            developer to change them. Google picks up a change over days to weeks; AI tools that answer from memory
            only at their next update (months).</>,
          <>Search engines also read Facebook, Instagram, the Play Store page and the Google Business Profile. Keep the
            founder and owner the same there.</>,
        ]} />

        <H>5. Google Search Console — where to look</H>
        <P>
          Always use the property named <b>50mmretina.com</b> (the "Domain" property, top-left menu). The other one, whose
          name starts with "https://" and has no "www", covers only the old address without www and shows a misleading
          part of the site.
        </P>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-sm text-muted-foreground">
            <thead>
              <tr className="text-foreground">
                <th className="py-2 pr-3 font-medium">Report line</th>
                <th className="py-2 pr-3 font-medium">Means</th>
                <th className="py-2 font-medium">Do</th>
              </tr>
            </thead>
            <tbody>
              <Row a="Indexed" b="Listed in Google." c="Nothing." />
              <Row a="Page with redirect" b="Old addresses that forward to the right page." c="Nothing — expected." />
              <Row a="Discovered – currently not indexed" b="Google knows the page but has not visited yet." c="Nothing — shrinks as Google trusts the site more." />
              <Row a="Crawled – currently not indexed" b="Visited, judged too thin to list." c="More real content; empty member pages are already hidden." />
              <Row a="Duplicate, Google chose different canonical" b="Google thinks it copies another page." c="Tell the developer the example addresses." />
              <Row a="Alternate page with proper canonical tag" b="An old address that correctly points to the real one." c="Nothing." />
              <Row a="Soft 404" b="Google thinks the page looks empty." c="Tell the developer if it is a real page with content." />
              <Row a="Not found (404)" b="A page that no longer exists." c="Nothing, unless it should exist." />
            </tbody>
          </table>
        </div>
        <P>
          <b>To ask Google to re-read a page now:</b> paste its full address (with https://www.) in the search box at the
          top of Search Console, press Enter, wait for the result, then click "Request indexing". Google answers "URL
          was added to a priority crawl queue"; it usually re-reads within a few days. There is a small daily limit, so
          use it for important pages only.
        </P>

        <H>6. How long things take</H>
        <L items={[
          <>Our pages and the sitemap: minutes (sitemap up to 1 hour).</>,
          <>Google search results and Google's AI Overview: a few days to about 3 weeks.</>,
          <>AI tools that search the web: days to weeks. AI tools answering from memory: at their next update (months).</>,
        ]} />

        <H>7. For the developer</H>
        <L items={[
          <>Rules S1–S7 with their tests: docs/SEO_RULES.md and src/__tests__/seoRulesRatchet.test.ts.</>,
          <>Page answers: supabase/functions/seo-route-metadata; sitemap: supabase/functions/sitemap; shared lists:
            supabase/functions/_shared/staticPages.ts (page titles, empty-page rule and this switch), answers.ts (help
            answers, founder), appRoutes.ts (real addresses). Edge: functions/_middleware.ts.</>,
          <>This switch: site_settings → seo_global → index_empty_profiles (true = ON / B; false or missing = OFF / A).</>,
          <>Deploy the two functions with the d1-deploy-functions workflow, staging first, then production from main.</>,
        ]} />
      </details>
    </Panel>
  );
}
