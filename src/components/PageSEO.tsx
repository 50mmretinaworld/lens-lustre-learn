import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { SITE_ORIGIN } from "@/lib/env";
import { claimHead, edgeOwns, headWinner, nextOwnerId, releaseEdge, subscribeHead } from "@/lib/seo/headOwner";
import { Helmet } from "react-helmet-async";
import { useQueryClient } from "@tanstack/react-query";
import { useSEO } from "@/hooks/core/useSEO";
import { withOfficialProfiles } from "@/lib/answers/answers";

interface JsonLdArticle {
  type: "Article";
  headline: string;
  description?: string;
  image?: string;
  datePublished?: string;
  dateModified?: string;
  authorName?: string;
}

interface JsonLdCourse {
  type: "Course";
  name: string;
  description?: string;
  image?: string;
  provider?: string;
  difficulty?: string;
}

interface JsonLdEvent {
  type: "Event";
  name: string;
  description?: string;
  image?: string;
  startDate?: string;
  endDate?: string;
}

interface JsonLdWebSite {
  type: "WebSite";
}

type JsonLdData = JsonLdArticle | JsonLdCourse | JsonLdEvent | JsonLdWebSite;

interface PageSEOProps {
  title?: string;
  description?: string;
  ogImage?: string;
  ogType?: "website" | "article";
  jsonLd?: JsonLdData;
  /** BUG-089: pre-validated raw JSON-LD string rendered as-is (e.g. managed pages). */
  rawJsonLd?: string;
  /** Keep this page out of search results (the Magazine reader: only the issue page is listed). */
  noindex?: boolean;
}

// One address (Owner 2026-11-09, A2): canonical + JSON-LD name the served origin (www on production).
const SITE_URL = SITE_ORIGIN;
const SITE_NAME = "50mm Retina World";

function buildJsonLd(data: JsonLdData, canonicalUrl: string): object {
  switch (data.type) {
    case "Article":
      return {
        "@context": "https://schema.org",
        "@type": "Article",
        headline: data.headline,
        description: data.description || "",
        image: data.image || "",
        datePublished: data.datePublished || "",
        dateModified: data.dateModified || data.datePublished || "",
        url: canonicalUrl,
        publisher: {
          "@type": "Organization",
          name: SITE_NAME,
          url: SITE_URL,
        },
        ...(data.authorName
          ? { author: { "@type": "Person", name: data.authorName } }
          : {}),
      };
    case "Course":
      return {
        "@context": "https://schema.org",
        "@type": "Course",
        name: data.name,
        description: data.description || "",
        image: data.image || "",
        url: canonicalUrl,
        provider: {
          "@type": "Organization",
          name: data.provider || SITE_NAME,
          sameAs: SITE_URL,
        },
        ...(data.difficulty
          ? { educationalLevel: data.difficulty }
          : {}),
      };
    case "Event":
      return {
        "@context": "https://schema.org",
        "@type": "Event",
        name: data.name,
        description: data.description || "",
        image: data.image || "",
        url: canonicalUrl,
        startDate: data.startDate || "",
        endDate: data.endDate || "",
        organizer: {
          "@type": "Organization",
          name: SITE_NAME,
          url: SITE_URL,
        },
        eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode",
        eventStatus: "https://schema.org/EventScheduled",
      };
    case "WebSite":
      return {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE_NAME,
        url: SITE_URL,
        potentialAction: {
          "@type": "SearchAction",
          target: `${SITE_URL}/discover?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      };
  }
}

const PageSEO = ({ title, description, ogImage, ogType, jsonLd, rawJsonLd, noindex }: PageSEOProps) => {
  const meta = useSEO(title);
  const qc = useQueryClient();
  const queryCache = qc.getQueryCache();

  const finalDescription = description || meta.description;
  const finalOgImage = ogImage || meta.ogImage;
  const finalCanonical = meta.canonicalUrl;
  const finalOgType = ogType || "website";
  const shouldRenderSiteSchemas = !title && !description && !ogImage && !ogType && !jsonLd && !rawJsonLd;

  const cachedSchemas = useSyncExternalStore(
    (onStoreChange) => queryCache.subscribe(() => onStoreChange()),
    () => qc.getQueryData<{ name: string; json: string }[]>(["site-setting", "seo_schemas"])
  );

  // One head, one owner (src/lib/seo/headOwner.ts): the edge on the loaded address, else ONE mounted PageSEO.
  const { pathname } = useLocation();
  const [id] = useState(nextOwnerId);
  const weight = shouldRenderSiteSchemas ? 0 : 1;
  useLayoutEffect(() => claimHead(id, weight), [id, weight]);
  const winner = useSyncExternalStore(subscribeHead, headWinner, () => -1);
  const edge = edgeOwns(pathname);
  useLayoutEffect(() => { if (!edge) releaseEdge(); }, [edge]);
  if (edge || winner !== id) return null;

  return (
    <Helmet>
      <title>{meta.title}</title>
      <meta name="description" content={finalDescription} />

      <meta property="og:title" content={meta.title} />
      <meta property="og:description" content={finalDescription} />
      <meta property="og:site_name" content={meta.siteName} />
      <meta property="og:type" content={finalOgType} />
      {finalOgImage && <meta property="og:image" content={finalOgImage} />}
      {finalCanonical && <meta property="og:url" content={finalCanonical} />}

      {finalCanonical && <link rel="canonical" href={finalCanonical} />}

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={meta.title} />
      <meta name="twitter:description" content={finalDescription} />
      {finalOgImage && <meta name="twitter:image" content={finalOgImage} />}
      {meta.twitterHandle && <meta name="twitter:site" content={meta.twitterHandle} />}

      {meta.noindex || noindex ? (
        <meta name="robots" content="noindex, nofollow" />
      ) : (
        <meta name="robots" content="index, follow" />
      )}

      {meta.googleVerification && <meta name="google-site-verification" content={meta.googleVerification} />}
      {meta.bingVerification && <meta name="msvalidate.01" content={meta.bingVerification} />}

      {jsonLd && (
        <script type="application/ld+json">
          {JSON.stringify(buildJsonLd(jsonLd, finalCanonical || ""))}
        </script>
      )}

      {rawJsonLd && (
        <script type="application/ld+json">{rawJsonLd}</script>
      )}

      {shouldRenderSiteSchemas && cachedSchemas?.map((schema, i) => {
        try {
          // Same as the robots' head (seo-route-metadata siteSchemas): an Organization always says the one line.
          const parsed = withOfficialProfiles(JSON.parse(schema.json), SITE_ORIGIN);
          return (
            <script key={`schema-${i}`} type="application/ld+json">
              {JSON.stringify(parsed)}
            </script>
          );
        } catch {
          return null;
        }
      })}
    </Helmet>
  );
};

export default PageSEO;
