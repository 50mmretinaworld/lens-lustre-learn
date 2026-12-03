/**
 * Friend requests still waiting for MY answer, for the notification rows ("X sent you a friend request").
 *
 * Owner 3 Dec 2026: answer a request like Meta — Confirm / Reject on the notification row itself
 * (<FriendRequestButtons>), not in a separate ✓ / ✕ box. ONE batched read for the whole list:
 * requester id → friendship id, only for requests that are still pending (an answered request shows no buttons).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { useAcceptFriendRequest, useRemoveFriendship } from "@/hooks/social/useFriendshipMutations";

const KEY = "friend-requests-pending";

export function usePendingFriendRequests(requesterIds: string[]) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const accept = useAcceptFriendRequest();
  const remove = useRemoveFriendship();
  const [busy, setBusy] = useState<string | null>(null);
  const ids = [...new Set(requesterIds.filter(Boolean))].sort();

  const { data } = useQuery({
    queryKey: [KEY, user?.id, ids.join(",")],
    enabled: !!user && ids.length > 0,
    staleTime: 30_000,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from("friendships")
        .select("id, requester_id")
        .eq("addressee_id", user!.id)
        .eq("status", "pending")
        .in("requester_id", ids);
      if (error) throw error;
      return new Map((rows ?? []).map((r: { id: string; requester_id: string }) => [r.requester_id, r.id]));
    },
  });
  const pending = data ?? new Map<string, string>();

  /** Confirm or Reject the request from this member; the row's buttons go away once answered. */
  const answerFriendRequest = async (requesterId: string, decision: "confirm" | "reject") => {
    const friendshipId = pending.get(requesterId);
    if (!friendshipId || busy) return;
    setBusy(requesterId);
    try {
      if (decision === "confirm") await accept.mutateAsync({ friendshipId, targetUserId: requesterId });
      else await remove.mutateAsync(friendshipId);
    } catch { /* the mutation hooks show their own error */ }
    setBusy(null);
    void qc.invalidateQueries({ queryKey: [KEY] });
  };

  return { pending, answerFriendRequest, busy };
}
