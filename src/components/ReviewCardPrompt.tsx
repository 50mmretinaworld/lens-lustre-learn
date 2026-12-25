/**
 * "SHARE YOUR EXPERIENCE" — the review card (Owner 8 Dec 2026, "Yes, build card first").
 *
 * In the Android / iPhone app, a member the Admin switch lets in (Admin → Feed → App Review, `review_card`,
 * 20261208_7900) sees this card once, 2 days after first opening the app (rules: src/lib/review/reviewCard.ts).
 * "Write a review" opens Google Play's / Apple's own review box inside the app (src/lib/native/appReview.ts).
 * If Google hides its box (its quota, or the member already rated the app) the Play Store page opens instead (Owner 24 Dec).
 * Every member let in is asked the same way — never "happy members only" (Google's policy).
 *
 * The website never shows it, EXCEPT the preview `?review-card=preview` (still only for a member the switch lets in):
 * it shows the card at once, writes nothing, and its button opens the store page for this device. Used for the
 * Owner's screenshots before any app build.
 */
import { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import { useAuth } from "@/hooks/core/useAuth";
import { useFeatureAllowed } from "@/hooks/core/useFeatureAllowed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { APP_STORE_URL, storeUrlForThisDevice } from "@/lib/native/appLinks";
import { openReview, reviewPlatform, reviewStoreName, type ReviewPlatform } from "@/lib/native/appReview";
import { SHOW_DELAY_MS, checkDue, recordChoice, reviewCardPreview } from "@/lib/review/reviewCard";

const isPreview = () => reviewCardPreview();

/** In the app: its own platform. In the web preview: the store this device would open. */
const platformForWording = (): ReviewPlatform =>
  reviewPlatform() ?? (storeUrlForThisDevice() === APP_STORE_URL ? "ios" : "android");

export default function ReviewCardPrompt() {
  const { user } = useAuth();
  const uid = user?.id;
  const allowed = useFeatureAllowed("review_card");
  const [open, setOpen] = useState(false);
  const [preview] = useState(isPreview);

  useEffect(() => {
    if (!uid || !allowed) return;
    if (!preview && (!reviewPlatform() || !checkDue(localStorage, uid, Date.now()))) return;
    const t = setTimeout(() => setOpen(true), preview ? 500 : SHOW_DELAY_MS);
    return () => clearTimeout(t);
  }, [uid, allowed, preview]);

  const notNow = useCallback(() => {
    setOpen(false);
    if (uid && !preview) recordChoice(localStorage, uid, "not-now", Date.now());
  }, [uid, preview]);

  const writeReview = useCallback(() => {
    setOpen(false);
    if (preview) {
      window.open(storeUrlForThisDevice(), "_blank", "noopener");
      return;
    }
    if (uid) recordChoice(localStorage, uid, "review", Date.now());
    void openReview();
  }, [uid, preview]);

  if (!open) return null;
  const store = reviewStoreName(platformForWording());
  return (
    <Dialog open onOpenChange={(o) => { if (!o) notNow(); }}>
      {/* No button is focused on open: a ring on "Not now" read as the suggested answer (staging check 8 Dec). */}
      <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader className="items-center text-center sm:text-center">
          {/* Owner 9 Dec: five filled yellow stars, no line of text under the title (kept for screen readers only). */}
          <span className="mb-2 flex items-center justify-center gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <Star key={i} className="h-8 w-8 fill-yellow-400 text-yellow-400" strokeWidth={1.5} />
            ))}
          </span>
          <DialogTitle>Share your experience</DialogTitle>
          <DialogDescription className="sr-only">A review on {store} helps other photographers find 50mm Retina World.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0 sm:justify-center">
          <Button variant="outline" onClick={notNow}>Not now</Button>
          <Button onClick={writeReview}>Write a review</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
