/** Filters, collections, similar photos and the admin's Collections tab, as people use them (SQL 20261226_8120). */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));
vi.mock("@/hooks/core/use-mobile", () => ({ useIsMobile: () => false }));

import { FIGURES_NOTE } from "@/lib/marketplace/shop";
import MarketplaceFrame from "@/components/marketplace/ShopFrame";
import MarketplacePhoto from "@/pages/MarketplacePhoto";
import CollectionsTab from "@/components/admin/marketplace/CollectionsTab";
import MarketplaceCollections from "@/pages/MarketplaceCollections";
import MarketplaceSeller from "@/pages/MarketplaceSeller";
import MarketplaceShop from "@/pages/MarketplaceShop";

const id = (n: number) => `00000000-0000-4000-8000-0000000000d${n}`;
// what mp_shop_photos answers since SQL 20261228_8190: no count of hearts or sales
const photo = (n: number, title: string) => ({ id: id(n), seller_id: id(9), seller_name: "Ananya", seller_handle: "ananya", seller_avatar: null, title, tags: ["sea"],
  price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, preview_key: `market/preview/${id(n)}.webp`, preview_w: 1200, preview_h: 800, listed_at: "2026-12-20T10:00:00Z", total: 2 });
const coll = { slug: "blue-hours", name: "Blue Hours", blurb: "Sea and sky", photos: 2, covers: [1, 2].map((n) => `market/preview/${id(n)}.webp`) };
const admin = { id: id(7), slug: "blue-hours", name: "Blue Hours", blurb: null, shown: false, updated_at: "2026-12-20T10:00:00Z",
  photos: [{ id: id(1), title: "Shore", preview_key: null, on_sale: true }, { id: id(3), title: "Old pier", preview_key: null, on_sale: false }] };

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

Element.prototype.scrollIntoView = () => undefined;
let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const last = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).at(-1)?.[1];
beforeEach(() => {
  answers = {
    mp_shop_open: () => true, mp_shop_public: () => false, mp_shop_tags: () => [{ tag: "sea", photos: 2 }],
    mp_shop_photos: () => [photo(1, "Shore"), photo(2, "Boat")], mp_shop_collections: () => [coll],
    admin_mp_collections: () => [admin], admin_mp_collection_save: () => id(8), admin_mp_collection_delete: () => null,
    admin_mp_collection_pick: () => [1, 2].map((n) => ({ id: id(n), title: n === 1 ? "Shore" : "Boat", preview_key: null, seller_name: "Ananya", total: 2 })),
  };
  rpc.mockReset().mockImplementation(async (fn: string, b: Record<string, unknown>) => ({ data: answers[fn]?.(b ?? {}) ?? null, error: null }));
});

const Where = () => <output data-testid="where">{useLocation().search}</output>;
const withData = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
// `framed`: inside the frame App.tsx puts around the shop, which is what reads the admin's words
const at = (path: string, framed = false) => withData(
  <MemoryRouter initialEntries={[path]}>
    <Where />
    <Routes>
      <Route path="/marketplace" element={<MarketplaceShop />} />
      <Route element={framed ? <MarketplaceFrame /> : undefined}><Route path="/marketplace/photo/:id" element={<MarketplacePhoto />} /></Route>
      <Route path="/marketplace/by/:handle" element={<MarketplaceSeller />} />
      <Route path="/marketplace/collections" element={<MarketplaceCollections />} />
      <Route path="/marketplace/collections/:slug" element={<MarketplaceCollections />} />
    </Routes>
  </MemoryRouter>,
);

describe("shop filters and collections", () => {
  it("filters by shape and colour, keeps them in the address, and clears them", async () => {
    at("/marketplace");
    expect(await screen.findByRole("heading", { name: "Collections" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("link", { name: "See all: New photos" }));
    fireEvent.click(await screen.findByRole("button", { name: "Filters" }));
    act(() => {                                                          // two quick taps before the page is drawn again: both count
      screen.getByRole("button", { name: "Landscape" }).click();
      screen.getByRole("button", { name: "Blue" }).click();
    });
    await waitFor(() => expect(last("mp_shop_photos")).toMatchObject({ _shape: "landscape", _colour: "blue" }));
    expect(screen.getByTestId("where").textContent).toBe("?all=1&shape=landscape&colour=blue");
    expect(screen.getByRole("button", { name: "Filters, 2 chosen" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Collections" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Remove filter: Landscape" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?all=1&colour=blue"));
    fireEvent.click(await screen.findByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?all=1"));
  }, 15_000); // the first test of the file also pays for loading the shop's modules
  const detail = { ...photo(1, "Shore"), loved: false, choice: false, category: null, description: null, width: 6000, height: 4000, file_type: "JPG", file_bytes: 5e6, model_release: false, property_release: false };
  it("shows our team's figures with words that say whose they are", async () => {
    answers.mp_shop_photo = () => [detail];
    answers.mp_shop_figures = () => [{ photo_id: id(1), score: 82, reported_sold: 9 }];
    at(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByText("9 sold, reported by us")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Love this photo. Score 82" })).toBeInTheDocument();
    expect(screen.getByText(FIGURES_NOTE)).toBeInTheDocument();
  });
  it("the note is the admin's wording; an empty box gives the usual note, never a blank", async () => {
    answers.mp_shop_photo = () => [detail];
    answers.mp_shop_figures = () => [{ photo_id: id(1), score: 82, reported_sold: 9 }];
    answers.mp_shop_page = () => ({ open: true, page: { words: { figuresNote: "Figures by our editors." } }, may: {} });
    const first = at(`/marketplace/photo/${id(1)}`, true);
    expect(await screen.findByText("Figures by our editors.")).toBeInTheDocument();
    expect(screen.queryByText(FIGURES_NOTE)).toBeNull();
    first.unmount();
    answers.mp_shop_page = () => ({ open: true, page: { words: { figuresNote: "   " } }, may: {} });
    at(`/marketplace/photo/${id(1)}`, true);
    expect(await screen.findByText(FIGURES_NOTE)).toBeInTheDocument();
  });
  it("shows the figures in the words an admin gave them", async () => {
    answers.mp_shop_photo = () => [detail];
    answers.mp_shop_figures = () => [{ photo_id: id(1), score: 82, reported_sold: 9 }];
    answers.mp_shop_page = () => ({ open: true, page: {}, may: { hearts: true }, figureWords: { lovePre: "", lovePost: "from our team", soldPre: "Team count:", soldPost: "" } });
    at(`/marketplace/photo/${id(1)}`, true);
    expect(await screen.findByText("Team count: 9")).toBeInTheDocument();
    expect(await screen.findByText(FIGURES_NOTE)).toBeInTheDocument();
  });
  it("shows the coupons of this photo with what they save, to a visitor too", async () => {
    answers.mp_shop_photo = () => [detail];
    answers.mp_shop_coupons = () => [{ code: "SPRING20", pct: 20, offer: "Festival offer", ends_at: "2027-01-20T18:29:59Z" }];
    at(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByRole("link", { name: "Sign in to use SPRING20: save ₹39.80" })).toHaveAttribute("href", "/login");
    expect(last("mp_shop_coupons")).toEqual({ _photo: id(1), _currency: "inr" });
  });
  it("typing #0000 in the shop brings the photo with its picture, and opens it", async () => {
    answers.mp_shop_find = () => ({ photos: [{ id: id(1), title: "Shore", seller_name: "Ananya", preview_key: `market/preview/${id(1)}.webp`, price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null }], people: [] });
    answers.mp_shop_photo = () => [detail];
    at("/marketplace");
    const box = await screen.findByRole("combobox");
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "#0000" } });
    const hit = await screen.findByRole("option", { name: /Shore/ });
    expect(hit.querySelector("img")).not.toBeNull();
    fireEvent.mouseDown(hit);
    expect(await screen.findByRole("heading", { level: 1, name: "Shore" })).toBeInTheDocument();
  });
  it("without a figure: the icons only, no number and no note", async () => {
    answers.mp_shop_photo = () => [detail];
    at(`/marketplace/photo/${id(1)}`);
    const sold = await screen.findByText("Sold: no number given");          // for a screen reader only
    expect(sold).toHaveClass("sr-only");
    expect(sold.closest("[data-mp-sold]")?.textContent).toBe("Sold: no number given");
    expect(screen.getAllByRole("button", { name: "Love this photo" }).length).toBeGreaterThan(0);
    expect(screen.queryByText(FIGURES_NOTE)).toBeNull();
  });
  it("the shop still works when collections cannot be read", async () => {
    answers.mp_shop_collections = () => { throw new Error("no such function"); };
    at("/marketplace");
    expect((await screen.findAllByRole("link", { name: /^Shore/ })).length).toBeGreaterThan(0);
    expect(screen.queryByRole("heading", { name: "Collections" })).toBeNull();
  });
  it("opens all collections, one collection, and says so when it is gone", async () => {
    const a = at("/marketplace/collections");
    expect(await screen.findByRole("link", { name: /Blue Hours/ })).toHaveAttribute("href", "/marketplace/collections/blue-hours");
    a.unmount();
    const b = at("/marketplace/collections/blue-hours");
    expect(await screen.findByRole("heading", { name: "Blue Hours" })).toBeInTheDocument();
    expect(await screen.findByText("Sea and sky. 2 photos")).toBeInTheDocument();   // the same view as a search
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(last("mp_shop_photos")).toMatchObject({ _collection: "blue-hours" });
    b.unmount();
    answers.mp_shop_collections = () => [];
    at("/marketplace/collections/gone");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Blue Hours" })).toBeNull());
    expect(await screen.findByText("nf.pageGone")).toBeInTheDocument();
  });
  it("opens one photographer's photos in the same view as a search", async () => {
    answers.mp_shop_seller = () => [{ seller_id: id(9), seller_name: "Ananya", seller_handle: "ananya", seller_avatar: null, bio: "Sea and boats", selling_since: null, photo_count: 2 }];
    at("/marketplace/by/ananya");
    expect(await screen.findByRole("heading", { name: "Ananya" })).toBeInTheDocument();
    expect(await screen.findByText("Sea and boats. 2 photos on sale.")).toBeInTheDocument();
    expect(last("mp_shop_photos")).toMatchObject({ _seller: id(9) });
    expect(screen.getByRole("search")).toBeInTheDocument();
  });
});

describe("Admin → Marketplace → Collections", () => {
  it("makes one: the first photo ticked is the cover, and a new one starts hidden", async () => {
    render(<MemoryRouter><CollectionsTab /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "New collection" }));
    const grid = await screen.findByRole("group", { name: "Photos to choose" });
    fireEvent.click(screen.getByRole("button", { name: "Save collection" }));
    expect(await screen.findByText("Give it a name of at least 2 letters.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sea Days" } });
    fireEvent.click(await within(grid).findByRole("button", { name: /Boat/ }));
    fireEvent.click(within(grid).getByRole("button", { name: /Shore/ }));
    expect(screen.getByText("2 chosen")).toBeInTheDocument();
    expect(within(grid).getByRole("button", { name: "Boat, cover" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Save collection" }));
    await waitFor(() => expect(last("admin_mp_collection_save")).toEqual({ _id: null, _name: "Sea Days", _blurb: null, _photos: [id(2), id(1)], _shown: false }));
  });
  it("edits one, keeps a photo that is off sale for now, and asks before deleting", async () => {
    render(<MemoryRouter><CollectionsTab /></MemoryRouter>);
    expect(await screen.findByText("1 photo, 1 not on sale now")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Show Blue Hours" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Edit Blue Hours" }));
    expect(await screen.findByRole("heading", { name: "Edit: Blue Hours" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Short text"), { target: { value: "Calm sea" } });
    fireEvent.click(screen.getByRole("button", { name: "Save collection" }));
    await waitFor(() => expect(last("admin_mp_collection_save")).toEqual({ _id: id(7), _name: "Blue Hours", _blurb: "Calm sea", _photos: [id(1), id(3)], _shown: false }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Blue Hours" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete this collection" }));
    expect(last("admin_mp_collection_delete")).toBeUndefined();
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(last("admin_mp_collection_delete")).toEqual({ _id: id(7) }));
  });
  it("shows or hides one from the switch in its row, at once", async () => {
    render(<MemoryRouter><CollectionsTab /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("switch", { name: "Show Blue Hours" }));
    await waitFor(() => expect(last("admin_mp_collection_save")).toEqual({ _id: id(7), _name: "Blue Hours", _blurb: null, _photos: [id(1), id(3)], _shown: true }));
    expect(screen.getByRole("switch", { name: "Show Blue Hours" })).toBeChecked();
  });
});
