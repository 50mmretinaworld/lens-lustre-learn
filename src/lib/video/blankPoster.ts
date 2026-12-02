/**
 * THE POSTER EVERY <video> SHOWS UNTIL ITS OWN PICTURE ARRIVES (A1, Owner 2 Dec 2026).
 *
 * A <video> with no `poster` gets the Android WebView's own default poster — a
 * grey square with a play icon. During the 2 Dec database slowness the feed's
 * poster request (play grant) timed out, so members saw that grey icon instead
 * of our dark card. A transparent 1×1 image as the poster lets the card's own
 * dark background show through until the real picture is set.
 *
 * Guarded by src/lib/video/__tests__/everyVideoHasPoster.test.ts: every streamed
 * <video> (no `src` of its own in the markup) must pass a `poster`. A composer's
 * preview of the member's own file is exempt: a poster would hide its first frame.
 */
export const BLANK_VIDEO_POSTER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** The picture to show: the real poster when there is one, otherwise the transparent stand-in. */
export const videoPoster = (poster: string | null | undefined): string => poster || BLANK_VIDEO_POSTER;
