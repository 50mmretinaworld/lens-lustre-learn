/**
 * "Share my honour" — ONLY on a Verified member's OWN profile (Premium Members
 * Part 5). The caller passes isOwner; this checks the honour (a real
 * user_badges 'verified' row — the brand account's injected tick does not count)
 * and draws nothing otherwise. The image maker loads only on the first tap.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import VerifiedBadge from "@/components/VerifiedBadge";
import { useVerifiedHonour } from "@/hooks/profile/usePremiumHonour";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ShareHonourSheet = lazy(() => import("@/components/premium/ShareHonourSheet"));

export const SHARE_HONOUR_TEXT = "Share my honour";

interface Props {
  userId: string;
  name: string;
  handle: string | null;
  isOwner: boolean;
  className?: string;
}

const ShareHonourButton = ({ userId, name, handle, isOwner, className = "" }: Props) => {
  const honour = useVerifiedHonour(userId, isOwner);
  const [open, setOpen] = useState(false);
  // Stable: the sheet draws the image in an effect keyed on it.
  const close = useCallback(() => setOpen(false), []);
  // The honour e-mail's button opens the member's profile with ?share=honour: the sheet opens by itself, once
  // (Owner bug list 28 Nov, item 6). The mark is taken off the address so a refresh does not open it again.
  const fromEmail = isOwner && !!honour.data;
  useEffect(() => {
    if (!fromEmail) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("share") !== "honour") return;
    url.searchParams.delete("share");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    setOpen(true);
  }, [fromEmail]);
  if (!isOwner || !honour.data) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="share-honour"
        // Tick blue tint as inline style: no new CSS in the shared stylesheet (P13 initial budget).
        style={{ borderColor: "rgba(29,155,240,0.4)", background: "rgba(29,155,240,0.1)" }}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 px-4 text-[13px] font-semibold text-foreground", className)}
      >
        <VerifiedBadge className="h-4 w-4" aria-hidden />
        {SHARE_HONOUR_TEXT}
      </button>
      {open && (
        <Suspense fallback={null}>
          <ShareHonourSheet userId={userId} name={name} handle={handle} onClose={close} />
        </Suspense>
      )}
    </>
  );
};

export default ShareHonourButton;
