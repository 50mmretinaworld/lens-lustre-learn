/**
 * The "Share my honour" sheet: the honour card drawn on the device (honourImage.ts),
 * shown once, with ONE Share button and "Not now". If the photo cannot be
 * drawn (no photo, CDN refused CORS, decode failed) a clear toast says so and
 * the sheet closes — never a blank image.
 */
import { useEffect, useState } from "react";
import { Loader2, Share2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/core/use-toast";
import {
  drawHonourImages,
  honourFileName,
  resolveHonourPhoto,
  shareHonourImage,
  HONOUR_IMAGE_FAILED,
  type HonourSize,
} from "@/lib/premium/honourImage";
import { SHARE_HONOUR_TEXT } from "@/components/premium/ShareHonourButton";

interface Props {
  userId: string;
  name: string;
  handle: string | null;
  onClose: () => void;
  /** Heading instead of "Share my honour" (the once-only app popup says "You've been honoured"). */
  heading?: string;
  /** Opened by the app itself, not by a tap: no error toast — when there is nothing to share, it just closes. */
  quiet?: boolean;
  /** Quiet mode only: told WHY it closed itself, so the popup can leave a record (UI-8012) instead of vanishing. */
  onQuietFail?: (reason: "no-photo" | "draw-failed", err?: unknown, photo?: string | null) => void;
}

type Made = Record<HonourSize, { blob: Blob; url: string }>;
/** The one card offered: story size (9:16). */
const SIZE: HonourSize = "story";

const NO_PHOTO = "Choose a Featured photo first: open one of your public photos, tap ⋯ and pick “Set as Featured photo”.";

const ShareHonourSheet = ({ userId, name, handle, onClose, heading, quiet = false, onQuietFail }: Props) => {
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState<HonourSize | null>(null);

  useEffect(() => {
    let live = true;
    let urls: string[] = [];
    void (async () => {
      let photo: string | null = null;
      try {
        photo = await resolveHonourPhoto(userId);
      } catch { /* same as no photo */ }
      if (!live) return;
      if (!photo) {
        if (!quiet) toast({ title: "No photo to share yet", description: NO_PHOTO, variant: "destructive" });
        else onQuietFail?.("no-photo");
        onClose();
        return;
      }
      try {
        const b = await drawHonourImages({ photoUrl: photo, name, handle });
        if (!live) return;
        const next: Made = {
          post: { blob: b.post, url: URL.createObjectURL(b.post) },
          story: { blob: b.story, url: URL.createObjectURL(b.story) },
        };
        urls = [next.post.url, next.story.url];
        setMade(next);
      } catch (e) {
        if (!live) return;
        if (!quiet) toast({ title: "Couldn't make your image", description: HONOUR_IMAGE_FAILED, variant: "destructive" });
        else onQuietFail?.("draw-failed", e, photo);
        onClose();
      }
    })();
    return () => {
      live = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    // onQuietFail is read once per draw, like onClose's toast text; a new callback identity must not redraw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, name, handle, onClose, quiet]);

  /*
   * ONE card, ONE Share button (Owner 28 Nov 2026: "Any person can share two card at a time?? possible??"). The way
   * Instagram / Spotify Wrapped / Strava do it: the tall story-size card (fits Stories, WhatsApp Status and chats),
   * one Share that opens the phone's own share list — the member picks where — and "Not now". Closing the share list
   * is the member's choice: nothing is said (saveBlob / shareHonourImage resolve "cancelled", never an error).
   */
  const share = async () => {
    if (!made) return;
    setBusy(SIZE);
    try {
      const how = await shareHonourImage(made[SIZE].blob, honourFileName(handle, SIZE));
      if (how === "saved") toast({ title: "Image saved", description: "Post it on Instagram from your photos." });
    } catch (e) {
      toast({ title: "Not shared", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      {/* No focus jump on open: it drew a ring round "Not now" (the Share button is still disabled while the card draws). */}
      <DialogContent className="outline-none" style={{ maxWidth: "min(360px, calc(100vw - 32px))" }} onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>{heading ?? SHARE_HONOUR_TEXT}</DialogTitle>
        <DialogDescription>Made from your Featured photo. Share it to your story, status or a chat.</DialogDescription>
        <div className="mx-auto aspect-[9/16] w-full max-w-[min(240px,calc((100dvh-260px)*9/16))] overflow-hidden rounded-md bg-muted">
          {made ? (
            // A local blob: preview of the image just drawn — not a CDN photo, so no OptimizedImage (P11).
            <div role="img" aria-label="Your honour card" className="h-full w-full bg-cover bg-center" style={{ backgroundImage: `url("${made[SIZE].url}")` }} />
          ) : (
            <div className="flex h-full w-full items-center justify-center" aria-busy="true">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={!made || busy !== null}
            onClick={share}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            Share
          </button>
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-foreground">
            Not now
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ShareHonourSheet;
