/**
 * POST /api/market/sweep   (Photo Marketplace step 2 · converter account only)
 *
 * mp_sweep_list (SQL) names photos whose upload was abandoned for 24 h or that failed an hour ago. For each, the
 * original (private bucket) and preview (photo bucket) are deleted — only keys of the exact marketplace shapes —
 * then mp_sweep_done marks them. At most 20 photos (≤ 40 R2 deletes) per call.
 */
import { HttpError, asMember, handleError, json, member } from "../video/_lib";
import { isOriginalKey, isPreviewKey, originals, previews, type MarketEnv } from "./_lib";

interface SweepRow { photo_id: string; original_key: string; preview_key: string | null }

export async function handleSweep(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const orig = originals(env);
    const prev = previews(env);
    const who = await member(request, env, fetchImpl);
    const rows = (await asMember<SweepRow[]>(env, who.jwt, "rpc/mp_sweep_list",
      { method: "POST", body: JSON.stringify({ _limit: 20 }) }, fetchImpl)) ?? [];
    const done: string[] = [];
    for (const r of rows) {
      if (!isOriginalKey(r.original_key, undefined, r.photo_id)) continue;           // never a key of another shape
      if (r.preview_key && !isPreviewKey(r.preview_key)) continue;
      await orig.delete(r.original_key);
      if (r.preview_key) await prev.delete(r.preview_key);
      done.push(r.photo_id);
    }
    const marked = done.length
      ? await asMember<number>(env, who.jwt, "rpc/mp_sweep_done", { method: "POST", body: JSON.stringify({ _ids: done }) }, fetchImpl)
      : 0;
    return json(200, { listed: rows.length, deleted: done.length, marked });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleSweep(context.request, context.env);
