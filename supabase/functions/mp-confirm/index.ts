/**
 * POST mp-confirm { order_id }   — Photo Marketplace step 4.
 *
 * As the BUYER of that order (checked by mp_order_gateway). The server READS the payment from Razorpay itself —
 * the payments of that Razorpay order — and never trusts what the browser says. A captured payment of exactly the
 * order's amount and currency is recorded with Razorpay's own fee and GST (mp_order_paid, service role): the
 * Owner's split, the licence number, the hold. Safe to call again: a recorded order answers the same; "waiting"
 * means Razorpay has no captured payment (or no fee) yet — the page asks again.
 *
 * Answer: { status: paid|released|refunded|waiting, licence_no? }
 *
 * Many photos in one payment: POST { checkout_id } → cart.ts.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { confirmCheckout } from "./cart.ts";
import { feeInOrderCurrency, razorpay, razorpayConfig, type RzpBody } from "../_shared/razorpay.ts";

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
    const uid = claims?.claims?.sub as string | undefined;
    if (claimsErr || !uid) return reply(401, { error: "MP-ORDER-001: sign in to buy" });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const checkoutId = String(body.checkout_id ?? "");
    if (UUID.test(checkoutId)) return reply(...await confirmCheckout(admin, checkoutId, uid));
    const orderId = String(body.order_id ?? "");
    if (!UUID.test(orderId)) return reply(400, { error: "MP-PAY-007: order not found" });

    const { data: rows, error: readErr } = await admin.rpc("mp_order_gateway", { _order: orderId, _buyer: uid });
    if (readErr) return reply(500, { error: readErr.message });
    const o = (rows as Array<{ status: string; licence_no: string | null; gateway_order_id: string | null; currency: string }> | null)?.[0];
    if (!o) return reply(404, { error: "MP-PAY-007: order not found" });
    if (["paid", "released", "refunded"].includes(o.status)) return reply(200, { status: o.status, licence_no: o.licence_no });
    if (!o.gateway_order_id) return reply(409, { error: "MP-PAY-013: this checkout was never started" });

    const cfg = await razorpayConfig(admin);
    if (!cfg) return reply(503, { error: "MP-PAY-010: payments are not set up on this site yet" });

    // the payments of THIS Razorpay order, read from Razorpay
    const list = await razorpay(cfg, `/v1/orders/${encodeURIComponent(o.gateway_order_id)}/payments`);
    if (!list.ok) return reply(502, { error: "MP-PAY-014: Razorpay could not be reached — try again in a minute" });
    const items: RzpBody[] = Array.isArray(list.json?.items) ? list.json.items : [];
    let pay: RzpBody | null = items.find((p) => p?.status === "captured") ?? null;
    const authorized = pay ? null : items.find((p) => p?.status === "authorized") ?? null;
    if (!pay && !authorized) return reply(200, { status: "waiting" });

    // Fresh checks at the moment of payment (hardening 25 Dec): the photo must still be on sale, the seller still
    // approved, the coupon still valid and the buyer must not already own this licence. A late payment for a photo
    // taken down meanwhile is never turned into a licence: a captured payment is refunded in full, an authorised one
    // is simply never captured (Razorpay releases it), and the order is closed so it can never be paid again.
    const { data: pre, error: preErr } = await admin.rpc("mp_order_precheck", { _order: orderId });
    if (preErr) return reply(500, { error: preErr.message });
    if (pre !== "ok") {
      const target = (pay ?? authorized) as RzpBody;
      const targetId = String(target.id);
      if (pay) {
        const now = await razorpay(cfg, `/v1/payments/${encodeURIComponent(targetId)}`);
        const p = now.ok ? now.json : pay;
        if (Number(p?.amount_refunded ?? 0) < Number(p?.amount ?? 0)) {
          const rf = await razorpay(cfg, `/v1/payments/${encodeURIComponent(targetId)}/refund`, {
            method: "POST", body: JSON.stringify({ notes: { reason: `marketplace: ${String(pre)}`.slice(0, 250) } }),
          });
          if (!rf.ok) {
            console.error("mp-confirm refund failed", orderId, rf.status);
            return reply(502, { error: "MP-PAY-017: this sale can no longer go ahead and the refund did not go through yet — try again in a minute or contact support" });
          }
        }
      }
      const { error: voidErr } = await admin.rpc("mp_order_void", { _order: orderId, _payment_ref: targetId, _reason: String(pre) });
      if (voidErr) console.error("mp-confirm mp_order_void", orderId, voidErr.message);
      return reply(409, { status: "refused", error: `MP-PAY-018: this photo can no longer be sold to you (${String(pre)}) — your money is returned` });
    }

    if (!pay && authorized) {
      const cap = await razorpay(cfg, `/v1/payments/${encodeURIComponent(String(authorized.id))}/capture`, {
        method: "POST", body: JSON.stringify({ amount: authorized.amount, currency: authorized.currency }),
      });
      if (!cap.ok) return reply(502, { error: "MP-PAY-015: the payment could not be captured — try again in a minute" });
      pay = cap.json;
      if (!pay?.id) return reply(502, { error: "MP-PAY-015: the payment could not be captured — try again in a minute" });
    }
    if (!pay) return reply(200, { status: "waiting" });
    // the fee is reported with the captured payment; read it fresh
    const payId = String(pay.id);
    const fresh = await razorpay(cfg, `/v1/payments/${encodeURIComponent(payId)}`);
    if (fresh.ok && fresh.json?.id === payId) pay = fresh.json;

    if (pay.order_id !== o.gateway_order_id) return reply(409, { error: "MP-PAY-003: the payment belongs to another Razorpay order" });
    if (String(pay.currency).toUpperCase() !== String(o.currency).toUpperCase()) {
      return reply(409, { error: "MP-PAY-016: the payment was made in another currency — contact support" });
    }
    const fee = feeInOrderCurrency(pay);
    if (!fee) return reply(200, { status: "waiting" });

    const { data: done, error: paidErr } = await admin.rpc("mp_order_paid", {
      _order: orderId,
      _gateway_order_id: o.gateway_order_id,
      _payment_id: payId,
      _paid_minor: Number(pay.amount),
      _fee_minor: fee.fee,
      _tax_minor: fee.tax,
      _detail: {
        method: pay.method ?? null, international: pay.international ?? null, fee_raw: pay.fee ?? null,
        tax_raw: pay.tax ?? null, base_amount: pay.base_amount ?? null, base_currency: pay.base_currency ?? null,
      },
    });
    if (paidErr && /MP-PAY-040/.test(paidErr.message)) {
      // the sale became impossible between the check above and now (e.g. a takedown that very second): the money
      // was captured, so it goes back in full and the order is closed — never a charge without a licence.
      const rf = await razorpay(cfg, `/v1/payments/${encodeURIComponent(payId)}/refund`, {
        method: "POST", body: JSON.stringify({ notes: { reason: "marketplace: changed during payment" } }),
      });
      if (!rf.ok) {
        console.error("mp-confirm late refund failed", orderId, rf.status);
        return reply(502, { error: "MP-PAY-017: this sale can no longer go ahead and the refund did not go through yet — try again in a minute or contact support" });
      }
      const { error: voidErr } = await admin.rpc("mp_order_void", { _order: orderId, _payment_ref: payId, _reason: "changed_during_payment" });
      if (voidErr) console.error("mp-confirm mp_order_void", orderId, voidErr.message);
      return reply(409, { status: "refused", error: "MP-PAY-018: this photo can no longer be sold to you — your money is returned" });
    }
    if (paidErr) {
      console.error("mp-confirm mp_order_paid", paidErr.message);
      return reply(409, { error: paidErr.message });
    }
    const r = (done as Array<{ status?: string; licence_no?: string | null }> | null)?.[0];
    return reply(200, { status: r?.status ?? "paid", licence_no: r?.licence_no ?? null });
  } catch (err) {
    console.error("mp-confirm error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
