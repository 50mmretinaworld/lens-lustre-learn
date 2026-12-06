import AutoBadge from "@/components/AutoBadge";
import { memo, useCallback, useEffect, useState } from "react";
import { SITE_ORIGIN } from "@/lib/publicUrl";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, ChevronRight, Heart, AlertTriangle, Copy } from "lucide-react";
import ImageEngagement from "@/components/ImageEngagement";
import { Button } from "@/components/ui/button";
import PhaseWatermark from "@/components/competition/PhaseWatermark";
import ZoomableImage from "@/components/media/ZoomableImage";
import { toast } from "@/hooks/core/use-toast";
import { buildCompetitionPhotoUrl, type CompetitionVotingPhoto } from "@/lib/competitionVotingPhotos";
import ProfileLink from "@/components/ProfileLink";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";

interface CompetitionLightboxProps {
  images: CompetitionVotingPhoto[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onVote: (entryId: string, hasVoted: boolean, photoIndex: number) => void;
  competitionPhase: string;
  /** Step 20: active judging round when phase==="judging". Optional. */
  competitionCurrentRound?: string | null;
}

const CompetitionLightbox = memo(({
  images,
  currentIndex,
  isOpen,
  onClose,
  onPrev,
  onNext,
  onVote,
  competitionPhase,
  competitionCurrentRound,
}: CompetitionLightboxProps) => {
  const current = images[currentIndex];
  const [showUnvoteWarning, setShowUnvoteWarning] = useState(false);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") onPrev();
      if (e.key === "ArrowRight") onNext();
    },
    [onClose, onPrev, onNext],
  );

  useEffect(() => {
    if (!isOpen) return;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, handleKeyDown]);

  const handleVoteClick = () => {
    if (!current) return;
    if (current.userVoted) {
      setShowUnvoteWarning(true);
    } else {
      onVote(current.entryId, false, current.photoIndex);
    }
  };

  const confirmUnvote = () => {
    if (!current) return;
    onVote(current.entryId, true, current.photoIndex);
    setShowUnvoteWarning(false);
  };

  // Reset warning when navigating
  useEffect(() => {
    setShowUnvoteWarning(false);
  }, [currentIndex]);

  const lightboxContent = (
    <AnimatePresence>
      {isOpen && current && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="fixed inset-0 z-[100] bg-background backdrop-blur-md"
          onClick={onClose}
          /*
           * ═══════════════════════════════════════════════════════════════════
           * F-107 — THIS IS A MODAL. IT NEVER SAID SO.
           *
           * The root was a bare motion.div: fixed inset-0 z-[100], portalled to
           * document.body, with NO role, NO aria-modal and NO accessible name.
           * ImageCropModal, AppUpdatePrompt, NotificationBell, CategoryStrip and
           * CinemaFullView all declare role="dialog". This was the odd one out,
           * not the house style.
           *
           * WHAT IT COSTS THE OWNER, who is blind and works from a phone with a
           * screen reader: a fixed overlay with no role and no aria-modal DOES
           * NOT EXIST AS A MODAL to assistive technology. Nothing announces that
           * anything opened, focus is not constrained to it, and the feed
           * underneath stays in the accessibility tree because nothing tells the
           * reader to ignore it. He can open a competition photo to vote and be
           * reading the page BEHIND the picture without knowing it. Invisible to
           * sighted testing, which is exactly why it survived.
           *
           * aria-modal="true" is the attribute that tells assistive technology
           * to ignore everything outside this subtree. Escape is already handled
           * and the portal is already correct — the wiring was nearly all here;
           * only the semantics were missing.
           *
           * ⚠ AND IT IS WHY THE UI GATE REPORTED CONTROLS BEHIND THIS OVERLAY AS
           * UNREACHABLE. capture.mjs's Exception 3 excuses the page behind an
           * open modal — but it finds modals via dialogOf(), which looks for
           * role="dialog". With no role, dialogOf() returned null for both the
           * control and the thing painting it, openDialogs was empty, and the
           * exception could not apply. The gate was not missing a case: it was
           * accurately reporting that a page was covered by something not
           * declared to be a modal. Declaring it fixes the DEFECT, and the
           * exception then applies on its own terms with no line weakened.
           *
           * Deliberately NOT widened tonight: no focus-trap rewrite, no
           * aria-hidden on the app root. aria-modal is enough and is the
           * attribute for the job.
           * ═══════════════════════════════════════════════════════════════════
           */
          role="dialog"
          aria-modal="true"
          aria-label={`${current.entryTitle || "Photograph"} — full size`}
        >
          {/* Close */}
          <button
            onClick={onClose}
            className="absolute top-5 right-5 z-20 w-10 h-10 tap-44 rounded-full bg-muted/60 hover:bg-muted flex items-center justify-center text-foreground transition-colors"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Counter */}
          <div className="absolute top-5 left-5 z-20">
            <span
              className="text-[10px] text-muted-foreground bg-muted/60 px-3 py-1.5 rounded-full"
            >
              {currentIndex + 1} / {images.length}
            </span>
          </div>

          {/* Prev */}
          <button
            onClick={(e) => { e.stopPropagation(); onPrev(); }}
            className="absolute left-3 md:left-6 top-1/2 -translate-y-1/2 z-20 w-12 h-12 rounded-full bg-muted/40 hover:bg-muted/70 flex items-center justify-center text-foreground transition-all"
            aria-label="Previous"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>

          {/* Next */}
          <button
            onClick={(e) => { e.stopPropagation(); onNext(); }}
            className={`absolute right-3 md:right-6 ${competitionPhase === "result" ? "lg:right-[384px] xl:right-[424px]" : ""} top-1/2 -translate-y-1/2 z-20 w-12 h-12 rounded-full bg-muted/40 hover:bg-muted/70 flex items-center justify-center text-foreground transition-all`}
            aria-label="Next"
          >
            <ChevronRight className="h-6 w-6" />
          </button>

          {/* Main Content */}
          <div
            className="h-full flex flex-col lg:flex-row items-stretch overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Left: Image + Vote */}
            <div className="flex-1 flex flex-col items-center justify-center p-4 pt-16 lg:pt-4 lg:pl-16 lg:pr-4 min-h-0">
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentIndex}
                  initial={{ opacity: 0, x: 30 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -30 }}
                  transition={{ duration: 0.25 }}
                  className="flex flex-col items-center max-h-full w-full"
                >
                  {/* Image */}
                  <div className="relative flex-1 flex items-center justify-center min-h-0 w-full max-w-4xl">
                    {/* ── BUILD 1055 · ZOOM IS OFF DURING JUDGING, ON PURPOSE ──
                     *
                     * PhaseWatermark is a SIBLING of the photograph and a
                     * single centred label (`absolute inset-0`, one line of
                     * text), not a tiled overlay. It does not move with the
                     * picture. Magnify the photograph four times and pan it
                     * and that one label covers a quarter of what it used to —
                     * which is a quiet weakening of the only thing standing
                     * between an unjudged entry and a clean copy of it.
                     *
                     * So during the judging phase this photograph behaves
                     * EXACTLY as it did before 1055: no pinch, no pan, no
                     * double-tap. Outside judging there is no watermark to
                     * weaken and zoom is free. Judges and admins are not
                     * special-cased here even though they bypass the
                     * watermark — they have the cinema viewer, which has had
                     * its own zoom since long before this build.
                     *
                     * If the owner would rather have zoom during judging, the
                     * honest fix is a watermark that tiles and transforms with
                     * the photograph. That is a change to competition
                     * integrity and is his call, not this file's.
                     */}
                    {competitionPhase === "judging" ? (
                      <img
                        src={current.photoUrl}
                        alt={`${current.entryTitle} — photo ${current.photoIndex + 1}`}
                        className="max-w-full max-h-[55vh] lg:max-h-[70vh] object-contain rounded-md shadow-2xl select-none"
                        onContextMenu={(e) => e.preventDefault()}
                        draggable={false}
                      />
                    ) : (
                      <ZoomableImage
                        src={current.photoUrl}
                        alt={`${current.entryTitle} — photo ${current.photoIndex + 1}`}
                        wrapperClassName="max-w-full max-h-[55vh] lg:max-h-[70vh]"
                        className="max-w-full max-h-[55vh] lg:max-h-[70vh] object-contain rounded-md shadow-2xl select-none"
                        imgProps={{ onContextMenu: (e: React.MouseEvent) => e.preventDefault() }}
                      />
                    )}
                    {/* Step 20: Judging-phase watermark (renders only when phase==="judging"). */}
                    <PhaseWatermark
                      phase={competitionPhase}
                      currentRound={competitionCurrentRound ?? null}
                      surface="lightbox"
                    />
                  </div>

                  {/* Info below image */}
                  <div className="mt-4 text-center w-full max-w-lg">
                    <h3
                      className="text-lg md:text-xl font-light text-foreground truncate"
                    >
                      {current.entryTitle}
                    </h3>
                    {competitionPhase !== "judging" && (
                      /*
                       * F-98c source FOUR — "by <name>" was plain text because
                       * dashboard-init emitted photographer_name as a bare
                       * string with no address beside it. The handle now
                       * travels with the name (photographer_handle on the
                       * wire, photographerHandle on CompetitionVotingPhoto)
                       * and this is where it is spent.
                       *
                       * The word "by" stays outside the link: it is not part
                       * of anybody's name, and a screen reader announcing
                       * "by Somnath Pal" as one link label reads wrong.
                       *
                       * DURING JUDGING THIS WHOLE LINE IS HIDDEN and that is
                       * deliberate and pre-existing — anonymised judging. A
                       * link here must never become the way a judge learns
                       * whose photograph they are scoring, so the condition is
                       * untouched.
                       */
                      <p
                        className="text-[10px] text-muted-foreground mt-0.5"
                      >
                        by{" "}
                        <ProfileLink
                          userId={current.userId}
                          handle={current.photographerHandle}
                          className="hover:underline"
                        >
                          {current.photographerName || "Anonymous"}
                        </ProfileLink>
                        <AutoBadge userId={current.userId} only="verified" />
                      </p>
                    )}
                    {current.competitionTitle && (
                      <p className="text-[10px] text-muted-foreground/70 mt-1">
                        {current.competitionTitle}
                      </p>
                    )}
                    {current.totalPhotos > 1 && (
                      <span className="text-[11px] text-muted-foreground/60 mt-0.5 block">
                        Photo {current.photoIndex + 1} of {current.totalPhotos}
                      </span>
                    )}
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(buildCompetitionPhotoUrl(SITE_ORIGIN, current.entryId, current.photoIndex));
                        toast({ title: "Photo link copied!" });
                      }}
                      /*
                       * F-109 — tap-44-down, NOT tap-44. This button sits
                       * directly beneath the photographer's name, and a
                       * symmetric region grew 13.5px UP into a 15px line and
                       * took 27% of it. Anchored at the top it grows only into
                       * the whitespace below. Still 44px; the answer was
                       * direction, not size.
                       */
                      className="inline-flex items-center tap-44-down gap-1.5 mt-2 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                    >
                      <Copy className="h-3 w-3" /> Copy Photo Link
                    </button>

                    {/* Big Vote Button — only for open status */}
                    {competitionPhase === "voting" && (
                      <div className="mt-4 relative">
                        <Button
                          size="lg"
                          variant={current.userVoted ? "default" : "outline"}
                          aria-pressed={current.userVoted}
                          onClick={handleVoteClick}
                          className="group gap-3 rounded-full px-8 font-semibold"
                        >
                          <Heart
                            className={`h-5 w-5 transition-transform duration-300 group-hover:scale-110 ${
                              current.userVoted ? "fill-current" : ""
                            }`}
                          />
                          <span className="text-xs">
                            {current.userVoted ? "Voted" : "Vote"}
                          </span>
                          <span className="text-xs opacity-70">{current.voteCount}</span>
                        </Button>

                        {/* Unvote warning */}
                        <AnimatePresence>
                          {showUnvoteWarning && (
                            <motion.div
                              initial={{ opacity: 0, y: 6, scale: 0.98 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: 6, scale: 0.98 }}
                              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                              className="absolute left-1/2 -translate-x-1/2 top-full mt-3 w-[320px] z-30"
                            >
                              {/* arrow */}
                              <div className="absolute -top-1.5 left-1/2 -translate-x-1/2 h-3 w-3 rotate-45 bg-card/95 border-l border-t border-border/60 backdrop-blur-xl" />
                              <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/95 backdrop-blur-xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]">
                                {/* accent stripe */}
                                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-destructive/60 to-transparent" />
                                <div className="p-4">
                                  <div className="flex items-start gap-3">
                                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-destructive/10 ring-1 ring-destructive/20">
                                      <AlertTriangle className="h-4 w-4 text-destructive" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <p
                                        className="text-[11px] text-foreground"
                                      >
                                        {isNativeIOSApp() ? "Remove vote" : "Unvote Penalty"}
                                      </p>
                                      <p
                                        className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground"
                                      >
                                        {isNativeIOSApp()
                                          ? "Your vote for this photo will be removed."
                                          : <>Removing your vote deducts <span className="text-foreground font-medium">2× the reward</span> from your wallet. This cannot be undone.</>}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="mt-4 flex items-center gap-2">
                                    <Button variant="outline" size="sm" onClick={() => setShowUnvoteWarning(false)} className="flex-1">
                                      Keep Vote
                                    </Button>
                                    <Button variant="destructive" size="sm" onClick={confirmUnvote} className="flex-1">
                                      Remove Vote
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>

                      </div>
                    )}

                    {/* Show vote count (read-only) for closed status */}
                    {competitionPhase === "result" && (
                      <div className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-muted text-muted-foreground text-xs">
                        <Heart className="h-4 w-4" />
                        <span >{current.voteCount} votes</span>
                      </div>
                    )}
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Right: Reactions & Comments Panel — only for closed status */}
            {competitionPhase === "result" && (
              <div className="w-full lg:w-[360px] xl:w-[400px] border-t lg:border-t-0 lg:border-l border-border bg-card/50 flex flex-col max-h-[35vh] lg:max-h-full overflow-hidden">
                <div className="p-4 border-b border-border/50 shrink-0">
                  <span
                    className="text-[11px] text-muted-foreground"
                  >
                    Reactions & Comments
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto p-4">
                  <ImageEngagement panelScrolls imageType="competition_entry" imageId={current.entryId} photoIndex={current.photoIndex} />
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  // Render via portal to document.body to escape any parent overflow/transform containment
  return createPortal(lightboxContent, document.body);
});

CompetitionLightbox.displayName = "CompetitionLightbox";
export default CompetitionLightbox;
