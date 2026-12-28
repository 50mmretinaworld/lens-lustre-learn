/**
 * Upload one Magazine file straight to the file store (plan v3.3 §7.1).
 *
 *   1. s3-presign-upload signs ONE link for exactly this key, type and size; for magazine/ keys it also signs a
 *      year-long Cache-Control header and returns it in `headers`.
 *   2. The browser PUTs the bytes with Content-Type and every returned header, exactly (the shared transport
 *      retries a dropped connection and asks for a fresh link on 403, for the SAME key).
 *
 * There is deliberately NO fallback to Supabase storage: when the file store refuses or is off, the Admin sees
 * the error and nothing is recorded.
 *
 * The signing service allows 60 links per 5 minutes per person; a page needs 3. When it answers 429 the upload
 * waits the time it names (onWait tells the screen) and goes on by itself.
 */
import { putWithRetry } from "@/lib/upload/transport";
import { callFunction, FunctionError } from "./api";

export interface Presigned { uploadUrl: string; key: string; headers?: Record<string, string> }

export interface UploadHooks {
  signal?: AbortSignal;
  /** The signing service asked to wait this many seconds. */
  onWait?: (seconds: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_WAITS = 6;

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Paused", "AbortError")); }, { once: true });
  });

/** Ask for a signed upload link, waiting out the signing service's per-person limit. */
export async function presignMagazine(path: string, contentType: string, size: number, hooks: UploadHooks = {}): Promise<Presigned> {
  for (let waits = 0; ; waits++) {
    try {
      const data = await callFunction<Presigned>("s3-presign-upload", { path, contentType, size });
      if (!data?.uploadUrl) throw new Error("The upload service gave no upload link.");
      return data;
    } catch (e) {
      if (e instanceof FunctionError && e.status === 429 && waits < MAX_WAITS) {
        const s = Math.min(330, Math.max(5, Number(e.body?.retry_after) || 60));
        hooks.onWait?.(s);
        await (hooks.sleep ? hooks.sleep(s * 1000) : defaultSleep(s * 1000, hooks.signal));
        continue;
      }
      throw e;
    }
  }
}

/** The headers the PUT must carry: the type plus every header the link was signed with. */
export function putHeaders(contentType: string, signed?: Record<string, string>): Record<string, string> {
  return { ...(signed ?? {}), "Content-Type": contentType };
}

/** Upload `blob` to `path` (a magazine/ key). Resolves when the store accepted the bytes. */
export async function uploadMagazineFile(path: string, blob: Blob, contentType: string, hooks: UploadHooks = {}): Promise<void> {
  if (blob.size <= 0) throw new Error("The file is empty.");
  const first = await presignMagazine(path, contentType, blob.size, hooks);
  await putWithRetry(first.uploadUrl, blob, {
    label: path.slice(path.lastIndexOf("/") + 1),
    headers: putHeaders(contentType, first.headers),
    signal: hooks.signal,
    represign: async () => (await presignMagazine(path, contentType, blob.size, hooks)).uploadUrl,
  });
}
