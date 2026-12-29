/**
 * Photo Marketplace · Razorpay webhook (hardening 25 Dec, SQL 20261225_8080).
 *
 * Razorpay tells us when money goes BACK to a buyer outside our own screens: a full refund made in the Razorpay
 * dashboard, or a card dispute (chargeback) the merchant lost. Each such marketplace sale is reversed through
 * mp_order_reverse (service role only, safe to call twice): the licence stops downloading and the photographer's
 * share is taken back from the hold (or from the Wallet; a shortfall is written to the admin's activity log).
 *
 * TRUST: nothing in the message is believed unless its X-Razorpay-Signature is the HMAC-SHA256 of the exact raw
 * body with the webhook secret the admin saved (Admin → Wallet → Razorpay → "Webhook Secret"). No secret saved →
 * 503 and nothing happens. Payments that are not marketplace sales (Wallet top-ups share the account) are ignored.
 *
 * A refund made from Admin → Orders (mp-refund, SQL 20261229_8270) carries notes.mp_order: that order is recorded by
 * mp_refund_done, also when the refund is only a part of a payment several orders share.
 *
 * Razorpay → Settings → Webhooks: URL https://<project>.supabase.co/functions/v1/mp-razorpay-webhook,
 * events refund.processed and payment.dispute.lost.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_BODY = 200_000;

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Entity = { id?: string; order_id?: string; payment_id?: string; amount?: number; amount_refunded?: number; status?: string; notes?: Record<string, string | undefined> };

Deno.serve(async (req) => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    if (req.method !== "POST") return reply(405, { error: "POST only" });
    const raw = await req.text();
    if (!raw || raw.length > MAX_BODY) return reply(413, { error: "bad size" });
    const signature = (req.headers.get("x-razorpay-signature") ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(signature)) return reply(401, { error: "unsigned" });

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data } = await admin.from("site_settings").select("value").eq("key", "payment_gateways").maybeSingle();
    const secret = (data?.value as { razorpay?: { webhook_secret?: unknown } } | null)?.razorpay?.webhook_secret;
    if (typeof secret !== "string" || secret.length < 8) return reply(503, { error: "webhook not set up" });
    if (!sameText(await hmacHex(secret, raw), signature)) return reply(401, { error: "bad signature" });

    let ev: { event?: string; payload?: { payment?: { entity?: Entity }; refund?: { entity?: Entity }; dispute?: { entity?: Entity } } };
    try { ev = JSON.parse(raw); } catch { return reply(400, { error: "bad json" }); }
    const event = String(ev.event ?? "");
    const payment = ev.payload?.payment?.entity ?? {};

    let paymentId = "";
    let reason = "";
    if (event === "refund.processed") {
      const refund = ev.payload?.refund?.entity ?? {};
      paymentId = String(refund.payment_id ?? payment.id ?? "");
      // a refund made from Admin → Orders (mp-refund, SQL 8270) names its order: that order, and only it, is refunded,
      // also when it is a part of a payment shared by several orders (the cart)
      const named = String(refund.notes?.mp_order ?? "");
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(named) && /^rfnd_[A-Za-z0-9]{6,40}$/.test(String(refund.id ?? ""))) {
        const { data: res, error: doneErr } = await admin.rpc("mp_refund_done", { _order: named, _refund_id: String(refund.id), _ok: true, _error: null });
        if (doneErr) console.error("mp-razorpay-webhook mp_refund_done", named, doneErr.message);   // before 8270: go on as before
        else if (res !== "no_request") return reply(200, { order: named, result: res });
      }
      // only a FULL refund ends the licence; a part refund is a goodwill gesture the admin records by hand
      const full = Number(payment.amount ?? 0) > 0 && Number(payment.amount_refunded ?? 0) >= Number(payment.amount ?? 0);
      if (!full) return reply(200, { ignored: "part refund" });
      reason = `refund ${String(refund.id ?? "").slice(0, 40)}`;
    } else if (event === "payment.dispute.lost") {
      paymentId = String(payment.id ?? ev.payload?.dispute?.entity?.payment_id ?? "");
      reason = `dispute lost ${String(ev.payload?.dispute?.entity?.id ?? "").slice(0, 40)}`;
    } else {
      return reply(200, { ignored: event || "no event" });
    }
    if (!/^pay_[A-Za-z0-9]{6,40}$/.test(paymentId)) return reply(200, { ignored: "no payment id" });

    // one payment can hold many photos (cart, SQL 20261229_8240): every licence of it ends
    const { data: found, error: findErr } = await admin.rpc("mp_orders_by_gateway", {
      _payment_id: paymentId, _gateway_order_id: payment.order_id ?? null,
    });
    if (findErr) { console.error("mp-razorpay-webhook find", findErr.message); return reply(500, { error: "lookup failed" }); }
    const orders = (found ?? []) as string[];
    if (!orders.length) return reply(200, { ignored: "not a marketplace sale" });

    const results: Record<string, unknown> = {};
    let failed = false;
    for (const orderId of orders) {
      const { data: res, error: revErr } = await admin.rpc("mp_order_reverse", { _order: orderId, _gateway_ref: paymentId, _reason: reason });
      if (revErr) { console.error("mp-razorpay-webhook reverse", orderId, revErr.message); failed = true; } else results[orderId] = res;
    }
    // Razorpay sends the event again after a 500; an order that is reversed already answers "already_refunded"
    return failed ? reply(500, { error: "reverse failed" }) : reply(200, { orders: results });
  } catch (err) {
    console.error("mp-razorpay-webhook error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
