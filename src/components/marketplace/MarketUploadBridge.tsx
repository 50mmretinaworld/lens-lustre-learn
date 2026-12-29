/**
 * Keeps photos for sale going up on every page of the site (the Marketplace twin of upload/PhotoUploadBridge).
 * Goes on at sign-in, when the internet is back, and every 15 seconds while one waits. Says the end of each upload once.
 * Closing the site asks first, but only while closing would stop a photo: not when the browser carries it alone.
 */
import { useEffect, useState } from "react";
import { toast } from "@/hooks/core/use-toast";
import { useAuth } from "@/hooks/core/useAuth";
import { marketErrorText } from "@/lib/marketplace/errorText";
import { marketUploadDeps } from "@/lib/marketplace/uploadDeps";
import { closingStopsUpload, marketUploads, runMarketUploads, subscribeMarketUploads } from "@/lib/marketplace/uploadJobs";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";

export const MARKET_TICK_MS = 15000;

export default function MarketUploadBridge() {
  const userId = useAuth().user?.id ?? null;
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!userId) { setWaiting(false); return; }
    let on = true;
    const count = async () => {
      const some = (await marketUploads(userId)).some((u) => u.job.step === "send");
      if (on) setWaiting(some);
    };
    const kick = () => { void runMarketUploads(userId, marketUploadDeps); };
    const off = subscribeMarketUploads((e) => {
      void count();
      if (e.type === "changed" || e.job.userId !== userId) return;
      if (e.type === "arrived") toast({ title: "Photo uploaded", description: `“${e.job.details.title}” is in. We will tell you when it is ready.` });
      else toast({ title: "Photo not uploaded", description: marketErrorText(e.job.lastError ?? ""), variant: "destructive" });
    });
    const leave = (e: BeforeUnloadEvent) => { if (closingStopsUpload()) e.preventDefault(); };
    window.addEventListener("online", kick);
    window.addEventListener("beforeunload", leave);
    void count();
    kick();
    return () => { on = false; off(); window.removeEventListener("online", kick); window.removeEventListener("beforeunload", leave); };
  }, [userId]);

  useVisibilityInterval(() => { if (userId) void runMarketUploads(userId, marketUploadDeps); }, waiting ? MARKET_TICK_MS : null, { runOnResume: true });

  return null;
}
