/**
 * POST /api/market/scan/done { items: [{ kind, item_id, idx, phash } | { kind, item_id, idx, fail }] }
 * (Photo Marketplace step 8 · theft scan, converter account only)
 *
 * mp_scan_done (SQL 20261224_8070) checks every item, stores each hash ONCE (the uploader comes from the photo's own
 * row, never from the job) and flags photos on sale that look the same. Answer: { stored, flagged }.
 */
import { HttpError, asMember, handleError, json, member, readJson } from "../../video/_lib";
import type { MarketEnv } from "../_lib";

export async function handleScanDone(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST") throw new HttpError(405, "MP-REQ-000", "POST only");
    const who = await member(request, env, fetchImpl);
    const b = await readJson<{ items?: unknown }>(request);
    if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 200) {
      throw new HttpError(400, "MP-SCAN-002", "items must be a list of 1 to 200");
    }
    const r = (await asMember<Array<{ stored: number; flagged: number }>>(env, who.jwt, "rpc/mp_scan_done", {
      method: "POST", body: JSON.stringify({ _items: b.items }),
    }, fetchImpl))?.[0];
    return json(200, { stored: r?.stored ?? 0, flagged: r?.flagged ?? 0 });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handleScanDone(context.request, context.env);
