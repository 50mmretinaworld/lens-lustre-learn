/**
 * Photo Marketplace (SQL 8020/8021) — the shop, read AS A VISITOR from edge functions (seo-route-metadata, sitemap).
 *
 * These functions hold the service-role key for their other reads. The shop reads do NOT use it: they call the
 * mp_shop_* functions over PostgREST with the publishable (anon) key, so robots get exactly what a signed-out
 * visitor gets — nothing while the switch is not Everyone (MP-SHOP-001), and only live, approved, watermarked rows.
 * Read-only by construction: these mp_shop_* functions are STABLE and write nothing.
 */
import { cdnHost } from "./laneConfig.ts";

const READS = new Set(["mp_shop_photos", "mp_shop_photo", "mp_shop_seller", "mp_shop_public", "mp_shop_collections", "mp_shop_page"]);

export class ShopReadError extends Error {
  constructor(message: string, readonly closed: boolean) {
    super(message);
  }
}

/** Call one shop read as a visitor. Throws ShopReadError (closed = true for MP-SHOP-001). */
export async function shopRead<T = Record<string, unknown>>(fn: string, args: Record<string, unknown> = {}): Promise<T[]> {
  if (!READS.has(fn)) throw new Error(`not a shop read: ${fn}`);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_ANON_KEY missing");
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(4000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = String((body as { message?: unknown } | null)?.message ?? `HTTP ${res.status}`);
    throw new ShopReadError(msg, /^MP-SHOP-001\b/.test(msg));
  }
  return (Array.isArray(body) ? body : [body]) as T[];
}

const PREVIEW_KEY = /^market\/preview\/[0-9a-f-]{36}\.webp$/;
/** The public CDN address of a WATERMARKED preview; anything else → "". */
export function shopPreviewUrl(key: unknown): string {
  return typeof key === "string" && PREVIEW_KEY.test(key) ? `https://${cdnHost()}/${key}` : "";
}
