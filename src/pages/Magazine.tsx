/**
 * MAGAZINE LIBRARY — /magazine (plan v3.3 §4.1; Owner-approved preview _control/tools/magazine-preview).
 *
 *  · "Latest issue" banner: the cover as a real book with a soft 3D tilt, issue name, the Courses rating row,
 *    Read now (or "Continue from page 14" when this device has read it before).
 *  · Every issue in a grid by year; covers shown whole with a soft blurred fill.
 *  · No comments, reviews, likes or uploads anywhere (Owner, final).
 *
 * Shown only while the `magazine` switch lets this visitor in (admins always); otherwise the normal not-found page.
 */
import { Link } from "react-router-dom";
import { BookOpen, Loader2 } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import NotFound from "@/pages/NotFound";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/page-kit";
import TrustRatingRow from "@/components/shared/TrustRatingRow";
import IssueCover, { coverKeyFor, issueRatio, issueYear } from "@/components/magazine/IssueCover";
import { useMagazineOpen } from "@/hooks/magazine/useMagazineAllowed";
import { useFirstPageCovers, useMagazineIssues, type PublicIssue } from "@/hooks/magazine/useMagazine";
import { useReadingState } from "@/hooks/magazine/useReadingState";
import "@/components/magazine/magazine.css";

const issueLine = (i: PublicIssue) => [i.issue_label, i.issue_number != null ? `Issue ${i.issue_number}` : ""].filter(Boolean).join(" · ");

function LatestIssue({ issue, coverKey }: { issue: PublicIssue; coverKey: string | null }) {
  const rs = useReadingState(issue.id, issue.live_version, issue.page_count ?? 1);
  const last = rs.state.last;
  const bms = rs.state.bms.length;
  const intro = issue.subtitle || issue.description.split("\n\n")[0];
  return (
    <Panel className="mz-hero" as="section">
      <div className="mz-hero-in">
        <Link to={`/magazine/${issue.slug}`} className="mz-book3d" aria-label={`${issue.title}: see what's inside`}>
          <div className="mz-b">
            <IssueCover objectKey={coverKey} ratio={issueRatio(issue)} alt={`Cover of ${issue.title}`} eager />
          </div>
        </Link>
        <div className="mz-hero-text min-w-0">
          <p className="text-sm font-semibold text-muted-foreground">Latest issue · {issueLine(issue)}</p>
          <h2 className="mz-display mt-2 mb-3 text-3xl md:text-5xl">{issue.title}</h2>
          <TrustRatingRow rating={issue.admin_rating} ratingCount={issue.admin_rating_count} readers={issue.admin_readers} />
          {intro && <p className="mt-3 mb-5 text-muted-foreground line-clamp-4">{intro}</p>}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to={`/magazine/${issue.slug}/read`}>
                <BookOpen /> {last > 1 ? `Continue from page ${last}` : "Read now"}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to={`/magazine/${issue.slug}`}>See what&rsquo;s inside</Link>
            </Button>
          </div>
          {bms > 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              You have {bms} bookmark{bms > 1 ? "s" : ""} in this issue.
            </p>
          )}
        </div>
      </div>
    </Panel>
  );
}

export default function Magazine() {
  const open = useMagazineOpen();
  const allowed = open.data === true;
  const issues = useMagazineIssues(allowed);
  const covers = useFirstPageCovers(issues.data);

  if (open.isLoading || (allowed && issues.isLoading)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading the magazine" />
      </main>
    );
  }
  if (!allowed) return <NotFound />;

  const list = issues.data ?? [];
  const latest = list[0];
  const years: [string, PublicIssue[]][] = [];
  for (const i of list) {
    const y = issueYear(i);
    const g = years.find(([k]) => k === y);
    if (g) g[1].push(i);
    else years.push([y, [i]]);
  }

  return (
    <main className="min-h-screen bg-background text-foreground" data-testid="magazine-library">
      <PageSEO title="Magazine" description="Monthly issues of the 50mm Retina World magazine. Free to read." />
      <div className="mx-auto w-full max-w-6xl px-4 pb-12 pt-5 md:py-12">
        <header className="mb-6">
          <h1 className="mz-display text-4xl md:text-5xl">Magazine</h1>
          <p className="mt-2 text-muted-foreground">Monthly issues from the 50mm Retina World community. Free to read.</p>
        </header>

        {issues.isError && (
          <Panel className="p-6">
            <p className="text-muted-foreground">The magazine could not be loaded. Check your connection and try again.</p>
            <Button className="mt-3" variant="outline" onClick={() => void issues.refetch()}>
              Try again
            </Button>
          </Panel>
        )}

        {!issues.isError && !latest && (
          <Panel className="p-6">
            <p className="text-muted-foreground">No issues yet. The first one is on its way.</p>
          </Panel>
        )}

        {latest && <LatestIssue issue={latest} coverKey={coverKeyFor(latest, covers.data)} />}

        {years.map(([year, group]) => (
          <section key={year || "undated"} aria-label={year ? `Issues of ${year}` : "Issues"}>
            {year && <h2 className="mt-10 mb-4 text-xl font-semibold">{year}</h2>}
            <div className="mz-grid">
              {group.map((i) => (
                <Link key={i.id} to={`/magazine/${i.slug}`} className="mz-card flex flex-col gap-2 text-left" data-testid="magazine-card">
                  <IssueCover objectKey={coverKeyFor(i, covers.data)} ratio={issueRatio(i)} alt={`Cover of ${i.title}`} />
                  <span className="text-xs font-semibold text-muted-foreground">{issueLine(i)}</span>
                  <span className="font-semibold leading-snug">{i.title}</span>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
