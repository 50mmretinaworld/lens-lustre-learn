/**
 * /api/market/preview/colours   (Photo Marketplace, SQL 20261226_8120 · used by the preview job, converter account only)
 *
 *   POST {}                      → { items: [{ photo_id }] }: photos with a preview and no main colours yet
 *   GET  ?photo_id=…             → that photo's WATERMARKED preview (the same file the shop shows; never the original)
 *   POST { photo_id, colours }   → stores them once; SQL accepts only the 12 known names, at most 3
 */
import { HttpError, UUID_RE, asMember, handleError, json, member, readJson } from "../../video/_lib";
import { previewKeyOf, previews, type MarketEnv } from "../_lib";

export async function handlePreviewColours(request: Request, env: MarketEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  try {
    if (request.method !== "POST" && request.method !== "GET") throw new HttpError(405, "MP-REQ-000", "GET or POST only");
    const who = await member(request, env, fetchImpl);
    const rpc = <T>(fn: string, body: unknown) =>
      asMember<T>(env, who.jwt, `rpc/${fn}`, { method: "POST", body: JSON.stringify(body) }, fetchImpl);

    if (request.method === "GET") {
      const id = new URL(request.url).searchParams.get("photo_id") ?? "";
      if (!UUID_RE.test(id)) throw new HttpError(400, "MP-REQ-011", "photo_id is required");
      const o = await previews(env).get(previewKeyOf(id));
      if (!o) throw new HttpError(404, "MP-JOB-008", "no preview for this photo");
      return new Response(await o.arrayBuffer(), { headers: { "content-type": "image/webp", "cache-control": "private, no-store" } });
    }

    const b = await readJson<{ photo_id?: unknown; colours?: unknown }>(request);
    if (b.photo_id === undefined) {
      const rows = await rpc<Array<{ photo_id: string }>>("mp_colours_claim", { _limit: 50 });
      return json(200, { items: (rows ?? []).map((r) => ({ photo_id: r.photo_id })) });
    }
    const id = String(b.photo_id);
    if (!UUID_RE.test(id) || !Array.isArray(b.colours) || b.colours.length > 3 || b.colours.some((c) => typeof c !== "string")) {
      throw new HttpError(400, "MP-REQ-012", "photo_id and up to 3 colours are required");
    }
    const stored = await rpc<boolean>("mp_colours_save", { _id: id, _preview_key: previewKeyOf(id), _colours: b.colours });
    return json(200, { stored: stored === true });
  } catch (e) {
    return handleError(e);
  }
}

export const onRequest = (context: { request: Request; env: MarketEnv }) => handlePreviewColours(context.request, context.env);
