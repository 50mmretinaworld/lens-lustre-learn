/**
 * POST mp-store-verify { order_id, product_id, purchase_token }   — Photo Marketplace step 6 (SQL 20261224_8060).
 *
 * As the BUYER of that app order (checked by mp_store_order). The server asks GOOGLE itself whether the purchase is
 * real, purchased, for this product, and made for THIS order (the order id rides in the purchase as the
 * obfuscated account id). Only then is it recorded (mp_store_paid, service role: store fee = Admin %, the Owner's
 * split, licence, hold) and consumed, so the price step can be bought again. Safe to call again.
 * Apple (iPhone) is step 7.
 *
 * Answer: { status: paid|released|refunded|waiting, licence_no? }
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { consumePurchase, getPurchase, playConfig, playVerdict } from "../_shared/googlePlay.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9._-]{20,700}$/;
const PRODUCT = /^mp_(inr|usd)_[0-9]{1,7}$/;

type StoreOrder = { status: string; channel: string; gateway: string; currency: string; due_minor: number;
                    product_id: string | null; licence_no: string | null; gateway_payment_id: string | null };

Deno.serve(async (req) => {
  const headers = getSecureHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

  try {
    if (req.method !== "POST") return reply(405, { error: "POST only" });
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return reply(401, { error: "MP-ORDER-001: sign in to buy" });
    const url = Deno.env.get("SUPABASE_URL")!;
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims, error: claimsErr } = await user.auth.getClaims(auth.slice(7));
    const buyer = claims?.claims?.sub;
    if (claimsErr || !buyer) return reply(401, { error: "MP-ORDER-001: sign in to buy" });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const orderId = String(body.order_id ?? "");
    const productId = String(body.product_id ?? "");
    const token = String(body.purchase_token ?? "");
    if (!UUID.test(orderId) || !PRODUCT.test(productId) || !TOKEN.test(token)) {
      return reply(400, { error: "MP-PAY-021: not a Google Play purchase of this shop" });
    }

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: rows, error: readErr } = await admin.rpc("mp_store_order", { _order: orderId, _buyer: buyer });
    if (readErr) return reply(500, { error: readErr.message });
    const o = (rows as StoreOrder[] | null)?.[0];
    if (!o || o.gateway !== "google_play") return reply(404, { error: "MP-PAY-007: order not found" });
    if (["paid", "released", "refunded"].includes(o.status) && o.gateway_payment_id === token) {
      // already recorded; make sure it is consumed (a first consume may have failed), then the same answer
      const again = playConfig();
      if (again) {
        try {
          const { bearer, p } = await getPurchase(again, productId, token);
          if (p && p.consumptionState === 0) await consumePurchase(again, bearer, productId, token);
        } catch (e) {
          console.error("mp-store-verify re-consume", (e as Error)?.message);
        }
      }
      return reply(200, { status: o.status, licence_no: o.licence_no });
    }
    if (o.product_id !== productId) return reply(409, { error: "MP-PAY-022: the store product does not match this order" });

    const cfg = playConfig();
    if (!cfg) return reply(503, { error: "MP-PAY-030: app payments are not set up on this site yet" });
    const { bearer, p } = await getPurchase(cfg, productId, token);
    const v = playVerdict(p, orderId);
    if (!v.ok) {
      if (v.wait) return reply(200, { status: "waiting" });
      return reply(409, { error: `${v.code}: ${v.message}` });
    }

    const { data: done, error: paidErr } = await admin.rpc("mp_store_paid", {
      _order: orderId, _store: "google_play", _product_id: productId, _store_order_id: v.storeOrderId, _token: token,
      _detail: v.detail,
    });
    if (paidErr) {
      console.error("mp-store-verify mp_store_paid", paidErr.message);
      return reply(409, { error: paidErr.message });
    }
    // recorded: now consume (also acknowledges). If it fails the next call consumes it — the record stands.
    if (p?.consumptionState !== 1 && !(await consumePurchase(cfg, bearer, productId, token))) {
      console.error("mp-store-verify consume failed", orderId);
    }
    const r = (done as Array<{ status?: string; licence_no?: string | null }> | null)?.[0];
    return reply(200, { status: r?.status ?? "paid", licence_no: r?.licence_no ?? null });
  } catch (err) {
    console.error("mp-store-verify error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
