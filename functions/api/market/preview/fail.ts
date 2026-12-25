/**
 * POST /api/market/preview/fail { photo_id, token, code }   (Photo Marketplace step 2 · converter account only)
 * code: retry | not_an_image | unsupported | too_many_pixels | download_failed — SQL (mp_preview_fail) checks the
 * claim and the code; 'retry' goes back to the queue until the 3rd try.
 */
import { HttpError, UUID_RE, asMember, handleError, json, member, readJson } from "../../video/_lib";
import type { MarketEnv } from "../_lib";

export async function handlePreviewFail(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const who = await member(request, env, fetchImpl);
    const b = await readJson<{ photo_id?: unknown; token?: unknown; code?: unknown }>(request);
    const photoId = String(b.photo_id ?? "");
    const token = String(b.token ?? "");
    if (!UUID_RE.test(photoId) || !UUID_RE.test(token)) throw new HttpError(400, "MP-REQ-001", "photo_id and token are required");
    const status = await asMember<string>(env, who.jwt, "rpc/mp_preview_fail", {
      method: "POST", body: JSON.stringify({ _id: photoId, _token: token, _code: String(b.code ?? "") }),
    }, fetchImpl);
    return json(200, { photo_id: photoId, status });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handlePreviewFail(context.request, context.env);
