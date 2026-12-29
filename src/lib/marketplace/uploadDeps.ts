/**
 * What ./uploadJobs needs from the outside: the shop's server, and the browser that can finish an upload by itself.
 * Kept apart so the steps are tested with fakes (the same split as lib/upload/photoJobDeps.ts).
 */
import { onlineManager } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isNativeCapacitorApp } from "@/lib/native/authDeepLink";
import { SITE_API, siteFetch, siteUrl } from "@/lib/net/siteApi";
import { xhrPost } from "@/lib/upload/transport";
import { myPhotos, removePhoto, saveCard, setCategory } from "./photos";
import { UploadRefused, type BrowserUploads, type MarketUploadDeps } from "./uploadJobs";

async function bearer(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("Please sign in again.");
  return t;
}

/** The server's answer as an error: a refusal (4xx) or something a later try can get past (sign-in, busy, 5xx). */
function answerError(status: number, text: string): Error {
  let code = "", message = `Something went wrong (${status}).`;
  try {
    const b = JSON.parse(text) as { error?: string; message?: string };
    code = b.error ?? ""; message = b.message ?? message;
  } catch { /* keep the plain message */ }
  // 401 = the sign-in ran out; "no upload waiting" = ask what became of the photo; "not arrived yet" = send it
  const later = status >= 500 || [401, 404, 408, 429].includes(status) || message.startsWith("MP-PHOTO-030") || code === "MP-UP-001";
  return later ? new Error(message) : new UploadRefused(message, status === 422);
}

const post = async (path: typeof SITE_API.marketUploadStart | typeof SITE_API.marketUploadDone, body: unknown) => siteFetch(path, {
  method: "POST",
  headers: { authorization: `Bearer ${await bearer()}`, "content-type": "application/json" },
  body: JSON.stringify(body),
});
const fileUrl = (photoId: string) => `${siteUrl(SITE_API.marketUploadFile)}?photo=${photoId}`;

/* ── the browser finishes it alone: Background Fetch (Chrome, Edge, Samsung Internet; computer and Android) ─────── */

interface FetchRegistration extends EventTarget {
  readonly id: string;
  readonly uploaded: number;
  readonly uploadTotal: number;
  readonly result: "" | "success" | "failure";
  abort(): Promise<boolean>;
}
interface FetchManager {
  fetch(id: string, requests: Request[], options: { title: string; icons: { src: string; sizes: string; type: string }[] }): Promise<FetchRegistration>;
  get(id: string): Promise<FetchRegistration | undefined>;
}

/**
 * Its own small worker with its own folder: it controls no page, so it never meets the photo-saving worker
 * (sw-image-cache.js) or that worker's switch.
 */
const WORKER = "/market-upload-sw.js";
const SCOPE = "/marketplace/background-upload/";

async function manager(): Promise<FetchManager | null> {
  if (!("serviceWorker" in navigator) || !("BackgroundFetchManager" in window) || isNativeCapacitorApp() || window.self !== window.top) return null;
  const reg = await navigator.serviceWorker.register(WORKER, { scope: SCOPE });
  const worker = reg.active ?? reg.waiting ?? reg.installing;
  if (!worker) return null;
  if (worker.state !== "activated") {
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error("the upload worker did not start")), 5000);
      worker.addEventListener("statechange", () => { if (worker.state === "activated") { clearTimeout(t); ok(); } });
    });
  }
  return (reg as unknown as { backgroundFetch?: FetchManager }).backgroundFetch ?? null;
}

let known: Promise<BrowserUploads | null> | undefined;
function browserUploads(): Promise<BrowserUploads | null> {
  known ??= manager().catch(() => null).then((m) => m && ({
    async start(job, file) {
      try {
        const request = new Request(fileUrl(job.photoId!), {
          method: "POST", headers: { authorization: `Bearer ${await bearer()}`, "content-type": job.mime }, body: file,
        });
        await m.fetch(job.id, [request], {
          title: `Uploading “${job.details.title}”`, icons: [{ src: "/images/icon-192x192.png", sizes: "192x192", type: "image/png" }],
        });
        return true;
      } catch { return false; }
    },
    async follow(id, onProgress, onEnd) {
      const f = await m.get(id).catch(() => undefined);
      if (!f || f.result) return false;             // ended while nobody looked: the server knows what arrived
      const tell = () => {
        if (!f.result) { onProgress(f.uploadTotal ? Math.min(99, Math.round((f.uploaded / f.uploadTotal) * 100)) : 0); return; }
        f.removeEventListener("progress", tell);
        onEnd(f.result === "success");
      };
      f.addEventListener("progress", tell);
      tell();
      return true;
    },
    async stop(id) { await (await m.get(id))?.abort(); },
  } satisfies BrowserUploads));
  return known;
}

/* ── all of it ─────────────────────────────────────────────────────────────────────────────────────────────────── */

export const marketUploadDeps: MarketUploadDeps = {
  async start(job) {
    const res = await post(SITE_API.marketUploadStart, { ...job.details, rights_confirmed: true, mime: job.mime, bytes: job.bytes });
    if (!res.ok) throw answerError(res.status, await res.text());
    return ((await res.json()) as { photo_id: string }).photo_id;
  },
  async findStarted(job, taken) {
    const d = job.details;
    return (await myPhotos()).find((p) => p.status === "uploading" && !taken.includes(p.id) && p.title === d.title.trim()
      && p.price_std === d.price_std && p.price_ext === d.price_ext && p.price_std_usd === d.price_std_usd && p.price_ext_usd === d.price_ext_usd)?.id ?? null;
  },
  async look(photoId) {
    const p = (await myPhotos()).find((x) => x.id === photoId);
    return p ? { status: p.status, fail: p.fail_code } : null;
  },
  async confirm(photoId) {
    const res = await post(SITE_API.marketUploadDone, { photo_id: photoId });
    if (res.ok) return true;
    const e = answerError(res.status, await res.text());
    if (e instanceof UploadRefused) throw e;
    if (res.status === 409) return false;
    throw e;
  },
  async send(job, file, onProgress, signal) {
    const r = await xhrPost(fileUrl(job.photoId!), { authorization: `Bearer ${await bearer()}`, "content-type": job.mime }, file,
      (sent, total) => onProgress(total ? Math.min(99, Math.round((sent / total) * 100)) : 0), signal);
    if (r.status < 200 || r.status >= 300) throw answerError(r.status, r.text);
  },
  setCategory,
  async setCard(photoId, c) { await saveCard(photoId, c.view, { auto: c.auto, usual: c.usual }); },
  remove: removePhoto,
  browser: browserUploads,
  online: () => onlineManager.isOnline(),
  now: () => Date.now(),
};
