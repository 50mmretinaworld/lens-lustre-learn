/** A sold photo is never deleted (Owner, 30 Dec 2026, drawing "Sold photos: what changes", parts 2 to 8; SQL 20261230_8380). */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, auth, signOut } = vi.hoisted(() => {
  const signOut = vi.fn();
  return { rpc: vi.fn(), signOut, auth: { user: { id: "00000000-0000-4000-8000-0000000000f9" } as null | { id: string }, loading: false, signOut } };
});
vi.mock("@/integrations/supabase/client", () => {
  const from = () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) }; return q; };
  return { supabase: { rpc, from, functions: { invoke: vi.fn() } } };
});
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));

import SellerPhotos from "@/components/marketplace/SellerPhotos";
import { ShopProvider } from "@/components/marketplace/ShopFrame";
import { PhotoWall } from "@/components/marketplace/PhotoWall";
import { SoldOutBox } from "@/components/marketplace/SoldOutBox";
import DeleteAccountSection from "@/components/settings/DeleteAccountSection";
import type { MarketSettings } from "@/lib/marketplace/api";
import { FIGURE_WORDS, STANDARD } from "@/lib/marketplace/page";
import type { SaleState } from "@/lib/marketplace/photos";
import { limitLine, limitOf, nth, saleLine } from "@/lib/marketplace/sellPage";
import type { ShopPhoto } from "@/lib/marketplace/shop";
import MarketplacePurchases from "@/pages/MarketplacePurchases";

const id = (n: number) => `00000000-0000-4000-8000-0000000000a${n}`;
const settings: MarketSettings = {
  commission_pct: 10, commission_pct_usd: 30, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40, max_photos_per_seller: 50,
  price_steps: [199, 999], price_steps_usd: [500, 2000], agreement_version: "2026-12-v2", remove_gps: true, updated_at: "2026-12-20T10:00:00Z",
};
const sale = (state: SaleState["state"], sold: number, o: Partial<SaleState> = {}): SaleState => ({ state, sold, by: null, note: null, limit: null, ...o });
const mine = (n: number, title: string, s: SaleState, o: Record<string, unknown> = {}) => ({
  id: id(n), title, description: "", tags: [], price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, model_release: false, property_release: false,
  status: s.state === "hidden" ? "hidden" : "live", preview_key: null, preview_w: null, preview_h: null, width: null, height: null, fail_code: null, review_note: null,
  created_at: `2026-12-2${n}T10:00:00Z`, ready_at: null, reviewed_at: null, category: null, price_ask: null, sale: s, ...o,
});

let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
beforeEach(() => {
  answers = {};
  signOut.mockReset();
  rpc.mockReset().mockImplementation(async (fn: string, b?: Record<string, unknown>) => ({ data: answers[fn]?.(b ?? {}) ?? null, error: null }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
});
const shop = { open: true, ready: true, page: STANDARD, may: { buy: true, sell: true, hearts: true, picture: true }, figureWords: FIGURE_WORDS };
const show = (ui: React.ReactNode, at = "/") => render(<QueryClientProvider client={new QueryClient()}><ShopProvider value={shop as never}><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></ShopProvider></QueryClientProvider>);

describe("the words", () => {
  it("say what happens to the photo and its buyers", () => {
    const line = (s: SaleState) => saleLine({ status: s.state === "hidden" ? "hidden" : "live", sale: s });
    expect(line(sale("on_sale", 6))).toBe("Sold 6 times. It cannot be deleted: its buyers keep it.");
    expect(line(sale("on_sale", 1))).toBe("Sold once. It cannot be deleted: its buyer keeps it.");
    expect(line(sale("on_sale", 0))).toBe("Not sold yet, so you can delete it.");
    expect(line(sale("sold_out", 10))).toBe("People see it with a Sold out mark. Nobody can buy it. Its 10 buyers keep it.");
    expect(line(sale("hidden", 2, { by: "seller" }))).toBe("Not in the shop. Only its 2 buyers can still open it.");
    expect(line(sale("hidden", 2, { by: "team", note: "This photo is a copy." }))).toBe("Our team took it out of the shop. Reason: This photo is a copy. Its 2 buyers keep it.");
    expect(saleLine({ status: "live" })).toBeNull();                                        // a database before 8380
    expect(saleLine({ status: "review", sale: sale("on_sale", 0) })).toBeNull();
  });
  it("the number to stop after", () => {
    expect([1, 2, 3, 10, 11, 12, 13, 21, 112].map(nth)).toEqual(["1st", "2nd", "3rd", "10th", "11th", "12th", "13th", "21st", "112th"]);
    expect(["", " 10 ", "0", "1.5", "100001", "x"].map(limitOf)).toEqual([null, 10, "bad", "bad", "bad", "bad"]);
    expect(limitLine(6, 10)).toBe("6 are sold. After the 10th sale it shows Sold out by itself.");
    expect(limitLine(6, 6)).toBe("6 are sold. With this number it shows Sold out now.");
    expect(limitLine(6, null)).toBe("6 are sold.");
  });
});

describe("My photos", () => {
  beforeEach(() => {
    answers.mp_my_photos = () => [mine(1, "Golden street", sale("on_sale", 6)), mine(2, "Storks", sale("sold_out", 10)), mine(3, "Sadhu", sale("hidden", 2, { by: "seller" })),
      mine(4, "Ridges", sale("on_sale", 0)), mine(5, "Copied boat", sale("hidden", 1, { by: "team", note: "This photo is a copy." }))];
    answers.mp_photo_sale = (b) => ({ ...sale(b._state as SaleState["state"], 6), status: b._state === "hidden" ? "hidden" : "live" });
    answers.mp_photo_remove = () => "removed";
    answers.mp_photo_update = () => "live";
  });
  const card = async (t: string) => within((await screen.findByText(t)).closest("li")!);

  it("one choice per photo; delete only for a photo never sold; no choice for a photo our team hid", async () => {
    show(<SellerPhotos settings={settings} />);
    const sold = await card("Golden street");
    expect(sold.queryByRole("button", { name: /^Remove/ })).toBeNull();
    fireEvent.click(within(sold.getByRole("group", { name: "Golden street: in the shop" })).getByRole("button", { name: "Sold out" }));
    await waitFor(() => expect(calls("mp_photo_sale")).toEqual([{ _id: id(1), _state: "sold_out", _limit: null, _set_limit: false }]));
    expect((await card("Ridges")).getByRole("button", { name: "Remove Ridges" })).toBeInTheDocument();
    const team = await card("Copied boat");
    expect(team.queryByRole("group")).toBeNull();
    expect(team.getByText(/Reason: This photo is a copy\./)).toBeInTheDocument();
    for (const t of ["On sale 2", "Sold out 1", "Hidden 2"]) expect(screen.getByRole("button", { name: t })).toBeInTheDocument();
  });
  it("on a phone the same choice is a drop-down", async () => {
    show(<SellerPhotos settings={settings} />);
    fireEvent.change((await card("Sadhu")).getByRole("combobox", { name: "Sadhu: in the shop" }), { target: { value: "on_sale" } });
    await waitFor(() => expect(calls("mp_photo_sale")).toEqual([{ _id: id(3), _state: "on_sale", _limit: null, _set_limit: false }]));
  });
  it("Edit: the choice and the number are saved before the words", async () => {
    show(<SellerPhotos settings={settings} />);
    fireEvent.click((await card("Golden street")).getByRole("button", { name: "Edit" }));
    const box = within(await screen.findByRole("dialog"));
    expect(box.getByText("You can change this at any time. Buyers always keep what they bought.")).toBeInTheDocument();
    fireEvent.change(box.getByLabelText("Stop selling after"), { target: { value: "0" } });
    fireEvent.click(box.getByRole("button", { name: "Save" }));
    expect(calls("mp_photo_sale")).toHaveLength(0);
    fireEvent.change(box.getByLabelText("Stop selling after"), { target: { value: "10" } });
    expect(box.getByText("6 are sold. After the 10th sale it shows Sold out by itself.")).toBeInTheDocument();
    fireEvent.click(box.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("mp_photo_update")).toHaveLength(1));
    expect(calls("mp_photo_sale")).toEqual([{ _id: id(1), _state: null, _limit: 10, _set_limit: true }]);
    expect(rpc.mock.calls.map((c) => c[0]).filter((f) => f === "mp_photo_sale" || f === "mp_photo_update")).toEqual(["mp_photo_sale", "mp_photo_update"]);
  });
  it("removing many leaves the sold ones", async () => {
    show(<SellerPhotos settings={settings} />);
    for (const t of ["Golden street", "Ridges"]) fireEvent.click(await screen.findByRole("checkbox", { name: `Choose ${t}` }));
    fireEvent.click(within(screen.getByRole("group", { name: "Chosen photos" })).getByRole("button", { name: "Remove" }));
    const ask = within(await screen.findByRole("alertdialog"));
    expect(ask.getByText(/1 photo was sold and cannot be deleted\. Set it to Sold out or Hidden\./)).toBeInTheDocument();
    fireEvent.click(ask.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls("mp_photo_remove")).toEqual([{ _id: id(4) }]));
  });
});

const bought = (n: number, title: string, o: Record<string, unknown> = {}) => ({ id: id(n), photo_id: id(n), title, licence: "standard", currency: "inr", paid_minor: 49900, status: "paid",
  licence_no: `50MM-2026-00001${n}`, downloads: 1, download_limit: 5, paid_at: "2026-12-20T10:00:00Z", preview_key: null, seller_id: id(9), seller_name: "Meera", seller_handle: null,
  can_download: true, licence_words: null, shop: "on_sale", ...o });

describe("the shop", () => {
  it("a sold out card says Sold out in place of the price", () => {
    const row = { id: id(2), seller_id: id(9), seller_name: "Meera", seller_handle: null, seller_avatar: null, title: "Storks", tags: [], price_std: 499, price_ext: 999, price_std_usd: null,
      price_ext_usd: null, preview_key: null, preview_w: null, preview_h: null, listed_at: "2026-12-20T10:00:00Z", category: null, choice: false, loved: false, card: { sold_out: true } } as unknown as ShopPhoto;
    show(<PhotoWall rows={[row]} />);
    expect(screen.getByRole("link", { name: "Storks, sold out" })).toBeInTheDocument();
    expect(screen.getByText("Sold out")).toBeInTheDocument();
    expect(screen.queryByText(/499/)).toBeNull();
  });
  it("the photo page: a visitor cannot buy, a buyer finds the download", async () => {
    answers.mp_my_purchases = () => [];
    const { unmount } = show(<SoldOutBox photoId={id(2)} similar />);
    expect(await screen.findByText("This photo is not sold any more.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "See similar photos" })).toBeInTheDocument();
    unmount();
    answers.mp_my_purchases = () => [bought(2, "Storks", { shop: "sold_out" })];
    show(<SoldOutBox photoId={id(2)} similar />);
    expect(await screen.findByRole("heading", { name: "You bought this photo" })).toBeInTheDocument();
    expect(screen.getByText(/On 20 Dec 2026, Standard licence 50MM-2026-000012\. It is sold out in the shop now, but it stays yours\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download the photo" })).toBeEnabled();
  });
});

describe("My purchases", () => {
  const page = (at: string) => show(<Routes><Route path="/marketplace/purchases" element={<MarketplacePurchases />} /></Routes>, at);
  beforeEach(() => {
    answers.mp_cart_ids = () => [];
    answers.mp_my_purchases = () => [bought(1, "Golden street"), bought(2, "Storks", { shop: "sold_out" }), bought(3, "Sadhu", { shop: "gone" }), bought(4, "Night lamps", { shop: "left", seller_id: null, seller_name: null })];
  });
  it("the download stays for every photo, with one line that says why it is not in the shop", async () => {
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    page("/marketplace/purchases?tab=bought");
    await screen.findByText("50MM-2026-000011");
    expect(screen.getAllByRole("button", { name: "Download" })).toHaveLength(4);
    expect(screen.getByText("Sold out in the shop. Your download stays.")).toBeInTheDocument();
    expect(screen.getByText("Not in the shop any more. Your download stays.")).toBeInTheDocument();
    expect(screen.getByText("The photographer closed their account. Your download stays.")).toBeInTheDocument();
    expect(screen.getByText("by a photographer who left")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sadhu" })).toBeNull();                        // its page in the shop is gone
    fireEvent.click(screen.getAllByRole("button", { name: "Copy my link" })[2]);
    await waitFor(() => expect(write).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/marketplace/purchases\\?order=${id(3)}$`))));
  });
  it("the link opens that one photo", async () => {
    page(`/marketplace/purchases?order=${id(3)}`);
    expect(await screen.findByText("50MM-2026-000013")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your photo" })).toBeInTheDocument();
    expect(screen.queryByText("50MM-2026-000011")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy my link" })).toBeNull();
  });
  it("somebody else's link says so, and offers to sign in with another account", async () => {
    page(`/marketplace/purchases?order=${id(8)}`);
    expect(await screen.findByRole("heading", { name: "This link belongs to another buyer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("Delete my account", () => {
  it("says what happens to the photos in the Marketplace", async () => {
    answers.mp_my_leave_counts = () => ({ sold: 3, unsold: 11 });
    show(<DeleteAccountSection />);
    fireEvent.click(screen.getByRole("button", { name: "Delete My Account" }));
    expect(await screen.findByText("You have 14 photos in the Marketplace.")).toBeInTheDocument();
    expect(screen.getByText("11 were never sold. They will be deleted.")).toBeInTheDocument();
    expect(screen.getByText("3 were sold. They leave the shop, and we keep them only for the people who bought them.")).toBeInTheDocument();
  });
  it("says nothing for a member who sells nothing", async () => {
    answers.mp_my_leave_counts = () => ({ sold: 0, unsold: 0 });
    show(<DeleteAccountSection />);
    fireEvent.click(screen.getByRole("button", { name: "Delete My Account" }));
    await waitFor(() => expect(calls("mp_my_leave_counts")).toHaveLength(1));
    expect(screen.queryByText(/in the Marketplace/)).toBeNull();
  });
});
