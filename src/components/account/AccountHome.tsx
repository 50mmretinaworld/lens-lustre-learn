/**
 * "Your account" home — replaces the Dashboard tab menu (Overview · My Submissions · Social · Settings).
 * Owner 30 Nov 2026: "think fully modern … meaningful … very user friendly"; chose the Google hub style
 * (like myaccount.google.com): a search box, then cards that each say what to do next and open one clean page.
 *
 * Every status line is built from data the page already has; nothing here invents a number.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Award, ChevronRight, Lock, Search, SlidersHorizontal, Trophy, User, Users, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type AccountCard = {
  key: string;
  icon: LucideIcon;
  title: string;
  status: ReactNode;
  /** Status asks for action (friend requests waiting, profile to finish …): shown in the accent colour. */
  attention?: boolean;
  to: string;
  action: string;
  /** Extra links at the bottom (e.g. Wallet + Certificates). */
  links?: { label: string; to: string }[];
};

export type SearchItem = { label: string; hint: string; to: string; words?: string };

export const ACCOUNT_ICONS = { Personal: User, Entries: Trophy, People: Users, Privacy: Lock, Preferences: SlidersHorizontal, Wallet, Certificates: Award };

export function AccountSearch({ items }: { items: SearchItem[] }) {
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return items.filter((i) => `${i.label} ${i.hint} ${i.words ?? ""}`.toLowerCase().includes(s)).slice(0, 6);
  }, [q, items]);
  return (
    <div className="relative mx-auto w-full max-w-xl">
      <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        id="account-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) navigate(hits[0].to); }}
        placeholder="Search settings"
        aria-label="Search settings"
        className="h-11 w-full rounded-xl border border-border bg-card pl-10 pr-4 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-primary/30"
      />
      {q.trim() && (
        <div className="absolute left-0 right-0 top-12 z-30 overflow-hidden rounded-xl border border-border bg-card shadow-lg">
          {hits.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">No setting called “{q.trim()}”.</p>
          ) : (
            hits.map((h) => (
              <Link key={h.label + h.to} to={h.to} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-foreground">{h.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{h.hint}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function AccountCards({ cards }: { cards: AccountCard[] }) {
  return (
    <>
    {/* Phone: one compact list (icon · title · status · chevron), like Google's app. */}
    <div className="overflow-hidden rounded-xl border border-border bg-card divide-y divide-border sm:hidden">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <Link key={c.key} to={c.to} className="flex items-center gap-3 px-4 py-3 active:bg-muted/40">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-foreground">{c.title}</span>
              <span className={cn("block truncate text-sm", c.attention ? "font-medium text-primary" : "text-muted-foreground")}>{c.status}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Link>
        );
      })}
    </div>
    {/* Computer / tablet: cards with one action each. */}
    <div className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((c) => {
        const Icon = c.icon;
        const body = (
          <>
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <span className="mt-3 block text-[15px] font-semibold text-foreground">{c.title}</span>
            <span className={cn("mt-0.5 block text-sm leading-snug", c.attention ? "font-medium text-primary" : "text-muted-foreground")}>{c.status}</span>
          </>
        );
        return (
          <div key={c.key} className="flex flex-col rounded-xl border border-border bg-card transition-colors hover:border-primary/40">
            <Link to={c.to} className="block flex-1 p-4">{body}</Link>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-2.5 text-sm">
              {(c.links ?? [{ label: c.action, to: c.to }]).map((l) => (
                <Link key={l.to} to={l.to} className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                  {l.label}<ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
    </>
  );
}
