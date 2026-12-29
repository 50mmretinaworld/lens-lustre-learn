/**
 * Photo Marketplace step 5 — coupons (SQL 20261224_8050), in ONE place.
 *
 * Owner's rule: 50mm suggests a coupon → a photographer accepts it → buyers can use it on THAT photographer's
 * photos. The discount comes only out of the photographer's share; 50mm's commission stays a % of the shown price.
 * Every check (dates, accepted, largest coupon, share never below zero, use limit) is in the database
 * (mp_coupon_pick); the screens only show what it answers.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Currency, Licence } from "./money";

const db = supabase as unknown as SupabaseClient;

export const COUPON_RE = /^[A-Z0-9]{4,20}$/;
export const cleanCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);

export interface Quote { code: string; pct: number; shown_minor: number; due_minor: number }
export interface MyCoupon {
  id: string; code: string; pct: number; starts_at: string; ends_at: string; note: string | null;
  accepted: boolean | null; my_uses: number;
}
export interface AdminCoupon {
  id: string; code: string; pct: number; starts_at: string; ends_at: string; max_uses: number | null; note: string | null;
  ended_at: string | null; created_at: string; accepted: number; declined: number; uses: number;
  /** The benefit in a few words, for buyers. */
  offer: string | null;
  /** Shown to buyers on the photo page; false = only who knows the code can use it. */
  listed: boolean;
}
/** A code a buyer can really use on one photo (SQL 20261229_8220). */
export interface ShopCoupon { code: string; pct: number; offer: string | null; ends_at: string }

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}
const num = <T>(r: Record<string, unknown>, keys: string[]): T => {
  const o: Record<string, unknown> = { ...r };
  for (const k of keys) if (o[k] != null) o[k] = Number(o[k]);
  return o as T;
};

/** "What would I pay with this code?" — the same checks as buying. */
export async function quoteCoupon(photoId: string, licence: Licence, currency: Currency, code: string): Promise<Quote> {
  const { data, error } = await db.rpc("mp_coupon_quote", { _photo: photoId, _licence: licence, _currency: currency, _code: cleanCode(code) });
  fail(error);
  const r = (data as Record<string, unknown>[] | null)?.[0];
  if (!r) throw new Error("MP-COUPON-001: this coupon code is not valid");
  return num<Quote>(r, ["pct", "shown_minor", "due_minor"]);
}

/** The codes that work on this photo now, the largest first. Only extra: a failure shows no list, the box still works. */
export async function shopCoupons(photoId: string, currency: Currency): Promise<ShopCoupon[]> {
  const { data, error } = await db.rpc("mp_shop_coupons", { _photo: photoId, _currency: currency });
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => num<ShopCoupon>(r, ["pct"]));
}
/** What a coupon takes off, in the smallest unit (the same sum as the database: mp_order_place rounds the discount down). */
export const couponSaves = (shownMinor: number, pct: number) => Math.floor((shownMinor * pct) / 100);
/** Razorpay takes no payment under ₹1. */
export const RAZORPAY_LEAST = 100;

export async function myCoupons(): Promise<MyCoupon[]> {
  const { data, error } = await db.rpc("mp_my_coupons");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => num<MyCoupon>(r, ["pct", "my_uses"]));
}

export async function decideCoupon(couponId: string, accept: boolean): Promise<void> {
  const { error } = await db.rpc("mp_coupon_decide", { _coupon: couponId, _accept: accept });
  fail(error);
}

export async function adminCoupons(): Promise<AdminCoupon[]> {
  const { data, error } = await db.rpc("admin_mp_coupons");
  fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => num<AdminCoupon>(r, ["pct", "max_uses", "accepted", "declined", "uses"]));
}

/** What may change while a coupon runs. The code and the % never do: photographers said yes to those. */
export async function setCoupon(couponId: string, patch: { offer?: string; listed?: boolean; ends_at?: string; max_uses?: number | null }): Promise<void> {
  const { error } = await db.rpc("admin_mp_coupon_set", { _coupon: couponId, _patch: patch });
  fail(error);
}

export async function saveCoupon(c: { code: string; pct: number; startsAt: string | null; endsAt: string; maxUses: number | null; note: string }): Promise<string> {
  const { data, error } = await db.rpc("admin_mp_coupon_save", {
    _code: cleanCode(c.code), _pct: c.pct, _starts_at: c.startsAt, _ends_at: c.endsAt, _max_uses: c.maxUses, _note: c.note.trim() || null,
  });
  fail(error);
  return String(data);
}

export async function endCoupon(couponId: string): Promise<void> {
  const { error } = await db.rpc("admin_mp_coupon_end", { _coupon: couponId });
  fail(error);
}

/**
 * The Owner's example for a coupon (smallest units): price shown 100, coupon 20 %, fee as a % of what is paid.
 * photographer = (paid − fee) − commission% × shown. Only for the explanation on screen — the database does the real sum.
 */
export function couponExample(shownMinor: number, couponPct: number, commissionPct: number, feePct: number) {
  const paid = shownMinor - Math.floor((shownMinor * couponPct) / 100);
  const fee = Math.round((paid * feePct) / 100);
  const commission = Math.round((shownMinor * commissionPct) / 100);
  return { paid, fee, commission, photographer: paid - fee - commission };
}
