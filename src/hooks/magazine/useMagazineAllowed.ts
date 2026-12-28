/**
 * MAY THIS VISITOR SEE THE MAGAZINE? — the `magazine` switch (Off / Selected / Everyone), admins always.
 *
 * The database decides (20261201_7400 `magazine_open()`: Everyone incl. signed-out visitors and Google, Selected
 * and on the list, or an admin); its read rules hide every issue otherwise, so this answer only decides whether
 * the menu entry and the pages are SHOWN.
 *
 * This file is in the first download (the menu uses it), so it stays tiny:
 *  · signed-in members read the ONE all-switches answer they already have (useFeatureAllowed, no new request);
 *    admins are allowed by their role, as the database allows them;
 *  · signed-out visitors ask `magazine_open()` once (cached 10 minutes) — the all-switches answer is members-only.
 * The Magazine pages themselves ask `magazine_open()` (exactly the database's rule, with a loading state).
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { useFeatureAllowed } from "@/hooks/core/useFeatureAllowed";

type Rpc = (fn: string) => Promise<{ data: unknown; error: unknown }>;

/** True only on a clear yes; a lane without the function or any error = not allowed. */
export async function fetchMagazineOpen(): Promise<boolean> {
  try {
    const { data, error } = await (supabase.rpc as unknown as Rpc)("magazine_open");
    return !error && data === true;
  } catch {
    return false;
  }
}

/** The database's own answer for this visitor (pages use it; `enabled` lets the menu skip it for members). */
export function useMagazineOpen(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["magazine_open", user?.id ?? null] as const,
    queryFn: fetchMagazineOpen,
    enabled,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Show the "Magazine" menu entry? */
export function useMagazineMenuAllowed(): boolean {
  const { user, loading } = useAuth();
  const { isAdmin } = useIsAdmin();
  const member = useFeatureAllowed("magazine");
  const visitor = useMagazineOpen(!loading && !user);   // not while the sign-in is still being read
  return user ? isAdmin || member : visitor.data === true;
}
