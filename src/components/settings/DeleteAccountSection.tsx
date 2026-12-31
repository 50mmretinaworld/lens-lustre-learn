import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AlertTriangle, Trash2, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { toast } from "@/hooks/core/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { declareSignOut } from "@/lib/sessionLossRecorder";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";

/**
 * Self-serve permanent account deletion. Any signed-in user can irreversibly
 * delete their own account and ALL associated data (profile, posts, photos,
 * competition entries, comments, stories, wallet, etc.). Calls the
 * `delete-my-account` edge function, which only ever acts on the caller's own id.
 */
const CONFIRM_WORD = "DELETE";

/** Photos this member sells in the Marketplace: never sold ones are deleted, sold ones are kept for their buyers (SQL 20261230_8380). */
interface MarketPhotos { sold: number; unsold: number }

const photosWord = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

const DeleteAccountSection = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const anchorRef = useRef<HTMLDivElement>(null);
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [loading, setLoading] = useState(false);
  const [market, setMarket] = useState<MarketPhotos | null>(null);
  useEffect(() => {
    if (!open) return;
    let on = true;
    void (supabase as unknown as SupabaseClient).rpc("mp_my_leave_counts").then(({ data, error }) => {
      const d = data as Partial<MarketPhotos> | null;
      if (on && !error && d) setMarket({ sold: Number(d.sold ?? 0), unsold: Number(d.unsold ?? 0) });
    }, () => undefined);
    return () => { on = false; };
  }, [open]);

  // The account menu links here (#delete-account): scroll the section into view.
  useEffect(() => {
    if (location.hash === "#delete-account") {
      const id = window.setTimeout(() => anchorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
      return () => window.clearTimeout(id);
    }
  }, [location.hash]);

  const canConfirm = confirmText.trim().toUpperCase() === CONFIRM_WORD && !loading;

  const handleDelete = async () => {
    if (!canConfirm) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("delete-my-account");
      const errMsg = error?.message || (data as { error?: string } | null)?.error;
      if (errMsg) {
        toast({ title: "Could not delete account", description: errMsg, variant: "destructive" });
        setLoading(false);
        return;
      }
      // Since 2026-11-15 a member's request is reviewed by an admin first (A2/A3):
      // nothing is deleted yet, so say exactly that.
      toast({ title: "Deletion requested", description: "Your account is under review · support@50mmretina.com" });
      // Clear the session locally and leave the app.
      // Declared BEFORE the sign-out: this session is ending because the
      // member deleted their own account, not because anything broke.
      declareSignOut("delete_account", "DeleteAccountSection");
      try { await signOut(); } catch { /* session already gone with the user row */ }
      navigate("/", { replace: true });
    } catch (e) {
      toast({ title: "Could not delete account", description: (e as Error).message, variant: "destructive" });
      setLoading(false);
    }
  };

  return (
    <div ref={anchorRef} id="delete-account" className="rounded-xl border border-destructive/40 bg-card p-4">
      <span
        className="text-[15px] font-semibold text-destructive block mb-3 flex items-center gap-1.5"
      >
        <AlertTriangle className="h-3 w-3" /> Delete Account
      </span>

      <p className="text-xs text-muted-foreground leading-relaxed mb-1" style={{ fontFamily: "var(--font-body)" }}>
        {isNativeIOSApp()
          ? "Permanently delete your account. Deletion removes your profile, photos, posts, comments, competition entries and certificates."
          : <>Permanently delete your account and everything in it — your profile, photos, posts,
        stories, comments, competition entries, and wallet.</>}
      </p>
      <p className="text-[11px] text-destructive/80 leading-relaxed mb-4" style={{ fontFamily: "var(--font-body)" }}>
        {isNativeIOSApp()
          ? "This cannot be undone."
          : <>This cannot be undone. If you have an active wallet balance or an in-progress competition,
        withdraw or resolve it first — deletion forfeits it.</>}
      </p>

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => { setConfirmText(""); setOpen(true); }}
        className="border-destructive/50 text-destructive hover:bg-destructive hover:text-destructive-foreground"
      >
        <Trash2 /> Delete My Account
      </Button>

      <Dialog open={open} onOpenChange={(v) => { if (!loading) setOpen(v); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive" style={{ fontFamily: "var(--font-heading)" }}>
              <AlertTriangle className="h-4 w-4" /> Delete account permanently?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1" style={{ fontFamily: "var(--font-body)" }}>
              This will <strong>permanently erase</strong> your profile, all your photos and posts,
              stories, comments, likes, competition entries{isNativeIOSApp() ? " and certificates" : ", certificates and wallet"}. It cannot be
              undone and support cannot recover it.
            </DialogDescription>
          </DialogHeader>

          {/* The iPhone app has no shop: only the one fact that matters there, what is kept after deletion. */}
          {isNativeIOSApp() && market && market.sold > 0 && (
            <p className="rounded-lg border border-border p-3 text-sm leading-relaxed" data-market-photos="">
              {photosWord(market.sold)} you sold on our website {market.sold === 1 ? "is" : "are"} kept, only for the people who bought {market.sold === 1 ? "it" : "them"}.
            </p>
          )}
          {!isNativeIOSApp() && market && market.sold + market.unsold > 0 && (
            <div className="rounded-lg border border-border p-3 text-sm leading-relaxed" data-market-photos="">
              <p className="font-semibold">You have {photosWord(market.sold + market.unsold)} in the Marketplace.</p>
              {market.unsold > 0 && <p>{market.unsold} {market.unsold === 1 ? "was never sold. It" : "were never sold. They"} will be deleted.</p>}
              {market.sold > 0 && <p>{market.sold} {market.sold === 1 ? "was sold. It leaves" : "were sold. They leave"} the shop, and we keep {market.sold === 1 ? "it only for the person who bought it" : "them only for the people who bought them"}.</p>}
            </div>
          )}

          <div className="py-1">
            <label
              className="block text-xs font-medium text-muted-foreground mb-1.5"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              Type <span className="text-destructive font-semibold">{CONFIRM_WORD}</span> to confirm
            </label>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={CONFIRM_WORD}
              autoFocus
              disabled={loading}
              className="bg-transparent text-sm"
              aria-label="Type DELETE to confirm account deletion"
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={loading}
              className="h-9"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              Go back
            </Button>
            <Button
              onClick={handleDelete}
              disabled={!canConfirm}
              className="h-9 bg-destructive text-destructive-foreground hover:bg-destructive/90"
              style={{ fontFamily: "var(--font-heading)" }}
            >
              {loading ? <Loader2 className="h-3 w-3 mr-1.5 animate-spin" /> : <Trash2 className="h-3 w-3 mr-1.5" />}
              {loading ? "Deleting…" : "Delete my account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default DeleteAccountSection;
