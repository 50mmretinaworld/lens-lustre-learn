/**
 * Razorpay for the Photo Marketplace (step 4, SQL 20261224_8040) — ONE place that reads the keys and talks to the
 * Razorpay API. The keys live where the Wallet's live: site_settings.payment_gateways.razorpay (service role only).
 *
 * The rule for money: the server never trusts what a browser says was paid. It reads the payment from Razorpay
 * itself (amount, currency, status, fee, tax) and only then records the sale.
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { RzpBody } from "./razorpayFee.ts";
import { razorpayKeyFitsLane } from "./marketLane.ts";

export { feeInOrderCurrency, type RzpBody } from "./razorpayFee.ts";

export interface RazorpayConfig {
  key_id: string;
  key_secret: string;
}

export async function razorpayConfig(admin: SupabaseClient): Promise<RazorpayConfig | null> {
  const { data } = await admin.from("site_settings").select("value").eq("key", "payment_gateways").maybeSingle();
  const cfg = (data?.value as { razorpay?: { enabled?: boolean; key_id?: unknown; key_secret?: unknown } } | null)?.razorpay;
  if (!cfg?.enabled || typeof cfg.key_id !== "string" || typeof cfg.key_secret !== "string" || !cfg.key_id || !cfg.key_secret) {
    return null;
  }
  // Lane rule: staging never takes real money, production never records a test payment as a sale.
  if (!razorpayKeyFitsLane(cfg.key_id)) {
    console.error("razorpay: the key does not fit this lane (staging needs rzp_test_, production rzp_live_) — payments refused");
    return null;
  }
  return { key_id: cfg.key_id, key_secret: cfg.key_secret };
}

/** One Razorpay API call (10 s). Answers { ok, status, json } — never throws on an HTTP error. */
export async function razorpay(cfg: RazorpayConfig, path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; json: RzpBody | null }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(`https://api.razorpay.com${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { Authorization: `Basic ${btoa(`${cfg.key_id}:${cfg.key_secret}`)}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    let json: RzpBody | null = null;
    try { json = (await res.json()) as RzpBody; } catch { json = null; }
    return { ok: res.ok, status: res.status, json };
  } finally {
    clearTimeout(t);
  }
}
