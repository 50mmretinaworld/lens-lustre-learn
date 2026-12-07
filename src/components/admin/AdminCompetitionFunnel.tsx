import { useState, useEffect } from "react";
import { BarChart3, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { startVisibilityInterval } from "@/lib/timers/visibilityInterval";

interface Props {
  competitionId: string;
}

const STAGES = [
  { key: "submitted", label: "Submitted", color: "bg-muted-foreground" },
  { key: "approved", label: "Approved", color: "bg-primary/60" },
  { key: "round1_qualified", label: "Round 1", color: "bg-primary/70" },
  { key: "round2_qualified", label: "Round 2", color: "bg-primary/80" },
  { key: "finalist", label: "Finalist", color: "bg-primary/90" },
  { key: "winner", label: "Winner", color: "bg-primary" },
  { key: "rejected", label: "Rejected", color: "bg-destructive/60" },
];

const AdminCompetitionFunnel = ({ competitionId }: Props) => {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetch = async () => {
      const { data } = await supabase
        .from("competition_entries")
        .select("status")
        .eq("competition_id", competitionId);

      if (data) {
        const c: Record<string, number> = {};
        data.forEach((e) => {
          c[e.status] = (c[e.status] || 0) + 1;
        });
        setCounts(c);
        setTotal(data.length);
      }
      setLoading(false);
    };
    fetch();

    // Live updates: entry statuses change while judging progresses
    // (competition_entries is in the supabase_realtime publication).
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase
      .channel(`admin-funnel-${competitionId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "competition_entries", filter: `competition_id=eq.${competitionId}` },
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(fetch, 800);
        }
      )
      .subscribe();

    // Polling backup (30s): keeps the funnel moving when the realtime
    // websocket cannot connect.
    //
    // P10: through startVisibilityInterval, so the backup poll stops while the
    // tab is hidden. An admin with this page parked in a background tab was
    // issuing a query every 30s forever for a funnel nobody was reading.
    const stopPoll = startVisibilityInterval(fetch, 30_000);

    return () => {
      if (timer) clearTimeout(timer);
      stopPoll();
      supabase.removeChannel(channel);
    };
  }, [competitionId]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-4 text-muted-foreground text-xs">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading funnel…
      </div>
    );
  }

  const maxCount = Math.max(...STAGES.map((s) => counts[s.key] || 0), 1);

  return (
    <div className="border border-border overflow-hidden">
      <div className="px-4 py-3 bg-muted/20 border-b border-border flex items-center gap-2">
        <BarChart3 className="h-3.5 w-3.5 text-primary" />
        <span className="text-[11px] text-muted-foreground font-semibold">
          Entry Funnel ({total} total)
        </span>
      </div>
      <div className="p-4 space-y-2">
        {STAGES.map((stage) => {
          const count = counts[stage.key] || 0;
          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
          const barWidth = maxCount > 0 ? Math.max(2, (count / maxCount) * 100) : 0;
          return (
            <div key={stage.key} className="flex items-center gap-3">
              <span className="text-[10px] text-muted-foreground w-16 shrink-0 text-right">
                {stage.label}
              </span>
              <div className="flex-1 h-5 bg-muted/20 rounded-md overflow-hidden relative">
                <div
                  className={`h-full ${stage.color} rounded-md transition-all`}
                  style={{ width: `${barWidth}%` }}
                />
                {count > 0 && (
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-bold text-foreground">
                    {count} ({pct}%)
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default AdminCompetitionFunnel;
