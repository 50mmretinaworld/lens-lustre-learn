/**
 * Photo Marketplace — "love" on a photo (Owner, 28 Dec 2026): a heart button. The real count is not shown to visitors (Owner's
 * order); it is in Admin → Marketplace → Photos. `score` is the popularity score our team gives, in the words an admin sets there.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useShop } from "@/components/marketplace/ShopFrame";
import { useAuth } from "@/hooks/core/useAuth";
import { rememberReturnPath } from "@/lib/marketplace/returnTo";
import { figureText, setLove } from "@/lib/marketplace/shop";
import { cn } from "@/lib/utils";

export function LoveButton({ id, loved, score = null, big = false }: { id: string; loved: boolean; score?: number | null; big?: boolean }) {
  const { user } = useAuth();
  const { figureWords } = useShop();
  const navigate = useNavigate();
  const [on, setOn] = useState(loved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOn(loved), [loved]);

  const press = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) { rememberReturnPath(window.location.pathname + window.location.search); navigate("/login"); return; }
    if (busy) return;
    const was = on;
    setBusy(true);
    setOn(!was);
    try { setOn((await setLove(id, !was)).loved); } catch { setOn(was); } finally { setBusy(false); }
  };
  const said = score === null ? "" : figureText(figureWords, "love", score);
  const words = `${on ? "Remove your love" : "Love this photo"}${said && `. ${said}`}`;

  return (
    <Button type="button" variant="ghost" aria-pressed={on} aria-label={words} onClick={(e) => void press(e)} data-mp-love=""
      className={cn("gap-1.5 rounded-full font-semibold tabular-nums",
        big ? "-ml-1 h-11 px-1 text-sm" : "mp-pill tap-44 h-8 px-2.5 text-xs hover:bg-black/70 hover:text-white")}>
      <Heart className={cn(big ? "h-[17px] w-[17px]" : "h-3.5 w-3.5", on && "fill-red-500 text-red-500")} aria-hidden />
      {said && <span>{said}</span>}
    </Button>
  );
}
