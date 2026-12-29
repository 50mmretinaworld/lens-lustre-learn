/**
 * POST mp-checkout { photo_id, licence: standard|extended, currency: inr|usd }   — Photo Marketplace step 4.
 *
 * As the BUYER, mp_order_place (SQL 8040) reads the price from the photo and makes (or reuses) the order: a price
 * sent by the browser is never used. This function then asks Razorpay for an order of exactly that amount and
 * currency and ties the two together (mp_order_attach, service role). The browser opens Razorpay Checkout with the
 * answer; mp-confirm records the payment afterwards.
 *
 * Many photos in one payment (SQL 20261229_8240): POST { items: [{ photo, licence }], currency, coupon?, expect } —
 * mp_checkout_place decides the sum; when it is not the sum the buyer saw (expect, smallest unit) nothing is made.
 * Answer: the same, with checkout_id and photos in place of order_id.
 *
 * Answer: { order_id, key_id, razorpay_order_id, amount, currency, title }
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { razorpay, razorpayConfig } from "../_shared/razorpay.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
    if (claimsErr || !claims?.claims?.sub) return reply(401, { error: "MP-ORDER-001: sign in to buy" });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const photo = String(body.photo_id ?? "");
    const licence = String(body.licence ?? "");
    const currency = String(body.currency ?? "");
    // step 5 (SQL 8050): an optional coupon code — the database checks it (accepted by this photographer, dates, caps)
    const coupon = typeof body.coupon === "string" && /^[A-Za-z0-9]{1,20}$/.test(body.coupon) ? body.coupon.toUpperCase() : null;
    const many = Array.isArray(body.items);
    if (!many && !UUID.test(photo)) return reply(400, { error: "MP-ORDER-008: this photo is not for sale" });

    // 1 · the database decides the price, as the buyer
    let placed;
    if (many) {
      const items = (body.items as unknown[]).slice(0, 301).map((i) => {
        const v = (i ?? {}) as Record<string, unknown>;
        return { photo: String(v.photo ?? ""), licence: String(v.licence ?? "") };
      });
      if (items.length > 300 || !Number.isSafeInteger(body.expect)) return reply(400, { error: "MP-CART-002: choose 1 to 300 photos and a currency" });
      placed = await user.rpc("mp_checkout_place", { _items: items, _currency: currency, _coupon: coupon, _expect_minor: body.expect });
    } else {
      placed = await user.rpc("mp_order_place", { _photo: photo, _licence: licence, _currency: currency, _coupon: coupon });
    }
    if (placed.error) return reply(400, { error: placed.error.message });
    const o = (placed.data as Array<{ order_id?: string; checkout_id?: string; photos?: number; amount_minor: number; currency: string; gateway_order_id: string | null; title: string }> | null)?.[0];
    const ref = many ? o?.checkout_id : o?.order_id;
    if (!o || !ref) return reply(500, { error: "MP-ORDER-009: the order was not made" });

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const cfg = await razorpayConfig(admin);
    if (!cfg) return reply(503, { error: "MP-PAY-010: payments are not set up on this site yet" });

    // 2 · one Razorpay order for exactly that amount (a reused checkout keeps its Razorpay order)
    let gatewayOrder: string | null = o.gateway_order_id ?? null;
    if (!gatewayOrder) {
      const r = await razorpay(cfg, "/v1/orders", {
        method: "POST",
        body: JSON.stringify({
          amount: Number(o.amount_minor),
          currency: String(o.currency).toUpperCase(),
          receipt: `mp_${ref}`.slice(0, 40),
          notes: many ? { mp_checkout: ref } : { mp_order: ref },
        }),
      });
      if (!r.ok || typeof r.json?.id !== "string") {
        console.error("mp-checkout razorpay order", r.status, r.json?.error?.description);
        return reply(502, { error: `MP-PAY-011: Razorpay could not start the payment${r.json?.error?.description ? ` (${r.json.error.description})` : ""}` });
      }
      if (Number(r.json.amount) !== Number(o.amount_minor) || String(r.json.currency).toUpperCase() !== String(o.currency).toUpperCase()) {
        return reply(502, { error: "MP-PAY-012: Razorpay answered another amount — nothing was charged" });
      }
      gatewayOrder = r.json.id as string;
      const { error: attachErr } = await admin.rpc(many ? "mp_checkout_attach" : "mp_order_attach",
        { [many ? "_checkout" : "_order"]: ref, _gateway_order_id: gatewayOrder });
      if (attachErr) return reply(409, { error: attachErr.message });
    }

    return reply(200, {
      ...(many ? { checkout_id: ref, photos: Number(o.photos) } : { order_id: ref }),
      key_id: cfg.key_id,             // the publishable key; the secret never leaves the server
      razorpay_order_id: gatewayOrder,
      amount: Number(o.amount_minor),
      currency: String(o.currency).toUpperCase(),
      title: o.title,
    });
  } catch (err) {
    console.error("mp-checkout error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
