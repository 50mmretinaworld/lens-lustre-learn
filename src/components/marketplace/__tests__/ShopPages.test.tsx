/**
 * The shop's public pages, 29 Dec 2026 (works 12, 38–41, 51–54, 77–80, 82; SQL 20261229_8320): the photo page's full screen,
 * Share, photo number, full licence and tax line; the photographer's header and the search inside a photographer's page;
 * "Did you mean …?" and the empty page; "about ₹" for dollar-only photos.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, auth, social } = vi.hoisted(() => ({
  rpc: vi.fn(),
  auth: { user: null as null | { id: string }, loading: false },
  social: { admin: false, allowed: true, reach: true, following: false, toggleFollow: vi.fn() },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));
vi.mock("@/components/PresenceAvatar", () => ({ default: () => <span data-testid="avatar" /> }));
vi.mock("@/hooks/core/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/core/useIsAdmin", () => ({ useIsAdmin: () => ({ isAdmin: social.admin, loading: false }) }));
vi.mock("@/hooks/messages/useMessagingAllowed", () => ({ useMessagingAllowed: () => social.allowed }));
vi.mock("@/hooks/messages/useCanReachMember", () => ({ useCanReachMember: () => social.reach }));
vi.mock("@/hooks/social/useFriendFollow", () => ({
  useFriendFollow: () => ({ isFollowing: social.following, friendStatus: null, isTargetAdmin: false, followLoading: false, toggleFollow: social.toggleFollow }),
}));

import { ShopProvider } from "@/components/marketplace/ShopFrame";
import { sellerLine } from "@/components/marketplace/SellerHead";
import { FIGURE_WORDS, fullLicence, STANDARD, type ShopPage } from "@/lib/marketplace/page";
import { aboutRupees } from "@/lib/marketplace/shop";
import MarketplacePhoto from "@/pages/MarketplacePhoto";
import MarketplaceSeller from "@/pages/MarketplaceSeller";
import MarketplaceShop from "@/pages/MarketplaceShop";

const id = (n: number) => `00000000-0000-4000-8000-0000000000f${n}`;
const key = (n: number) => `market/preview/${id(n)}.webp`;
const photo = (n: number, title: string, more: Record<string, unknown> = {}) => ({ id: id(n), seller_id: id(9), seller_name: "Ananya", seller_handle: "ananya", seller_avatar: null,
  title, tags: ["sea"], price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, preview_key: key(n), preview_w: 1200, preview_h: 800, listed_at: "2026-12-20T10:00:00Z",
  category: null, choice: false, loved: false, total: 1, ...more });
const detail = (n: number, title: string) => ({ ...photo(n, title), description: null, width: 6000, height: 4000, file_type: "JPG", file_bytes: 5e6, model_release: false, property_release: false });
const seller = { seller_id: id(9), seller_name: "Ananya", seller_handle: "ananya", seller_avatar: null, bio: "Sea and boats", place: "Puri", selling_since: null, photo_count: 2 };

let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1] as Record<string, unknown>);
const thenable = (data: unknown) => ({ then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok, bad) });
beforeEach(() => {
  auth.user = null;
  Object.assign(social, { admin: false, allowed: true, reach: true, following: false });
  social.toggleFollow.mockReset();
  answers = { mp_shop_photos: () => [photo(1, "Shore")], mp_shop_tags: () => [{ tag: "sea", photos: 1 }], mp_shop_photo: () => [detail(1, "Shore")], mp_shop_seller: () => [seller] };
  rpc.mockReset().mockImplementation((fn: string, b?: Record<string, unknown>) => thenable(answers[fn]?.(b ?? {}) ?? null));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
});

const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; };
const Back = () => { const n = useNavigate(); return <button type="button" onClick={() => n(-1)}>Test back</button>; };
const at = (path: string, page: ShopPage = STANDARD) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ShopProvider value={{ open: true, ready: true, page, may: { buy: true, sell: true, hearts: true, picture: true }, figureWords: FIGURE_WORDS }}>
      <MemoryRouter initialEntries={[path]}>
        <Where /><Back />
        <Routes>
          <Route path="/marketplace" element={<MarketplaceShop />} />
          <Route path="/marketplace/photo/:id" element={<MarketplacePhoto />} />
          <Route path="/marketplace/by/:handle" element={<MarketplaceSeller />} />
        </Routes>
      </MemoryRouter>
    </ShopProvider>
  </QueryClientProvider>,
);
const where = () => screen.getByTestId("where").textContent;

describe("the words of the shop pages", () => {
  it("the photographer's line: place, about, photos on sale", () => {
    expect(sellerLine({ place: "Udaipur", bio: "Streets and festivals of Rajasthan", photo_count: 3 })).toBe("Udaipur. Streets and festivals of Rajasthan. 3 photos on sale.");
    expect(sellerLine({ place: null, bio: "", photo_count: 1 })).toBe("1 photo on sale.");
  });
  it("a dollar-only photo says about how much in rupees, for a buyer in India; never for a rupee photo", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Kolkata" } as Intl.ResolvedDateTimeFormatOptions);
    expect(aboutRupees({ price_std: null, price_ext: null, price_std_usd: 500, price_ext_usd: 2500 }, 85)).toBe("about ₹425");
    expect(aboutRupees({ price_std: 199, price_ext: 999, price_std_usd: 500, price_ext_usd: 2500 }, 85)).toBeNull();
    expect(aboutRupees({ price_std: null, price_ext: null, price_std_usd: 500, price_ext_usd: 2500 }, null)).toBeNull();
    vi.restoreAllMocks();
  });
  it("the full licence falls back to the standard text and states its limits", () => {
    expect(fullLicence({ ...STANDARD.lic.std, full: "" }, "std")).toMatch(/5,000/);
    expect(fullLicence({ ...STANDARD.lic.ext, full: "Our own words." }, "ext")).toBe("Our own words.");
  });
});

describe("the photo page", () => {
  it("opens the preview full screen, and Esc or the cross closes it", async () => {
    at(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Shore: open full screen" }));
    const view = await screen.findByRole("dialog", { name: "Shore, full screen" });
    expect(within(view).getByText("Pinch or double tap to zoom. The watermark stays.")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shore, full screen" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Shore: open full screen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close full screen" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shore, full screen" })).toBeNull());
  });
  it("Share beside the heart: copy the link of the site and WhatsApp", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    at(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    const menu = screen.getByRole("group", { name: "Share this photo" });
    expect(within(menu).getByRole("link", { name: "WhatsApp" }).getAttribute("href")).toContain("https://wa.me/?text=Shore");
    fireEvent.click(within(menu).getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^https://[^/]+/marketplace/photo/${id(1)}$`))));
    expect(await within(menu).findByRole("button", { name: "Link copied" })).toBeInTheDocument();
  });
  it("the Share menu stays while a press begins outside it, and closes with the click", async () => {
    at(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Share" }));
    const full = screen.getByRole("button", { name: "Read the full licence" });
    fireEvent.pointerDown(full);
    expect(screen.getByRole("group", { name: "Share this photo" })).toBeInTheDocument();
    fireEvent.click(full);
    expect(screen.queryByRole("group", { name: "Share this photo" })).toBeNull();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
  it("shows the photo number with a Copy button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    at(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByText("Photo number")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `Copy the photo number #${id(1).slice(0, 8)}` }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`#${id(1).slice(0, 8)}`));
  });
  it("opens the full licence beside the choice, with both licences", async () => {
    at(`/marketplace/photo/${id(1)}`);
    fireEvent.click(await screen.findByRole("button", { name: "Read the full licence" }));
    expect(await screen.findByRole("heading", { name: `${STANDARD.lic.std.name} licence` })).toBeInTheDocument();
    expect(document.querySelector(".mpk-lictext")?.textContent).toMatch(/5,000/);
    fireEvent.click(within(screen.getByRole("group", { name: "Licence" })).getByRole("button", { name: STANDARD.lic.ext.name }));
    expect(await screen.findByRole("heading", { name: `${STANDARD.lic.ext.name} licence` })).toBeInTheDocument();
  });
  it("the line about GST shows only when an admin chose one", async () => {
    const first = at(`/marketplace/photo/${id(1)}`);
    expect(await screen.findByRole("button", { name: "Read the full licence" })).toBeInTheDocument();
    expect(screen.queryByText("Price includes GST.")).toBeNull();
    first.unmount();
    at(`/marketplace/photo/${id(1)}`, { ...STANDARD, words: { ...STANDARD.words, tax: "Price includes GST." } });
    expect(await screen.findByText("Price includes GST.")).toBeInTheDocument();
  });
});

describe("a photographer's page", () => {
  it("a guest sees the header, and Follow and Message lead to sign in", async () => {
    at("/marketplace/by/ananya");
    expect(await screen.findByRole("heading", { name: "Ananya" })).toBeInTheDocument();
    expect(screen.getByText("Puri. Sea and boats. 2 photos on sale.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Follow/ }).getAttribute("href")).toMatch(/sign|auth|login/i);
    expect(screen.getByRole("link", { name: /Message/ }).getAttribute("href")).toMatch(/sign|auth|login/i);
    expect(screen.getByRole("link", { name: /Profile/ })).toHaveAttribute("href", "/ananya");
    expect(screen.queryByRole("button", { name: /Change the about text/ })).toBeNull();
  });
  it("a member follows here; Message shows only where the site allows it", async () => {
    auth.user = { id: id(7) };
    social.reach = false;
    const first = at("/marketplace/by/ananya");
    fireEvent.click(await screen.findByRole("button", { name: /Follow/ }));
    expect(social.toggleFollow).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Message/ })).toBeNull();
    first.unmount();
    Object.assign(social, { reach: true, following: true });
    at("/marketplace/by/ananya");
    expect(await screen.findByRole("button", { name: /Message/ })).toBeInTheDocument();
  });
  it("an admin changes or hides the about text the shop shows", async () => {
    social.admin = true;
    auth.user = { id: id(7) };
    at("/marketplace/by/ananya");
    fireEvent.click(await screen.findByRole("button", { name: /Change the about text/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Hide the text" }));
    await waitFor(() => expect(calls("admin_mp_seller_about")).toEqual([{ _user: id(9), _about: "" }]));
  });
  it("searches inside the page first, keeps it in the address, and Back undoes it", async () => {
    at("/marketplace/by/ananya");
    expect(await screen.findByRole("heading", { name: "Ananya" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Search photos" }), { target: { value: "boat" } });
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("Search in Ananya's photos");
    expect(options[1]).toHaveTextContent("Search in the whole shop");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(where()).toBe("/marketplace/by/ananya?q=boat"));
    await waitFor(() => expect(calls("mp_shop_photos").some((b) => b._q === "boat" && b._seller === id(9))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Test back" }));
    await waitFor(() => expect(where()).toBe("/marketplace/by/ananya"));
  });
  it("Search in the whole shop leaves the page for the shop's results", async () => {
    at("/marketplace/by/ananya");
    expect(await screen.findByRole("heading", { name: "Ananya" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Search photos" }), { target: { value: "boat" } });
    fireEvent.mouseDown((await screen.findAllByRole("option"))[1]);
    await waitFor(() => expect(where()).toBe("/marketplace?q=boat"));
  });
});

describe("a search that finds nothing", () => {
  it("asks Did you mean, and shows the photos of the corrected word", async () => {
    answers.mp_shop_photos = (b) => (b._q === "kolkata" ? [photo(2, "Howrah bridge")] : b._q ? [] : [photo(1, "Shore")]);
    answers.mp_shop_fix = () => ({ fix: "kolkata", close: [] });
    at("/marketplace?q=kolkatta");
    expect(await screen.findByText(/Did you mean/)).toHaveTextContent("Did you mean Kolkata? Showing 1 photo for it.");
    expect(screen.getByRole("link", { name: /^Howrah bridge/ })).toBeInTheDocument();
    expect(calls("mp_shop_fix")).toEqual([{ _q: "kolkatta" }]);
    fireEvent.click(screen.getByRole("button", { name: "Kolkata" }));
    await waitFor(() => expect(where()).toBe("/marketplace?q=kolkata"));
  });
  it("without a correction: close words and topics to try, and new photos", async () => {
    answers.mp_shop_photos = (b) => (b._q ? [] : [photo(3, "New dawn")]);
    answers.mp_shop_fix = () => ({ fix: null, close: ["temple"] });
    at("/marketplace?q=zzqq");
    expect(await screen.findByText("No photo found for “zzqq”.")).toBeInTheDocument();
    const ideas = await screen.findByRole("group", { name: "Try these" });
    expect(within(ideas).getAllByRole("button")[0]).toHaveTextContent("Temple");
    expect(await screen.findByRole("link", { name: /^New dawn/ })).toBeInTheDocument();
  });
  it("a short or number search does not ask for a correction", async () => {
    answers.mp_shop_photos = (b) => (b._q ? [] : [photo(1, "Shore")]);
    at("/marketplace?q=zz");
    expect(await screen.findByText("No photo found for “zz”.")).toBeInTheDocument();
    expect(calls("mp_shop_fix")).toEqual([]);
  });
});

describe("suggestions while typing", () => {
  it("photographers come first, with their picture and the number of photos", async () => {
    answers.mp_shop_find = () => ({ photos: [{ ...photo(1, "Ananya's shore") }], people: [{ id: id(9), name: "Ananya", handle: "ananya", avatar: "https://x.test/a.webp", photos: 4 }] });
    at("/marketplace");
    fireEvent.change(await screen.findByRole("combobox", { name: "Search photos" }), { target: { value: "anan" } });
    const options = await screen.findAllByRole("option", {}, { timeout: 2000 });
    await waitFor(() => expect(screen.getAllByRole("option")[0]).toHaveTextContent("Ananya"));
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Photographer, 4 photos");
    expect(options.length).toBeGreaterThan(0);
  });
});
