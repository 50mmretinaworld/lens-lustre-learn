/**
 * People You May Know — the ONE list the web sidebar and the app's feed row read
 * (Owner 11 Dec 2026: new names on every refresh, web and app).
 *
 * No fetch of its own on mount: the list arrives with dashboard-init
 * (`preSeedCaches` puts it under `peopleSuggestionsKey`), and only a refresh
 * (`refreshPeopleSuggestions`, called by the feed's pull-to-refresh) replaces it.
 * `useRememberShownSuggestions` records who the member actually saw, so the
 * next refresh deals other people (src/lib/social/suggestionRotation.ts).
 */
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/core/useAuth";
import type { SidebarData } from "@/hooks/core/useDashboardInit";
import {
  fetchFreshSuggestions,
  peopleSuggestionsKey,
  rememberShownSuggestions,
  type PeopleSuggestions,
  type SuggestedPerson,
} from "@/lib/social/suggestionRotation";

const EMPTY: SuggestedPerson[] = [];

export function usePeopleSuggestions(sidebarData: SidebarData | null | undefined): PeopleSuggestions {
  const { user } = useAuth();
  const uid = user?.id ?? "no-user";
  const { data } = useQuery({
    queryKey: peopleSuggestionsKey(uid),
    queryFn: () => fetchFreshSuggestions(uid),
    // Never fetched by mounting: dashboard-init seeds it, a refresh replaces it.
    enabled: false,
    staleTime: Infinity,
  });
  const fallback = (sidebarData?.suggestions ?? EMPTY) as SuggestedPerson[];
  return useMemo<PeopleSuggestions>(
    () => data ?? { seed: "", people: fallback },
    [data, fallback],
  );
}

/** Record the people on screen from the list dealt with `seed` (once per change). */
export function useRememberShownSuggestions(seed: string, ids: string[]): void {
  const { user } = useAuth();
  const uid = user?.id;
  const key = ids.join(",");
  useEffect(() => {
    if (!uid || !key) return;
    rememberShownSuggestions(uid, seed, key.split(","));
  }, [uid, seed, key]);
}
