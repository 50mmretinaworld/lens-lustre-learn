/**
 * Photo Marketplace — the cart (Owner, 29 Dec 2026; SQL 20261229_8240), in ONE place.
 *
 * A member keeps up to 300 photos, each with its licence. The chosen ones are paid once (webBuy.ts buyMany); every photo still
 * becomes its own licence. Prices, coupons and "can it be sold to you" are answered by the database (mp_basket_quote); the
 * sums below only show the same thing without waiting for it.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useAuth } from "@/hooks/core/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { couponSaves, RAZORPAY_LEAST } from "./coupons";
import { licencePrice, priceToMinor, type Currency, type Licence, type PricePairs } from "./money";

const db = supabase as unknown as SupabaseClient;
export const CART_MOST = 300;

export interface CartItem extends PricePairs {
  photo_id: string;
  licence: Licence;
  chosen: boolean;
  added_at: string;
  /** gone: not on sale any more · sold_out: shown in the shop, cannot be bought · owned: this licence is yours already · own: your own photo */
  state: "ok" | "gone" | "sold_out" | "owned" | "own";
  title: string;
  preview_key: string | null;
  preview_w: number | null;
  preview_h: number | null;
  seller_id: string;
  seller_name: string | null;
  seller_handle: string | null;
  /** The prices of the day it was put into the cart. */
  seen_std: number | null;
  seen_ext: number | null;
  seen_std_usd: number | null;
  seen_ext_usd: number | null;
}
export interface BasketItem { photo: string; licence: Licence }
export interface BasketCoupon { code: string; pct: number; offer: string | null; ends_at: string; save: number; photos: number }
export interface BasketQuote {
  shown: number;
  due: number;
  lines: { photo: string; shown: number | null; due: number | null; problem: "gone" | "own" | "owned" | "currency" | null }[];
  coupons: BasketCoupon[];
}

function answer<T>({ data, error }: { data: unknown; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data as T;
}

const KEY = ["marketplace", "cart"] as const;
export const cartIds = async () => answer<string[] | null>(await db.rpc("mp_cart_ids")) ?? [];
export const cartList = async () => answer<CartItem[] | null>(await db.rpc("mp_cart_list")) ?? [];
/** Answers how many photos the cart holds now. */
export const cartPut = async (photo: string, licence: Licence) => Number(answer(await db.rpc("mp_cart_put", { _photo: photo, _licence: licence })));
export const cartChange = async (photos: string[], change: { licence?: Licence; chosen?: boolean }) =>
  answer<number>(await db.rpc("mp_cart_change", { _photos: photos, _licence: change.licence ?? null, _chosen: change.chosen ?? null }));
export const cartDrop = async (photos: string[]) => answer<number>(await db.rpc("mp_cart_drop", { _photos: photos }));
export const basketQuote = async (items: BasketItem[], currency: Currency, coupon: string | null) =>
  answer<BasketQuote>(await db.rpc("mp_basket_quote", { _items: items, _currency: currency, _coupon: coupon }));

/** The photos in my cart (only their ids: the + cart button of every photo page asks for this). */
export function useCartIds(on = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: [...KEY, "ids", user?.id], queryFn: cartIds, enabled: on && !!user, staleTime: 60_000, retry: false });
}
export function useCart(on = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: [...KEY, "list", user?.id], queryFn: cartList, enabled: on && !!user, staleTime: 15_000 });
}
/** Change what the page shows at once, or ask the database again. */
export function useCartStore() {
  const { user } = useAuth();
  const client = useQueryClient();
  return {
    setIds: (f: (ids: string[]) => string[]) => client.setQueryData<string[]>([...KEY, "ids", user?.id], (x) => f(x ?? [])),
    setList: (f: (list: CartItem[]) => CartItem[]) => client.setQueryData<CartItem[]>([...KEY, "list", user?.id], (x) => f(x ?? [])),
    refresh: () => client.invalidateQueries({ queryKey: KEY }),
  };
}

/** What a photo of the cart costs in this currency; null = it has no price in it. */
export function itemMinor(i: CartItem, cur: Currency): number | null {
  const v = licencePrice(i, cur, i.licence);
  return v == null ? null : priceToMinor(v, cur);
}
/** The older, higher price of a photo that became cheaper since it was put into the cart. */
export function droppedFrom(i: CartItem, cur: Currency): number | null {
  const v = licencePrice({ price_std: i.seen_std, price_ext: i.seen_ext, price_std_usd: i.seen_std_usd, price_ext_usd: i.seen_ext_usd } as PricePairs, cur, i.licence);
  const now = itemMinor(i, cur), was = v == null ? null : priceToMinor(v, cur);
  return was !== null && now !== null && was > now ? was : null;
}

/** One photo with a coupon, the same rounding as the database: the discount is rounded down, photo by photo. */
export const dueMinor = (shown: number, pct: number) => shown - couponSaves(shown, pct);
/**
 * These photos with a coupon: what is paid, and how many photos like the first one it takes until Razorpay takes the sum
 * (₹1 at least). need 1 = it works now. A photo never changes its price for that (Owner, 29 Dec 2026).
 */
export function withCoupon(prices: number[], pct: number, cur: Currency): { due: number; need: number } {
  const due = prices.reduce((a, b) => a + dueMinor(b, pct), 0), one = dueMinor(prices[0] ?? 0, pct);
  return { due, need: cur !== "inr" || due >= RAZORPAY_LEAST || one <= 0 ? 1 : prices.length + Math.ceil((RAZORPAY_LEAST - due) / one) };
}
export const photosWord = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;
