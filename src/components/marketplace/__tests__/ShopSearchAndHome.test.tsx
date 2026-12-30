/** The shop's front page and its search: searches noted for Admin, the photographers, the top photo's credit, the search bar of a photo page (SQL 20261228_8160, 8170). */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, auth } = vi.hoisted(() => ({ rpc: vi.fn(), auth: { user: null as null | { id: string }, loading: false } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));
vi.mock("@/hooks/core/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/marketplace/picture", async (real) => ({ ...(await real<object>()), readPicture: async () => ({ phash: "f0f0f0f0f0f0f0f0", colours: ["blue"], shape: "landscape" }) }));

import { ShopProvider } from "@/components/marketplace/ShopFrame";
import { FIGURE_WORDS, STANDARD, type ShopPage } from "@/lib/marketplace/page";
import MarketplacePhoto from "@/pages/MarketplacePhoto";
import MarketplaceShop from "@/pages/MarketplaceShop";

const id = (n: number) => `00000000-0000-4000-8000-0000000000e${n}`;
const key = (n: number) => `market/preview/${id(n)}.webp`;
const photo = (n: number, title: string, seller = "Ananya") => ({ id: id(n), seller_id: id(8 + (seller === "Ananya" ? 0 : 1)), seller_name: seller, seller_handle: null, seller_avatar: null,
  title, tags: ["sea"], price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, preview_key: key(n), preview_w: 1200, preview_h: 800, listed_at: "2026-12-20T10:00:00Z",
  category: null, choice: false, loved: false, total: 1 });
const detail = (n: number, title: string, seller?: string) => ({ ...photo(n, title, seller), description: null, width: 6000, height: 4000, file_type: "JPG", file_bytes: 5e6, model_release: false, property_release: false });

let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
/** Like the real supabase builder: it can be awaited and has `then`, but no `catch`. */
const thenable = (data: unknown) => ({ then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok, bad) });
beforeEach(() => {
  auth.user = null;
  answers = { mp_shop_photos: () => [photo(1, "Shore")], mp_shop_tags: () => [{ tag: "sea", photos: 1 }] };
  rpc.mockReset().mockImplementation((fn: string, b?: Record<string, unknown>) => thenable(answers[fn]?.(b ?? {}) ?? null));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  URL.createObjectURL = () => "blob:picture";
  URL.revokeObjectURL = () => undefined;
});

const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; };
const at = (path: string, page: ShopPage = STANDARD) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ShopProvider value={{ open: true, ready: true, page, may: { buy: true, sell: true, hearts: true, picture: true }, figureWords: FIGURE_WORDS }}>
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/marketplace" element={<MarketplaceShop />} />
          <Route path="/marketplace/photo/:id" element={<MarketplacePhoto />} />
        </Routes>
      </MemoryRouter>
    </ShopProvider>
  </QueryClientProvider>,
);
const search = (word: string) => {
  fireEvent.change(screen.getByRole("combobox", { name: "Search photos" }), { target: { value: word } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
};

describe("a member's search", () => {
  it("does not break the page and is noted once, with what its own search found", async () => {
    auth.user = { id: id(7) };
    answers.mp_shop_photos = (b) => (b._q === "nothing here" ? [] : [photo(1, "Shore")]);
    at("/marketplace?q=sea");
    expect(await screen.findByRole("link", { name: /^Shore/ })).toBeInTheDocument();
    await waitFor(() => expect(calls("mp_search_note")).toEqual([{ _q: "sea", _found: true }]));
    search("nothing here");
    expect(await screen.findByText("No photo found for “nothing here”.")).toBeInTheDocument();
    // while the new photos were on their way the old ones were still on screen: they must not count for the new word
    await waitFor(() => expect(calls("mp_search_note")).toEqual([{ _q: "sea", _found: true }, { _q: "nothing here", _found: false }]));
    expect(screen.getByRole("heading", { name: "“nothing here”" })).toBeInTheDocument();
  });
  it("of a visitor is not noted", async () => {
    at("/marketplace?q=sea");
    expect(await screen.findByRole("link", { name: /^Shore/ })).toBeInTheDocument();
    expect(calls("mp_search_note")).toEqual([]);
  });
});

describe("the front page", () => {
  it("shows the names of the photographers", async () => {
    answers.mp_shop_people = () => [{ seller_id: id(8), seller_name: "Ananya Sen", seller_handle: "ananya", seller_avatar: "https://cdn.example.com/avatars/today.webp", bio: "Sea and boats", cover: key(1), photos: 3 }];
    at("/marketplace");
    const part = (await screen.findByRole("heading", { name: "Meet the photographers" })).closest("section")!;
    expect(await within(part).findByRole("link", { name: /Ananya Sen/ })).toHaveAttribute("href", "/marketplace/by/ananya");
    expect(within(part).getByText("3 photos")).toBeInTheDocument();
    // Owner, 30 Dec 2026: the shop photo stays, and the photographer's own profile picture stands on it
    expect(part.querySelector(".pic .cover")).toBeInTheDocument();
    expect(part.querySelector(".pic .face img")).toHaveAttribute("src", "https://cdn.example.com/avatars/today.webp");
  });
  it("shows the first letter for a photographer without a profile picture", async () => {
    answers.mp_shop_people = () => [{ seller_id: id(8), seller_name: "Ananya Sen", seller_handle: "ananya", seller_avatar: null, bio: null, cover: key(1), photos: 1 }];
    at("/marketplace");
    const part = (await screen.findByRole("heading", { name: "Meet the photographers" })).closest("section")!;
    await within(part).findByRole("link", { name: /Ananya Sen/ });
    expect(part.querySelector(".pic .face")).toHaveTextContent("A");
  });
  it("credits the top photo the admin chose from the shop, also when it is not Editor's choice", async () => {
    answers.mp_shop_photos = (b) => (b._choice ? [{ ...photo(1, "Shore"), choice: true }] : [photo(1, "Shore")]);
    answers.mp_shop_photo = (b) => (b._id === id(2) ? [detail(2, "Old pier", "Ravi Das")] : []);
    at("/marketplace", { ...STANDARD, hero: { ...STANDARD.hero, photo: key(2), change: "same" } });
    await waitFor(() => expect(document.querySelector(".credit")).toHaveTextContent("Photo: Ravi Das"));
    expect(calls("mp_shop_photo")).toEqual([{ _id: id(2) }]);
  });
  it("credits nobody for a picture the admin uploaded", async () => {
    answers.mp_shop_photos = (b) => (b._choice ? [{ ...photo(1, "Shore"), choice: true }] : [photo(1, "Shore")]);
    at("/marketplace", { ...STANDARD, hero: { ...STANDARD.hero, photo: "https://cdn.example.com/page/top.webp", change: "same" } });
    expect(await screen.findByRole("heading", { name: "Editor's choice" })).toBeInTheDocument();
    expect(document.querySelector(".credit")).toBeNull();
    expect(calls("mp_shop_photo")).toEqual([]);
  });
});

describe("the search bar of a photo page", () => {
  beforeEach(() => { answers.mp_shop_photo = () => [detail(1, "Shore")]; });
  it("leads a search to the shop", async () => {
    at(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByRole("heading", { name: "Shore" })).toBeInTheDocument();
    search("old boats");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/marketplace?q=old%20boats"));
    await waitFor(() => expect(calls("mp_shop_photos").at(-1)).toMatchObject({ _q: "old boats" }));
  });
  it("hands a chosen picture to the shop, which searches with it", async () => {
    answers.mp_shop_by_picture = () => [{ ...photo(1, "Shore"), total: 1 }];
    at(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Search with a picture" }));
    const file = new File([new Uint8Array(64)], "mine.jpg", { type: "image/jpeg" });
    fireEvent.change(await screen.findByLabelText("Choose a picture"), { target: { files: [file] } });
    expect(await screen.findByRole("heading", { name: "We found your picture" })).toBeInTheDocument();
    expect(screen.getByTestId("where").textContent).toBe("/marketplace");
    expect(calls("mp_shop_by_picture")).toEqual([{ _phash: "f0f0f0f0f0f0f0f0", _colours: ["blue"], _shape: "landscape", _limit: 40 }]);
  });
});
