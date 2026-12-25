/**
 * POST mp-store-verify — Photo Marketplace in-app buying (SQL 20261224_8060):
 *   Android (step 6) { order_id, product_id, purchase_token }
 *   iPhone  (step 7) { order_id, product_id, transaction_id }
 *
 * As the BUYER of that app order (checked by mp_store_order). The server asks the STORE itself — Google Play
 * Developer API or Apple's App Store Server API, signed in with our own key — whether the purchase is real, for
 * this product, and made for THIS order (the order id rides in the purchase: Google's obfuscated account id,
 * Apple's appAccountToken). Only then is it recorded (mp_store_paid, service role: store fee = Admin %, the Owner's
 * split, licence, hold). Google purchases are then consumed here; the iPhone app finishes its transaction after
 * this answer. Safe to call again with the same purchase.
 *
 * Answer: { status: paid|released|refunded|waiting, licence_no? }
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { consumePurchase, getPurchase, playConfig, playVerdict } from "../_shared/googlePlay.ts";
import { appleConfig, appleVerdict, getTransaction } from "../_shared/appStore.ts";
import { isStagingLane } from "../_shared/marketLane.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLAY_TOKEN = /^[A-Za-z0-9._-]{20,700}$/;
const APPLE_ID = /^[0-9]{6,40}$/;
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
    const playToken = typeof body.purchase_token === "string" ? body.purchase_token : null;
    const appleId = typeof body.transaction_id === "string" ? body.transaction_id : null;
    const store = playToken ? "google_play" : appleId ? "app_store" : null;
    const token = playToken ?? appleId ?? "";
    if (!UUID.test(orderId) || !PRODUCT.test(productId) || !store
        || (store === "google_play" ? !PLAY_TOKEN.test(token) : !APPLE_ID.test(token))) {
      return reply(400, { error: "MP-PAY-021: not an app store purchase of this shop" });
    }

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: rows, error: readErr } = await admin.rpc("mp_store_order", { _order: orderId, _buyer: buyer });
    if (readErr) return reply(500, { error: readErr.message });
    const o = (rows as StoreOrder[] | null)?.[0];
    if (!o || o.gateway !== store) return reply(404, { error: "MP-PAY-007: order not found" });

    if (["paid", "released", "refunded"].includes(o.status) && o.gateway_payment_id === token) {
      // already recorded; a Google purchase may still need its consume (a first consume may have failed)
      const again = store === "google_play" ? playConfig() : null;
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

    // ask the store itself
    let storeOrderId: string | null;
    let detail: Record<string, unknown>;
    let consume: (() => Promise<void>) | null = null;
    if (store === "google_play") {
      const cfg = playConfig();
      if (!cfg) return reply(503, { error: "MP-PAY-030: app payments are not set up on this site yet" });
      const { bearer, p } = await getPurchase(cfg, productId, token);
      const v = playVerdict(p, orderId);
      if (!v.ok) {
        if (v.wait) return reply(200, { status: "waiting" });
        return reply(409, { error: `${v.code}: ${v.message}` });
      }
      storeOrderId = v.storeOrderId;
      detail = v.detail;
      if (p?.consumptionState !== 1) {
        consume = async () => {
          if (!(await consumePurchase(cfg, bearer, productId, token))) console.error("mp-store-verify consume failed", orderId);
        };
      }
    } else {
      const cfg = appleConfig();
      if (!cfg) return reply(503, { error: "MP-PAY-030: app payments are not set up on this site yet" });
      const v = appleVerdict(await getTransaction(cfg, token), orderId, productId, cfg.bundleId);
      if (!v.ok) return reply(409, { error: `${v.code}: ${v.message}` });
      storeOrderId = v.storeOrderId;
      detail = v.detail;
    }

    // Production never records a sandbox / TestFlight / licence-tester purchase as a sale (it would issue a free
    // licence and pay the photographer real money). A Google test purchase left unconsumed is refunded by Google.
    if (detail?.test === true && !isStagingLane()) {
      return reply(409, { error: "MP-PAY-036: test purchases are not accepted" });
    }

    const { data: done, error: paidErr } = await admin.rpc("mp_store_paid", {
      _order: orderId, _store: store, _product_id: productId, _store_order_id: storeOrderId, _token: token, _detail: detail,
    });
    if (paidErr) {
      console.error("mp-store-verify mp_store_paid", paidErr.message);
      return reply(409, { error: paidErr.message });
    }
    // recorded: a Google purchase is consumed now (also acknowledges). If it fails the next call consumes it.
    if (consume) await consume();
    const r = (done as Array<{ status?: string; licence_no?: string | null }> | null)?.[0];
    return reply(200, { status: r?.status ?? "paid", licence_no: r?.licence_no ?? null });
  } catch (err) {
    console.error("mp-store-verify error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
