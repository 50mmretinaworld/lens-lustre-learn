/**
 * Photo Marketplace — the header of a photographer's page (work 40; drawing "Shop: Photographer and collection pages"): their
 * picture, name, place, the about text the shop shows, how many photos are on sale, and Follow, Message and Profile.
 *
 * Follow and Message are the site's own (useFriendFollow, the messaging switch and "may reach this member"), with the
 * same rules as the member profile: Message shows only where the site allows it. A guest is sent to sign in and comes
 * back here. An admin can change or hide the about text the shop shows (work 79, SQL 8320).
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Heart, MessageCircle, Pencil, UserRound } from "lucide-react";
import MemberName from "@/components/MemberName";
import PresenceAvatar from "@/components/PresenceAvatar";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { MP_THEME } from "@/components/marketplace/ShopParts";
import { SignInLink } from "@/components/marketplace/SignIn";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { useCanReachMember } from "@/hooks/messages/useCanReachMember";
import { useMessagingAllowed } from "@/hooks/messages/useMessagingAllowed";
import { useFriendFollow } from "@/hooks/social/useFriendFollow";
import { marketErrorText } from "@/lib/marketplace/api";
import { setShopAbout, type ShopSeller } from "@/lib/marketplace/shop";
import { memberPath } from "@/lib/urlHelpers";
import { cn } from "@/lib/utils";
import "@/styles/mp-K.css";

/** "Udaipur. Streets and festivals of Rajasthan. 3 photos on sale." */
export function sellerLine(s: Pick<ShopSeller, "place" | "bio" | "photo_count">): string {
  const n = s.photo_count === 1 ? "1 photo on sale." : `${s.photo_count.toLocaleString("en-IN")} photos on sale.`;
  return [s.place, s.bio].map((x) => (x ?? "").trim()).filter(Boolean).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).concat(n).join(" ");
}

export function SellerHead({ s }: { s: ShopSeller }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const ff = useFriendFollow(s.seller_id);
  // both are asked every time (no hook after a condition); the button needs both, like on the member profile
  const allowed = useMessagingAllowed();
  const reach = useCanReachMember(s.seller_id);
  const canMessage = allowed && reach && (ff.isFollowing || ff.friendStatus === "accepted" || ff.isTargetAdmin);
  const own = !!user && user.id === s.seller_id;
  const profile = memberPath(s.seller_handle);
  const [edit, setEdit] = useState(false);
  return (
    <header className="mps mpk-head" aria-labelledby="mpk-name">
      <PresenceAvatar src={s.seller_avatar} name={s.seller_name} userId={s.seller_id} size={72} showDot={false} showRing={false} />
      <div className="gr">
        <h1 id="mpk-name"><MemberName userId={s.seller_id} name={s.seller_name} /></h1>
        <p>{sellerLine(s)}
          {isAdmin.isAdmin && <button type="button" className="ed" onClick={() => setEdit(true)}><Pencil size={14} aria-hidden />Change the about text</button>}
        </p>
      </div>
      <div className="acts">
        {!own && (user
          ? <button type="button" className={cn("kb", !ff.isFollowing && "go")} disabled={ff.loading} aria-pressed={ff.isFollowing} onClick={() => ff.toggleFollow()}>
              <Heart size={16} className={ff.isFollowing ? "fill-current" : undefined} aria-hidden />{ff.isFollowing ? "Following" : "Follow"}</button>
          : <SignInLink className="kb go"><Heart size={16} aria-hidden />Follow</SignInLink>)}
        {!own && (user
          ? canMessage && <button type="button" className="kb" onClick={() => navigate(`/messages/with/${s.seller_id}`)}><MessageCircle size={16} aria-hidden />Message</button>
          : <SignInLink className="kb"><MessageCircle size={16} aria-hidden />Message</SignInLink>)}
        {profile && <Link to={profile} className="kb"><UserRound size={16} aria-hidden />Profile</Link>}
      </div>
      {edit && <AboutDialog s={s} onClose={() => setEdit(false)} />}
    </header>
  );
}

/** Admin only: the about text the shop shows for this photographer (the cards on the front page and this header). */
function AboutDialog({ s, onClose }: { s: ShopSeller; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(s.bio ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (v: string | null) => {
    setBusy(true); setErr(null);
    try {
      await setShopAbout(s.seller_id, v);
      await qc.invalidateQueries({ queryKey: ["marketplace"] });
      onClose();
    } catch (e) { setErr(marketErrorText(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className={cn(MP_THEME, "max-w-md")}>
        <DialogHeader>
          <DialogTitle>About text in the shop</DialogTitle>
          <DialogDescription>Shown on the photographer's card and at the top of this page. Their own profile is not changed.</DialogDescription>
        </DialogHeader>
        <textarea className="mpk-area" aria-label="About text in the shop" rows={4} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="text-xs text-muted-foreground">{text.length} of 300 letters</p>
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => void save("")}>Hide the text</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void save(null)}>Use the profile text</Button>
          </div>
          <Button disabled={busy || !text.trim()} onClick={() => void save(text)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
