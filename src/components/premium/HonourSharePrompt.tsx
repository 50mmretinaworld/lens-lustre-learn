/**
 * "YOU'VE BEEN HONOURED" — ONCE, ON THE WEBSITE AND IN THE APP (Owner bug list 28 Nov item 6; item 20, 29 Nov).
 *
 * The first time a member opens the website or the Android / iPhone app after being honoured (Verified, which every
 * Premium Member holds), the Share my honour sheet opens by itself: ONE card drawn on the device, ONE Share button
 * (the phone's own share menu; on a computer the image is saved) and "Not now". Shown once per honour per browser /
 * phone: the key carries the honour's date, so a member honoured again later sees it again.
 *
 * Item 20 (29 Nov, "share honour pop not came in web, in any app"):
 *   1. It was mounted in the apps only, so the website could never show it → now mounted everywhere (App.tsx).
 *   2. The tick was read with the app-wide 5-minute memory → read FRESH: on open, and when the tab / app comes back
 *      to the front (visibilitychange + Capacitor "resume"), so a tick given while the app is open shows on return.
 *   3. A popup that closed itself (no photo, card could not be drawn) left no trace → it now writes UI-8012 with
 *      the reason, so the next "it did not come" has a record instead of a guess.
 * Loaded lazily, so the website's first download does not grow.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/hooks/core/useAuth";
import { useVerifiedHonour } from "@/hooks/profile/usePremiumHonour";
import { useProfileMap } from "@/hooks/profile/useProfileMap";
import { describeThrown } from "@/lib/reportClientError";
import { logger } from "@/lib/logger";

const ShareHonourSheet = lazy(() => import("@/components/premium/ShareHonourSheet"));

/** After the start-up screens (update prompt at 2.5 s) have had their turn. */
const DELAY_MS = 4000;

export const honourPromptKey = (userId: string, assignedAt: string | null) =>
  `honour-share-prompt:${userId}:${assignedAt ?? "unknown"}`;

type CapApp = { addListener?: (ev: "resume", cb: () => void) => Promise<{ remove: () => void }> | { remove: () => void } };
const capApp = (): CapApp | undefined =>
  (window as unknown as { Capacitor?: { Plugins?: { App?: CapApp } } }).Capacitor?.Plugins?.App;

export default function HonourSharePrompt() {
  const { user } = useAuth();
  const uid = user?.id;
  const honour = useVerifiedHonour(uid, true, true);
  const { refetch } = honour;
  const { profileMap } = useProfileMap(uid ? [uid] : []);
  const [show, setShow] = useState(false);
  const close = useCallback(() => setShow(false), []);

  // Fresh tick on every return to the front. react-query already refetches a stale (staleTime 0) query on
  // visibilitychange; the Capacitor "resume" covers a phone that resumes the app without firing it.
  useEffect(() => {
    if (!uid) return;
    let sub: { remove: () => void } | undefined;
    let gone = false;
    void Promise.resolve(capApp()?.addListener?.("resume", () => { void refetch(); }))
      .then((s) => { if (gone) s?.remove(); else sub = s; })
      .catch(() => {});
    return () => { gone = true; sub?.remove(); };
  }, [uid, refetch]);

  const assignedAt = honour.data ? honour.data.assignedAt : undefined;
  useEffect(() => {
    if (!uid || assignedAt === undefined) return;
    const key = honourPromptKey(uid, assignedAt);
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      return; // storage blocked: never risk showing it on every start
    }
    const t = setTimeout(() => {
      try { localStorage.setItem(key, "1"); } catch { /* shown once anyway this session */ }
      setShow(true);
    }, DELAY_MS);
    return () => clearTimeout(t);
  }, [uid, assignedAt]);

  const quietFail = useCallback(
    (reason: "no-photo" | "draw-failed", err?: unknown, photo?: string | null) => {
      logger.warn({
        code: "UI-8012",
        event: "HONOUR_POPUP_NOT_SHOWN",
        fn: "HonourSharePrompt",
        file: "src/components/premium/HonourSharePrompt.tsx",
        message: "The once-only honour popup closed itself before showing a card.",
        reason,
        expected: "a drawn honour card",
        actual: err === undefined ? reason : describeThrown(err),
        userId: uid ?? null,
        detail: { assignedAt: assignedAt ?? null, photo: photo ?? null },
      });
    },
    [uid, assignedAt],
  );

  if (!show || !uid) return null;
  const p = profileMap[uid];
  return (
    <Suspense fallback={null}>
      <ShareHonourSheet
        userId={uid}
        name={p?.full_name || "Member"}
        handle={p?.custom_url ?? null}
        heading="You've been honoured"
        quiet
        onQuietFail={quietFail}
        onClose={close}
      />
    </Suspense>
  );
}
