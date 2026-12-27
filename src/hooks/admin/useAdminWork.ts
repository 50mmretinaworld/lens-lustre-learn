/**
 * What waits for the admin, once for the whole site: the menu numbers, the admin front page and the phone menu
 * read this one answer. It moves by itself when an alert or a ticket arrives (realtime), and once a minute anyway.
 */
import { useEffect, useId } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { deskCall, type WorkItem } from "@/lib/admin/workDesk";

export const ADMIN_WORK_KEY = ["admin-work"] as const;

export function useAdminWork(enabled = true) {
  const qc = useQueryClient();
  const id = useId();
  const query = useQuery({
    queryKey: ADMIN_WORK_KEY,
    queryFn: () => deskCall<WorkItem[]>("admin_work_counts"),
    enabled,
    staleTime: 15_000,
    // P10: 60 s, one small count for admins only, behind the realtime channel below. Withdrawals, sellers and entries
    // have no channel of their own, so this is how their numbers arrive.
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (!enabled) return;
    const again = () => { void qc.invalidateQueries({ queryKey: ADMIN_WORK_KEY }); };
    const channel = supabase
      .channel(`admin-work-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "admin_notifications" }, again)
      .on("postgres_changes", { event: "*", schema: "public", table: "support_tickets" }, again)
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [enabled, id, qc]);
  return { items: query.data ?? [], loading: query.isLoading, error: query.error as Error | null, refetch: query.refetch };
}
