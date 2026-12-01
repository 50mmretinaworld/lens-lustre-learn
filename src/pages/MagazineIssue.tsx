/**
 * ISSUE PREVIEW PAGE — /magazine/<slug> (plan v3.3 §4.2; Owner-approved preview).
 *
 * Cover, title, issue name, the Courses rating row, the introduction; "In this issue" (tap opens the book at
 * that page); all page thumbnails; Read now / Continue from page 14 / Start from the beginning; Share; this
 * device's bookmarks. No comment box anywhere (Owner, final).
 *
 * Not published, unknown, or the `magazine` switch keeps this visitor out → the normal not-found page (the
 * database hides the issue; nothing here decides access).
 */
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Bookmark, BookOpen, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import PageSEO from "@/components/PageSEO";
import NotFound from "@/pages/NotFound";
import { Button } from "@/components/ui/button";
import { chipCls } from "@/components/ui/page-kit";
import TrustRatingRow from "@/components/shared/TrustRatingRow";
import IssueCover, { issueRatio, ratioStyle } from "@/components/magazine/IssueCover";
import { useMagazineIssue, useMagazinePages } from "@/hooks/magazine/useMagazine";
import { useReadingState } from "@/hooks/magazine/useReadingState";
import { rowForPage } from "@/lib/magazine/describe";
import { mediaUrlFor } from "@/lib/media/postMediaRead";
import { publicUrl, shareLink } from "@/lib/publicUrl";
import "@/components/magazine/magazine.css";

export default function MagazineIssue() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const issueQ = useMagazineIssue(slug);
  const issue = issueQ.data ?? null;
  const pagesQ = useMagazinePages(issue);
  const rs = useReadingState(issue?.id, issue?.live_version, issue?.page_count ?? 1);

  if (issueQ.isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading the issue" />
      </main>
    );
  }
  if (issueQ.isError) {
    return (
      <main className="min-h-screen bg-background px-4 py-16 text-center">
        <p className="text-muted-foreground">This issue could not be loaded. Check your connection and try again.</p>
        <Button className="mt-3" variant="outline" onClick={() => void issueQ.refetch()}>
          Try again
        </Button>
      </main>
    );
  }
  if (!issue) return <NotFound />;

  const n = issue.page_count ?? pagesQ.data?.length ?? 0;
  const ratio = issueRatio(issue);
  const last = rs.state.last;
  const read = (page?: number) => navigate(`/magazine/${issue.slug}/read${page ? `?page=${page}` : ""}`);
  const storyOf = (p: number) => rowForPage(issue.contents, p)?.title ?? "";
  const issueLine = [issue.issue_label, issue.issue_number != null ? `Issue ${issue.issue_number}` : ""].filter(Boolean).join(" · ");
  const share = async () => {
    try {
      const how = await shareLink({ title: issue.title, text: `${issue.issue_label} — ${issue.title}`, url: publicUrl(`/magazine/${issue.slug}`) });
      if (how === "copied") toast.success("Link copied");
    } catch {
      toast.error("Could not share the link");
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground" data-testid="magazine-issue">
      <PageSEO title={issue.seo_title || `${issue.issue_label} — ${issue.title}`} description={issue.seo_description || issue.subtitle || issue.description.slice(0, 160)} />
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-5 md:py-10">
        <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 px-2 text-muted-foreground">
          <Link to="/magazine">
            <ArrowLeft /> Magazine
          </Link>
        </Button>
        <div className="mz-issue">
          <div>
            <IssueCover objectKey={issue.cover_key ?? pagesQ.data?.[0]?.key_m ?? null} ratio={ratio} alt={`Cover of ${issue.title}`} eager />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-muted-foreground">{issueLine}</p>
            <h1 className="mz-display mt-2 mb-3 text-4xl md:text-5xl">{issue.title}</h1>
            <TrustRatingRow rating={issue.admin_rating} ratingCount={issue.admin_rating_count} readers={issue.admin_readers} />
            {issue.subtitle && <p className="mt-3 text-lg">{issue.subtitle}</p>}
            {issue.description &&
              issue.description
                .split(/\n{2,}/)
                .filter(Boolean)
                .map((para, k) => (
                  <p key={k} className="mt-3 max-w-prose text-muted-foreground">
                    {para}
                  </p>
                ))}

            <div className="mt-5 flex flex-wrap gap-2">
              <Button onClick={() => read(last > 1 ? last : undefined)} data-testid="magazine-read">
                <BookOpen /> {last > 1 ? `Continue from page ${last}` : "Read now"}
              </Button>
              {last > 1 && (
                <Button variant="outline" onClick={() => read(1)}>
                  Start from the beginning
                </Button>
              )}
              <Button variant="ghost" onClick={() => void share()}>
                <Share2 /> Share
              </Button>
            </div>

            {rs.state.bms.length > 0 && (
              <section className="mt-8" aria-label="Your bookmarks">
                <h3 className="mb-2 font-semibold">Your bookmarks</h3>
                <div className="flex flex-wrap gap-2">
                  {rs.state.bms.map((b) => (
                    <button key={b.p} type="button" className={chipCls(false)} onClick={() => read(b.p)}>
                      <Bookmark className="h-3.5 w-3.5" aria-hidden="true" /> Page {b.p}
                      {storyOf(b.p) ? ` · ${storyOf(b.p)}` : ""}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {issue.contents.length > 0 && (
              <section className="mt-8" aria-label="In this issue">
                <h3 className="mb-1 font-semibold">In this issue</h3>
                <ol className="divide-y divide-border border-y border-border">
                  {issue.contents.map((c, k) => (
                    <li key={`${c.page}-${k}`}>
                      <Button
                        variant="ghost"
                        className="h-auto w-full justify-start gap-4 whitespace-normal px-1 py-3 text-left"
                        onClick={() => read(c.page)}
                      >
                        <span className="w-8 shrink-0 font-semibold tabular-nums text-muted-foreground">{c.page}</span>
                        <span className="min-w-0 flex-1 text-base font-semibold">{c.title}</span>
                        {c.photographer && <span className="shrink-0 text-sm font-normal text-muted-foreground">{c.photographer}</span>}
                      </Button>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {pagesQ.data && pagesQ.data.length > 0 && (
              <section className="mt-8" aria-label="All pages">
                <h3 className="mb-1 font-semibold">All pages</h3>
                <div className="mz-strip">
                  {pagesQ.data.map((p) => (
                    <Button
                      key={p.page_no}
                      variant="ghost"
                      className="h-auto w-20 shrink-0 flex-col gap-1 p-0 text-xs text-muted-foreground"
                      onClick={() => read(p.page_no)}
                      aria-label={`Open page ${p.page_no}`}
                    >
                      <span className="mz-thumb block w-full" style={ratioStyle(ratio)}>
                        <img src={mediaUrlFor(p.key_s) ?? undefined} alt="" loading="lazy" decoding="async" />
                      </span>
                      {p.page_no}
                    </Button>
                  ))}
                </div>
              </section>
            )}

            <p className="mt-6 text-sm text-muted-foreground">
              {n} pages. No comments on the magazine; ratings and reader numbers are set by the editors.{" "}
              <Link to="/magazine" className="underline">
                All issues
              </Link>
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
