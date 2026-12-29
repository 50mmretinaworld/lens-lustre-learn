/** The cart and one payment for many photos (Owner, 29 Dec 2026; SQL 20261229_8240). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, invoke, razorpay, auth, store } = vi.hoisted(() => ({
  rpc: vi.fn(), invoke: vi.fn(), razorpay: vi.fn(), auth: { user: { id: "00000000-0000-4000-8000-0000000000f9", email: "b@example.com" } as null | { id: string; email: string }, loading: false },
  store: { app: null as null | string },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, functions: { invoke } } }));
vi.mock("@/lib/payments/razorpayCheckout", () => ({ openRazorpay: razorpay }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));
vi.mock("@/lib/marketplace/storeBuy", () => ({
  appStore: () => store.app, inAppReady: () => false, buyInApp: vi.fn(), storePrice: vi.fn(), storeProductId: () => null, recoverInApp: async () => 0,
}));

import { withCoupon } from "@/lib/marketplace/cart";
import MarketplacePhoto from "@/pages/MarketplacePhoto";
import MarketplacePurchases from "@/pages/MarketplacePurchases";

const id = (n: number) => `0000000${n}-0000-4000-8000-0000000000c${n}`;
const seller = { seller_id: "00000000-0000-4000-8000-0000000000b1", seller_name: "Neil Basu", seller_handle: "neil" };
const item = (n: number, title: string, o: Record<string, unknown> = {}) => ({
  photo_id: id(n), licence: "standard", chosen: true, added_at: "2026-12-29T10:00:00Z", state: "ok", title, preview_key: null, preview_w: null, preview_h: null, ...seller,
  price_std: 100, price_ext: 400, price_std_usd: null, price_ext_usd: null, seen_std: 100, seen_ext: 400, seen_std_usd: null, seen_ext_usd: null, ...o,
});
const shopPhoto = (n: number, title: string, std: number) => ({
  id: id(n), ...seller, seller_avatar: null, title, tags: [], price_std: std, price_ext: 99, price_std_usd: null, price_ext_usd: null, preview_key: null, preview_w: 1200, preview_h: 800,
  listed_at: null, category: null, choice: false, loved: false, total: 4,
});

let answers: Record<string, (b: Record<string, any>) => unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
let cart: ReturnType<typeof item>[];
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
/** The database's sum: 20% off with SPRING20, photo by photo. */
const quote = (b: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const lines = b._items.map((i: { photo: string; licence: string }) => {
    const c = cart.find((x) => x.photo_id === i.photo), shown = c ? Number(i.licence === "standard" ? c.price_std : c.price_ext) * 100 : 100;
    return { photo: i.photo, shown, due: b._coupon ? shown - Math.floor(shown / 5) : shown, problem: null };
  });
  const shown = lines.reduce((a: number, l: { shown: number }) => a + l.shown, 0);
  return { shown, due: lines.reduce((a: number, l: { due: number }) => a + l.due, 0), lines, coupons: [{ code: "SPRING20", pct: 20, offer: null, ends_at: "2027-01-31T00:00:00Z", save: Math.floor(shown / 5), photos: lines.length }] };
};
beforeEach(() => {
  auth.user = { id: "00000000-0000-4000-8000-0000000000f9", email: "b@example.com" };
  store.app = null;
  cart = [item(1, "Childhood", { price_std: 1, seen_std: 5 }), item(2, "Kingfisher dive", { chosen: false }), item(3, "Old boat", { state: "gone" })];
  answers = {
    mp_cart_ids: () => cart.map((i) => i.photo_id), mp_cart_list: () => cart, mp_basket_quote: quote, mp_my_purchases: () => [], mp_my_unconfirmed: () => [],
    mp_cart_change: (b) => { cart = cart.map((i) => (b._photos.includes(i.photo_id) ? { ...i, licence: b._licence ?? i.licence, chosen: b._chosen ?? i.chosen } : i)); return 1; },
    mp_cart_drop: (b) => { cart = cart.filter((i) => !b._photos.includes(i.photo_id)); return 1; },
    mp_cart_put: (b) => { cart = [item(4, "New", { photo_id: b._photo, licence: b._licence }), ...cart]; return cart.length; },
  };
  rpc.mockReset().mockImplementation(async (fn: string, b?: Record<string, unknown>) => ({ data: answers[fn]?.(b ?? {}) ?? null, error: null }));
  invoke.mockReset(); razorpay.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
});
const open = (path: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/marketplace/purchases" element={<MarketplacePurchases />} /><Route path="/marketplace/photo/:id" element={<MarketplacePhoto />} /><Route path="*" element={<p>elsewhere</p>} />
  </Routes></MemoryRouter></QueryClientProvider>);

describe("a coupon under ₹1", () => {
  it("counts the photos it takes; every photo keeps its price", () => {
    expect(withCoupon([100], 20, "inr")).toEqual({ due: 80, need: 2 });
    expect(withCoupon([100, 100], 20, "inr")).toEqual({ due: 160, need: 1 });
    expect(withCoupon([100], 60, "inr")).toEqual({ due: 40, need: 3 });
    expect(withCoupon([9900], 20, "inr")).toEqual({ due: 7920, need: 1 });
    expect(withCoupon([50], 20, "usd").need).toBe(1);
  });
});

describe("My purchases: the cart", () => {
  it("comes first, with the count, the price drop and what is not on sale any more", async () => {
    open("/marketplace/purchases");
    expect(await screen.findByRole("button", { name: "Cart (3)" })).toHaveAttribute("aria-pressed", "true");
    const first = within((await screen.findByText("Childhood")).closest("li")!);
    expect(first.getByText("Price dropped")).toBeInTheDocument();
    expect(first.getByText("₹5").tagName).toBe("S");
    expect(first.getByText(/Neil Basu, #00000001|#00000001/)).toBeInTheDocument();
    const gone = within(screen.getByText("Old boat").closest("li")!);
    expect(gone.getByText("Not on sale any more. You are not charged for it.")).toBeInTheDocument();
    expect(gone.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByText("3 of 300 photos")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "1 photo chosen" })).toBeInTheDocument();
  });

  it("asks for one more photo when a coupon goes under ₹1, then pays once for all chosen photos", async () => {
    open("/marketplace/purchases");
    fireEvent.click(await screen.findByRole("button", { name: /SPRING20/ }));
    expect(await screen.findByText("Choose one more photo to use this coupon. Every photo keeps its price.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }));
    const buy = await screen.findByRole("button", { name: "Buy 2 photos · ₹80.80" });
    await waitFor(() => expect(buy).toBeEnabled());
    expect(screen.getByRole("checkbox", { name: "Buy Old boat" })).not.toBeChecked();
    invoke.mockImplementation(async (fn: string) => ({ error: null, data: fn === "mp-checkout"
      ? { checkout_id: id(9), key_id: "k", razorpay_order_id: "order_1", amount: 8080, currency: "INR", photos: 2, title: "Childhood" } : { status: "paid", sold: 1, back_minor: 8000 } }));
    razorpay.mockResolvedValue({});
    fireEvent.click(buy);
    expect(await screen.findByText(/1 photo, each with its own licence number\. A photo went off sale while you paid: ₹80 goes back to you\./)).toBeInTheDocument();
    expect(invoke.mock.calls[0]).toEqual(["mp-checkout", { body: { items: [{ photo: id(1), licence: "standard" }, { photo: id(2), licence: "standard" }], currency: "inr", expect: 8080, coupon: "SPRING20" } }]);
    expect(razorpay).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Bought" })).toHaveAttribute("aria-pressed", "true");
  });

  it("changes a licence and takes a photo out", async () => {
    open("/marketplace/purchases");
    fireEvent.change(await screen.findByRole("combobox", { name: "Licence for Childhood" }), { target: { value: "extended" } });
    expect(await screen.findByRole("button", { name: "Buy 1 photo · ₹400" })).toBeInTheDocument();
    expect(calls("mp_cart_change")).toEqual([{ _photos: [id(1)], _licence: "extended", _chosen: null }]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Childhood" }));
    await waitFor(() => expect(screen.queryByText("Childhood")).toBeNull());
    expect(await screen.findByRole("button", { name: "Cart (2)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy 0 photos" })).toBeDisabled();
  });

  it("says when it is empty", async () => {
    cart = [];
    open("/marketplace/purchases");
    expect(await screen.findByText("Your cart is empty.")).toBeInTheDocument();
  });

  it("asks again about a payment whose end was never heard", async () => {
    answers.mp_my_unconfirmed = () => [{ kind: "checkout", id: id(8) }, { kind: "order", id: id(7) }];
    invoke.mockResolvedValue({ data: { status: "paid", sold: 2 }, error: null });
    open("/marketplace/purchases?tab=bought");
    await waitFor(() => expect(invoke.mock.calls.map((c) => c[1].body)).toEqual([{ checkout_id: id(8) }, { order_id: id(7) }]));
    await waitFor(() => expect(calls("mp_my_purchases")).toHaveLength(2));
  });

  it("is not in the apps: nothing is bought there", async () => {
    store.app = "android";
    open("/marketplace/purchases");
    expect(await screen.findByText("No purchases yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cart/ })).toBeNull();
    expect(calls("mp_cart_ids")).toHaveLength(0);
  });
});

describe("the photo page", () => {
  beforeEach(() => {
    cart = [];
    answers.mp_shop_photo = () => [{ ...shopPhoto(1, "Childhood", 1), description: null, width: 6000, height: 4000, file_type: "JPEG", file_bytes: 1000, model_release: false, property_release: false }];
    answers.mp_shop_photos = () => [shopPhoto(1, "Childhood", 1), shopPhoto(5, "Desert wind", 1), shopPhoto(6, "Tea hills", 1)];
    answers.mp_shop_coupons = () => [{ code: "SPRING20", pct: 20, offer: "Festival offer", ends_at: "2027-01-31T10:00:00Z" }];
    answers.mp_coupon_quote = () => [{ code: "SPRING20", pct: 20, shown_minor: 100, due_minor: 80 }];
  });

  it("puts the photo into the cart and takes it out", async () => {
    open(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Add to cart" }));
    expect(await screen.findByRole("link", { name: "Open cart (1)" })).toHaveAttribute("href", "/marketplace/purchases");
    expect(calls("mp_cart_put")).toEqual([{ _photo: id(1), _licence: "standard" }]);
    fireEvent.click(screen.getByRole("button", { name: "Take out of the cart" }));
    expect(await screen.findByRole("button", { name: "Add to cart" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/In your cart/)).toBeNull();
  });

  it("lets the buyer add a photo so that a coupon works; both stay ₹1", async () => {
    open(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Use SPRING20: 20% off on 2 photos" }));
    expect(await screen.findByText(/Add 1 more photo to use/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Buy licence · ₹1/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Desert wind" }));
    expect(await screen.findByText("20% off. You save ₹0.40.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy 2 photos · ₹2 ₹1.60" })).toBeEnabled();
    invoke.mockResolvedValue({ data: { checkout_id: id(9), key_id: "k", razorpay_order_id: "order_1", amount: 160, currency: "INR", photos: 2, title: "Childhood" }, error: null });
    razorpay.mockResolvedValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Buy 2 photos · ₹2 ₹1.60" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("mp-checkout", { body: { items: [{ photo: id(1), licence: "standard" }, { photo: id(5), licence: "standard" }], currency: "inr", expect: 160, coupon: "SPRING20" } }));
  });

  it("asks a visitor to sign in", async () => {
    auth.user = null;
    open(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByRole("link", { name: "Sign in to add to cart" })).toHaveAttribute("href", "/login");
  });
});
