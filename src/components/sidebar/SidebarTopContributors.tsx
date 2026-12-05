import { useTopContributors } from "@/hooks/useTopContributors";
import ProfileLink from "@/components/ProfileLink";
import UserIdentityBlock from "@/components/UserIdentityBlock";
import { Trophy } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "react-router-dom";

const SidebarTopContributors = () => {
  const { data: contributors, isLoading } = useTopContributors();

  if (isLoading) {
    return (
      <div className="p-4 rounded-lg border border-border space-y-3">
        <div className="flex items-center gap-2">
          <Trophy className="h-3.5 w-3.5 text-primary" />
          <span className="text-xs font-medium">Top Contributors</span>
        </div>
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-2.5">
            <Skeleton className="h-7 w-7 rounded-full shrink-0" />
            <div className="flex-1 space-y-1">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-2 w-12" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!contributors || contributors.length === 0) return null;

  const medals = ["🥇", "🥈", "🥉"];

  return (
    <div className="p-4 rounded-lg border border-border space-y-3">
      <div className="flex items-center gap-2">
        <Trophy className="h-3.5 w-3.5 text-primary" />
        <span className="text-xs font-medium">Top Contributors</span>
      </div>

      {contributors.slice(0, 3).map((c, i) => (
        <ProfileLink
          key={c.id}
          userId={c.id} handle={c.custom_url}
          className="flex items-center gap-2.5 group"
        >
          <span className="text-xs shrink-0">{medals[i]}</span>
          <div className="w-7 h-7 rounded-full bg-muted overflow-hidden shrink-0">
            {c.avatar_url ? (
              <img referrerPolicy="no-referrer" src={c.avatar_url} alt="" className="w-full h-full object-cover" loading="lazy" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[11px] font-medium text-muted-foreground">
                {c.full_name?.[0] || "?"}
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <UserIdentityBlock
              userId={c.id}
              name={c.full_name}
              handle={c.custom_url}
              nameClassName="text-xs truncate group-hover:text-primary transition-colors [font-family:var(--font-body)]"
            />
          </div>
          {/* Same shape as the Home page card: score on the right, name on the
              left. Under-the-name is the feed/wall treatment, not this one.
              This block renders for SIGNED-OUT visitors only (see
              FeedRightSidebar), so it must not drift from Index.tsx — the two
              now carry the SAME two-line Option B block, and a change to one
              without the other is the drift this comment exists to prevent. */}
          <div className="shrink-0 text-right leading-tight">
            <div className="text-[11px] text-muted-foreground tabular-nums">
              ✦ {c.recent_score.toLocaleString()} <span className="text-muted-foreground/50">30d</span>
            </div>
            <div className="text-[10px] text-muted-foreground/50 tabular-nums">
              Lifetime {c.contributor_score.toLocaleString()}
            </div>
          </div>
        </ProfileLink>
      ))}
    </div>
  );
};

export default SidebarTopContributors;
