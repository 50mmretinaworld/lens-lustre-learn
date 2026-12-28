/**
 * Photo Marketplace — "love" on a photo (Owner, 28 Dec 2026): a heart and how many members love it. Names are never
 * shown. One love per member; the count is always the number of members who pressed it.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/core/useAuth";
import { rememberReturnPath } from "@/lib/marketplace/returnTo";
import { setLove, shortCount } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

export function LoveButton({ id, loves, loved, big = false }: { id: string; loves: number; loved: boolean; big?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [s, setS] = useState({ on: loved, n: loves });
  const [busy, setBusy] = useState(false);
  useEffect(() => setS({ on: loved, n: loves }), [loved, loves]);

  const press = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) { rememberReturnPath(window.location.pathname + window.location.search); navigate("/login"); return; }
    if (busy) return;
    const was = s, on = !s.on;
    setBusy(true);
    setS({ on, n: Math.max(0, s.n + (on ? 1 : -1)) });
    try { const r = await setLove(id, on); setS({ on: r.loved, n: r.loves }); } catch { setS(was); } finally { setBusy(false); }
  };
  const words = `${s.on ? "Remove your love" : "Love this photo"}, ${s.n === 1 ? "1 member loves it" : `${s.n} members love it`}`;

  return (
    <Button type="button" variant="ghost" aria-pressed={s.on} aria-label={words} onClick={(e) => void press(e)} data-mp-love=""
      className={cn("gap-1.5 rounded-full font-semibold tabular-nums",
        big ? "h-11 border border-border bg-card px-4 text-sm" : "mp-pill tap-44 h-8 px-2.5 text-xs hover:bg-black/70 hover:text-white")}>
      <Heart className={cn(big ? "h-[18px] w-[18px]" : "h-3.5 w-3.5", s.on && "fill-red-500 text-red-500")} aria-hidden />
      {(s.n > 0 || big) && shortCount(s.n)}
    </Button>
  );
}
