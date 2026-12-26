/**
 * POST /api/market/preview/plan { photo_id, token, plan }   (Photo Marketplace, SQL 20261226_8110 · converter account only)
 *
 * Stores what a download of this original has to change: where a location sits and where the licence number goes
 * (shared/marketFilePlan.mjs). Sent by the preview job before /preview/done; mp_preview_done refuses a photo without it.
 */
import { HttpError, UUID_RE, asMember, handleError, json, member } from "../../video/_lib";
import type { MarketEnv } from "../_lib";

/** The database takes at most this many bytes too (CHECK on mp_photos.file_plan). */
export const PLAN_MAX_BYTES = 1_500_000;

export async function handlePreviewPlan(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const who = await member(request, env, fetchImpl);
    if (Number(request.headers.get("content-length") ?? "0") > PLAN_MAX_BYTES) throw new HttpError(413, "MP-REQ-009", "plan too large");
    const text = await request.text();
    if (text.length > PLAN_MAX_BYTES) throw new HttpError(413, "MP-REQ-009", "plan too large");
    let b: { photo_id?: unknown; token?: unknown; plan?: unknown } | null = null;
    try { b = JSON.parse(text); } catch { /* answered below */ }
    const photoId = String(b?.photo_id ?? "");
    const token = String(b?.token ?? "");
    if (!UUID_RE.test(photoId) || !UUID_RE.test(token) || !b?.plan || typeof b.plan !== "object") {
      throw new HttpError(400, "MP-REQ-010", "photo_id, token and plan are required");
    }
    await asMember<null>(env, who.jwt, "rpc/mp_preview_plan", {
      method: "POST", body: JSON.stringify({ _id: photoId, _token: token, _plan: b.plan }),
    }, fetchImpl);
    return json(200, { photo_id: photoId });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handlePreviewPlan(context.request, context.env);
