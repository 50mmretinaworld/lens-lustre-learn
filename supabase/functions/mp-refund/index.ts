/**
 * POST mp-refund { order_id, reason }   — Photo Marketplace, Admin → Orders → "Give the money back" (SQL 20261229_8270).
 *
 * ADMIN ONLY, checked twice: the caller's JWT must be valid here, and admin_mp_refund_ask runs AS THE CALLER, so the
 * database refuses anybody who is not an admin (mp_require_admin). That call also claims the order ONCE
 * (mp_order_refunds) and answers the Razorpay payment id and THIS order's amount — never an amount from the browser.
 *
 * The money step, with the server's own Razorpay keys (razorpayConfig: the lane rule refuses a key that does not fit the
 * site, so staging with a live key gives no refund at all):
 *   1. GET  /v1/payments/{payment}/refunds — a refund whose notes.mp_order is this order already exists → it is used,
 *      nothing is refunded twice (e.g. the answer of an earlier try was lost).
 *   2. POST /v1/payments/{payment}/refund  { amount: this order's paid_minor, notes: { mp_order, reason } }
 *      Several orders may share one payment (the cart): each order gives back only its own part (a part refund).
 *   3. mp_refund_done (service role): the order is refunded (licence stops, the photographer's share is kept back or
 *      taken from the Wallet), or the request is marked failed and may be asked again.
 * The Razorpay webhook (refund.processed) also calls mp_refund_done for a refund that names its order.
 *
 * Answer: { status: "refunded" | "already_refunded", refund_id?, amount_minor?, currency? }
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { razorpay, razorpayConfig, type RzpBody } from "../_shared/razorpay.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

Deno.serve(async (req) => {
  const headers = getSecureHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

  try {
    if (req.method !== "POST") return reply(405, { error: "POST only" });
    const auth = req.headers.get("Authorization");
    if (!auth?.startsWith("Bearer ")) return reply(401, { error: "MP-ADMIN-001: admins only" });
    const url = Deno.env.get("SUPABASE_URL")!;
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims, error: claimsErr } = await user.auth.getClaims(auth.slice(7));
    if (claimsErr || !claims?.claims?.sub) return reply(401, { error: "MP-ADMIN-001: admins only" });

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const orderId = String(body.order_id ?? "");
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!UUID.test(orderId)) return reply(400, { error: "MP-PAY-007: order not found" });

    // 1 · as the admin: check and claim the order once (the database refuses anybody else)
    const { data: ask, error: askErr } = await user.rpc("admin_mp_refund_ask", { _order: orderId, _note: reason });
    if (askErr) return reply(/MP-ADMIN-001/.test(askErr.message) ? 403 : 409, { error: askErr.message });
    const a = ask as { state?: string; payment_id?: string; amount_minor?: number; currency?: string } | null;
    if (a?.state === "done") return reply(200, { status: "already_refunded" });
    if (a?.state !== "go" || !a.payment_id || !(Number(a.amount_minor) > 0)) return reply(500, { error: "MP-REFUND-023: the order could not be read" });

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const failed = async (status: number, words: string, detail: string) => {
      const { error } = await admin.rpc("mp_refund_done", { _order: orderId, _refund_id: null, _ok: false, _error: detail.slice(0, 300) });
      if (error) console.error("mp-refund mp_refund_done (failed)", orderId, error.message);
      return reply(status, { error: words });
    };

    const cfg = await razorpayConfig(admin);
    if (!cfg) return failed(503, "MP-REFUND-024: payments are not set up on this site, so no money can be given back here", "no Razorpay key for this site");

    const pay = encodeURIComponent(a.payment_id);
    // 2 · a refund made for this order before (an earlier answer that was lost) is used, never a second one
    const before = await razorpay(cfg, `/v1/payments/${pay}/refunds?count=100`);
    if (!before.ok) return failed(502, "MP-REFUND-025: Razorpay could not be reached. Try again in a minute", `list ${before.status}`);
    const items: RzpBody[] = Array.isArray(before.json?.items) ? before.json.items : [];
    let refund: RzpBody | null = items.find((r) => r?.notes?.mp_order === orderId && r?.status !== "failed") ?? null;

    if (!refund) {
      const made = await razorpay(cfg, `/v1/payments/${pay}/refund`, {
        method: "POST",
        body: JSON.stringify({ amount: Number(a.amount_minor), notes: { mp_order: orderId, reason: (reason || "marketplace").slice(0, 250) } }),
      });
      if (!made.ok || !made.json?.id) {
        const why = String(made.json?.error?.description ?? "").slice(0, 200);
        return failed(502, `MP-REFUND-026: Razorpay did not give the money back${why ? `: ${why}` : ""}`, `refund ${made.status} ${why}`);
      }
      refund = made.json;
    }

    // 3 · record it: the order is refunded
    const refundId = String(refund.id);
    const { data: done, error: doneErr } = await admin.rpc("mp_refund_done", { _order: orderId, _refund_id: refundId, _ok: true, _error: null });
    if (doneErr) {
      // the money IS on its way back; the webhook (refund.processed) records it if this failed
      console.error("mp-refund mp_refund_done", orderId, doneErr.message);
      return reply(200, { status: "refunded", refund_id: refundId, amount_minor: Number(a.amount_minor), currency: a.currency, note: "recorded later" });
    }
    return reply(200, { status: done === "already_refunded" ? "already_refunded" : "refunded", refund_id: refundId, amount_minor: Number(a.amount_minor), currency: a.currency });
  } catch (err) {
    console.error("mp-refund error:", (err as Error)?.message);
    return reply(500, { error: "Internal error" });
  }
});
