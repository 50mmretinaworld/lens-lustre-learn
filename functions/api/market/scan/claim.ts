/**
 * POST /api/market/scan/claim { limit? }   (Photo Marketplace step 8 · theft scan, converter account only)
 *
 * mp_scan_claim (SQL 20261224_8070, converter only) names the next member photos not yet hashed: kind, item, index,
 * the photo's own public address (its smallest copy). phash is always null since 20261226_8110: the job makes every
 * hash itself. Answer: { items: [{ kind, item_id, idx, url, phash }] }. Server to server only: no CORS.
 */
import { HttpError, asMember, handleError, json, member, readJson } from "../../video/_lib";
import type { MarketEnv } from "../_lib";

export interface ScanItem { kind: string; item_id: string; idx: number; url: string; phash: string | null }

export async function handleScanClaim(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const who = await member(request, env, fetchImpl);
    const b = await readJson<{ limit?: unknown }>(request);
    const limit = b.limit === undefined ? 50 : Number(b.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, "MP-SCAN-001", "limit 1 to 200");
    const items = await asMember<ScanItem[]>(env, who.jwt, "rpc/mp_scan_claim", {
      method: "POST", body: JSON.stringify({ _limit: limit }),
    }, fetchImpl);
    return json(200, { items: items ?? [] });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleScanClaim(context.request, context.env);
