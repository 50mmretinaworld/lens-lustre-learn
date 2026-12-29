/**
 * mp-confirm { checkout_id } — one payment for many photos (SQL 20261229_8240).
 *
 * The same rules as one photo: the server reads the payment from Razorpay, checks again that the photos can be sold, and only
 * then writes licences. A photo that went off sale meanwhile gets no licence and its money goes back as a part refund; when
 * nothing can be sold, the whole payment goes back. Safe to call again at every step.
 *
 * Answer: { status: paid|waiting|refused, sold, back_minor }
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { feeInOrderCurrency, razorpay, razorpayConfig, type RzpBody } from "../_shared/razorpay.ts";

type Cfg = NonNullable<Awaited<ReturnType<typeof razorpayConfig>>>;
type Answer = [number, Record<string, unknown>];
interface Row {
  status: string; gateway_order_id: string | null; currency: string; due_minor: number; back_minor: number; back_done: boolean;
  payment_id: string | null; sold: number;
}

/** Sends money back once: Razorpay is asked first whether a refund with this checkout's name exists already. */
async function refund(cfg: Cfg, paymentId: string, checkoutId: string, amount: number | null, reason: string): Promise<string | null> {
  const path = `/v1/payments/${encodeURIComponent(paymentId)}`;
  const old = await razorpay(cfg, `${path}/refunds`);
  if (!old.ok) return null;
  const mine = (Array.isArray(old.json?.items) ? old.json.items as RzpBody[] : [])
    .find((r) => r?.notes?.mp_checkout === checkoutId && r?.status !== "failed");
  if (mine) return String(mine.id);
  const r = await razorpay(cfg, `${path}/refund`, {
    method: "POST", body: JSON.stringify({ ...(amount === null ? {} : { amount }), notes: { mp_checkout: checkoutId, reason: `marketplace: ${reason}`.slice(0, 250) } }),
  });
  return r.ok && typeof r.json?.id === "string" ? r.json.id : null;
}

export async function confirmCheckout(admin: SupabaseClient, checkoutId: string, buyer: string): Promise<Answer> {
  const { data: rows, error: readErr } = await admin.rpc("mp_checkout_gateway", { _checkout: checkoutId, _buyer: buyer });
  if (readErr) return [500, { error: readErr.message }];
  const k = (rows as Row[] | null)?.[0];
  if (!k) return [404, { error: "MP-PAY-007: order not found" }];
  if (k.status === "void") return [409, { status: "refused", error: "MP-PAY-018: these photos can no longer be sold to you — your money is returned" }];

  const cfg = await razorpayConfig(admin);
  if (!cfg) return [503, { error: "MP-PAY-010: payments are not set up on this site yet" }];

  /** The licences are written; what is left is the money of photos that went off sale. */
  const finish = async (paymentId: string, sold: number, back: number, done: boolean): Promise<Answer> => {
    if (back > 0 && !done) {
      const { data: mayI } = await admin.rpc("mp_checkout_back", { _checkout: checkoutId, _refund_ref: null });
      if (mayI) {
        const id = await refund(cfg, paymentId, checkoutId, back, "photo no longer on sale");
        // not through yet: My purchases asks again (mp_my_unconfirmed), nothing is lost
        if (id) await admin.rpc("mp_checkout_back", { _checkout: checkoutId, _refund_ref: id });
        else console.error("mp-confirm part refund failed", checkoutId);
      }
    }
    if (sold === 0) return [409, { status: "refused", error: "MP-PAY-018: these photos can no longer be sold to you — your money is returned" }];
    return [200, { status: "paid", sold, back_minor: back }];
  };
  if (k.status === "paid") return finish(String(k.payment_id), Number(k.sold), Number(k.back_minor), k.back_done);
  if (!k.gateway_order_id) return [409, { error: "MP-PAY-013: this checkout was never started" }];

  const list = await razorpay(cfg, `/v1/orders/${encodeURIComponent(k.gateway_order_id)}/payments`);
  if (!list.ok) return [502, { error: "MP-PAY-014: Razorpay could not be reached — try again in a minute" }];
  const items: RzpBody[] = Array.isArray(list.json?.items) ? list.json.items : [];
  let pay: RzpBody | null = items.find((p) => p?.status === "captured") ?? null;
  const authorized = pay ? null : items.find((p) => p?.status === "authorized") ?? null;
  if (!pay && !authorized) return [200, { status: "waiting" }];

  const { data: can, error: preErr } = await admin.rpc("mp_checkout_precheck", { _checkout: checkoutId });
  if (preErr) return [500, { error: preErr.message }];
  if (Number(can) === 0) {
    // nothing left to sell: a captured payment goes back in full, an authorised one is never captured
    const target = String((pay ?? authorized)?.id);
    if (pay && !(await refund(cfg, target, checkoutId, null, "photos no longer on sale"))) {
      return [502, { error: "MP-PAY-017: this sale can no longer go ahead and the refund did not go through yet — try again in a minute or contact support" }];
    }
    const { error: voidErr } = await admin.rpc("mp_checkout_void", { _checkout: checkoutId, _payment_ref: target, _reason: "nothing_left_to_sell" });
    if (voidErr) console.error("mp-confirm mp_checkout_void", checkoutId, voidErr.message);
    return [409, { status: "refused", error: "MP-PAY-018: these photos can no longer be sold to you — your money is returned" }];
  }

  if (!pay && authorized) {
    const cap = await razorpay(cfg, `/v1/payments/${encodeURIComponent(String(authorized.id))}/capture`, {
      method: "POST", body: JSON.stringify({ amount: authorized.amount, currency: authorized.currency }),
    });
    if (!cap.ok || !cap.json?.id) return [502, { error: "MP-PAY-015: the payment could not be captured — try again in a minute" }];
    pay = cap.json;
  }
  const payId = String(pay!.id);
  const fresh = await razorpay(cfg, `/v1/payments/${encodeURIComponent(payId)}`);
  const p = (fresh.ok && fresh.json?.id === payId ? fresh.json : pay) as RzpBody;
  if (p.order_id !== k.gateway_order_id) return [409, { error: "MP-PAY-003: the payment belongs to another Razorpay order" }];
  if (String(p.currency).toUpperCase() !== String(k.currency).toUpperCase()) {
    return [409, { error: "MP-PAY-016: the payment was made in another currency — contact support" }];
  }
  const fee = feeInOrderCurrency(p);
  if (!fee) return [200, { status: "waiting" }];

  const { data: done, error: paidErr } = await admin.rpc("mp_checkout_paid", {
    _checkout: checkoutId, _gateway_order_id: k.gateway_order_id, _payment_id: payId, _paid_minor: Number(p.amount),
    _fee_minor: fee.fee, _tax_minor: fee.tax,
    _detail: {
      method: p.method ?? null, international: p.international ?? null, fee_raw: p.fee ?? null,
      tax_raw: p.tax ?? null, base_amount: p.base_amount ?? null, base_currency: p.base_currency ?? null,
    },
  });
  if (paidErr) {
    console.error("mp-confirm mp_checkout_paid", checkoutId, paidErr.message);
    return [409, { error: paidErr.message }];
  }
  const d = (done ?? {}) as { sold?: number; back_minor?: number; back_done?: boolean };
  return finish(payId, Number(d.sold ?? 0), Number(d.back_minor ?? 0), d.back_done === true);
}
