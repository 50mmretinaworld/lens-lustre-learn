/** Sell your photos as drawn (s-sell, Owner 29 Dec 2026): many photos at once, category needed, numbers per photo,
 *  search / state / many at once, the edit words of item 81, messages from the team, the money strip. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, tables, auth, upload } = vi.hoisted(() => ({
  rpc: vi.fn(), tables: {} as Record<string, unknown>, auth: { user: { id: "00000000-0000-4000-8000-0000000000f9" } as null | { id: string }, loading: false },
  upload: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => {
  const from = (t: string) => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: tables[t] ?? null, error: null }) }; return q; };
  return { supabase: { rpc, from } };
});
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));
vi.mock("@/lib/marketplace/uploadJobs", async (real) => ({ ...(await real<object>()), addMarketUpload: upload,
  addMarketUploads: (l: unknown[], d: unknown) => Promise.all(l.map((n) => upload(n, d).then((job: unknown) => ({ job }), (error: unknown) => ({ error })))) }));

import { ShopProvider } from "@/components/marketplace/ShopFrame";
import SellerPhotos from "@/components/marketplace/SellerPhotos";
import type { MarketSettings } from "@/lib/marketplace/api";
import { FIGURE_WORDS, STANDARD } from "@/lib/marketplace/page";
import MarketplaceSell from "@/pages/MarketplaceSell";

const id = (n: number) => `00000000-0000-4000-8000-0000000000e${n}`;
const settings: MarketSettings = {
  commission_pct: 10, commission_pct_usd: 30, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40, max_photos_per_seller: 50,
  price_steps: [199, 349, 999], price_steps_usd: [500, 2000], agreement_version: "2026-12-v2", remove_gps: true, updated_at: "2026-12-20T10:00:00Z",
};
const mine = (n: number, title: string, o: Record<string, unknown> = {}) => ({
  id: id(n), title, description: "", tags: ["india"], price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, model_release: false, property_release: false,
  status: "live", preview_key: null, preview_w: null, preview_h: null, width: null, height: null, fail_code: null, review_note: null,
  created_at: `2026-12-2${n}T10:00:00Z`, ready_at: null, reviewed_at: null, category: null, price_ask: null, ...o,
});

let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
beforeEach(() => {
  answers = {};
  for (const k of Object.keys(tables)) delete tables[k];
  rpc.mockReset().mockImplementation(async (fn: string, b?: Record<string, unknown>) => ({ data: answers[fn]?.(b ?? {}) ?? null, error: null }));
  upload.mockReset().mockResolvedValue({ id: id(9) });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  URL.createObjectURL = () => "blob:photo";
  URL.revokeObjectURL = () => undefined;
});

const shop = { open: true, ready: true, page: STANDARD, may: { buy: true, sell: true, hearts: true, picture: true }, figureWords: FIGURE_WORDS };
const choose = (box: HTMLElement, option: RegExp | string) => { fireEvent.click(box); fireEvent.click(screen.getByRole("option", { name: option })); };
const jpg = (name: string) => new File([new Uint8Array(200_000)], name, { type: "image/jpeg" });

describe("Add photos, many at once (items 24 and 57)", () => {
  it("one price, category and tags for all, a title each, and one upload job per photo", async () => {
    answers.mp_my_photos = () => [];
    render(<SellerPhotos settings={settings} />);
    fireEvent.change(screen.getByLabelText("Photo files"), { target: { files: [jpg("Childhood.jpg"), jpg("Kingfisher_dive.jpg"), jpg("Tea-hills.jpg")] } });
    expect(await screen.findByDisplayValue("Kingfisher dive")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Title of photo 3"), { target: { value: "Tea hills at dawn" } });
    const price = screen.getByRole("group", { name: "Price of all 3" });
    choose(within(price).getAllByRole("combobox", { name: "Standard licence" })[0], /349/);
    choose(within(price).getAllByRole("combobox", { name: "Extended licence" })[0], /999/);
    fireEvent.change(screen.getByLabelText("Tags of all 3"), { target: { value: "nature, india" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /I took these photos myself/ }));
    // the category is needed
    fireEvent.click(screen.getByRole("button", { name: "Upload 3 photos" }));
    expect(await screen.findByText("A category is needed.")).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
    choose(screen.getByRole("combobox", { name: "Category of all 3" }), "Wildlife");
    fireEvent.click(screen.getByRole("button", { name: "Upload 3 photos" }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    const sent = upload.mock.calls.map((c) => c[0]);
    expect(sent.map((x) => x.details.title)).toEqual(["Childhood", "Kingfisher dive", "Tea hills at dawn"]);
    for (const x of sent) expect(x).toMatchObject({ category: "wildlife", details: { price_std: 349, price_ext: 999, tags: ["nature", "india"] } });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Upload 3 photos" })).toBeNull());
  }, 20_000);
  it("one photo keeps the single form, and asks for the category too", async () => {
    answers.mp_my_photos = () => [];
    render(<SellerPhotos settings={settings} />);
    fireEvent.change(screen.getByLabelText("Photo files"), { target: { files: [jpg("Ganga.jpg")] } });
    choose((await screen.findAllByRole("combobox", { name: "Standard licence" }))[0], /199/);
    choose(screen.getAllByRole("combobox", { name: "Extended licence" })[0], /999/);
    fireEvent.click(screen.getByRole("checkbox", { name: /I took this photo myself/ }));
    fireEvent.click(screen.getByRole("button", { name: "Upload photo" }));
    expect(await screen.findByText("A category is needed.")).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  }, 20_000);
});

describe("My photos (items 23, 42, 81)", () => {
  beforeEach(() => {
    answers.mp_my_photos = () => [mine(1, "Childhood"), mine(2, "Kingfisher dive"), mine(3, "Desert wind", { status: "review" })];
    answers.mp_my_photo_stats = () => [
      { photo_id: id(1), views: 412, hearts: 18, sold: 6, earned_inr: 142000, earned_usd: 0, weeks: [20, 40, 35, 70, 90] },
      { photo_id: id(2), views: 230, hearts: 9, sold: 2, earned_inr: 64000, earned_usd: 0, weeks: [50, 30, 45, 40, 60] },
    ];
    answers.mp_photo_update = () => "live";
  });
  it("shows the own numbers, filters by state and search", async () => {
    render(<SellerPhotos settings={settings} />);
    expect(await screen.findByText("412 views, 18 hearts, 6 sold, ₹1,420 earned")).toBeInTheDocument();
    expect(screen.getByText("Only the photographer sees these numbers of their own photos.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "In review 1" }));
    expect(screen.queryByText("Childhood")).toBeNull();
    expect(screen.getByText("Desert wind")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All 3" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search my photos" }), { target: { value: "king" } });
    expect(screen.queryByText("Childhood")).toBeNull();
    expect(screen.getByText("Kingfisher dive")).toBeInTheDocument();
  });
  it("changes the price of the chosen photos through the same rules, and removes them after asking", async () => {
    answers.mp_photo_remove = () => "removed";
    render(<SellerPhotos settings={settings} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Choose Childhood" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose Kingfisher dive" }));
    const bar = screen.getByRole("group", { name: "Chosen photos" });
    expect(within(bar).getByText("2 chosen")).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "Change price" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByText("A new price works at once.")).toBeInTheDocument();
    choose(within(box).getAllByRole("combobox", { name: "Standard licence" })[0], /349/);
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("mp_photo_update")).toHaveLength(2));
    expect(calls("mp_photo_update").map((b) => [b._title, b._price_std, b._price_ext, b._tags])).toEqual([["Childhood", 349, 999, ["india"]], ["Kingfisher dive", 349, 999, ["india"]]]);
    // the chosen ones stay chosen only when they failed: choose again and remove
    fireEvent.click(await screen.findByRole("checkbox", { name: "Choose Childhood" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Chosen photos" })).getByRole("button", { name: "Remove" }));
    const ask = await screen.findByRole("alertdialog");
    expect(within(ask).getByText("Remove this photo?")).toBeInTheDocument();
    expect(calls("mp_photo_remove")).toHaveLength(0);
    fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls("mp_photo_remove")).toEqual([{ _id: id(1) }]));
  }, 15_000);
  it("the edit box of a photo on sale says what goes back to the team, and lets the category be chosen", async () => {
    render(<SellerPhotos settings={settings} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
    const box = await screen.findByRole("dialog");
    expect(within(box).getByText("A new price works at once.")).toBeInTheDocument();
    expect(within(box).getByText("A new title, text, tags or releases send the photo to our team again.")).toBeInTheDocument();
    expect(within(box).queryByText(/Saving sends the photo for review again/)).toBeNull();
    choose(within(box).getByRole("combobox", { name: "Category" }), "Bird");
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("mp_photo_category")).toEqual([{ _id: id(1), _category: "bird" }]));
  });
});

describe("Messages from the team (item 44)", () => {
  it("lists what the team did, with dates, and answers a price question", async () => {
    answers.mp_my_photos = () => [];
    answers.mp_my_team_news = () => [
      { at: "2026-12-29T08:00:00Z", kind: "price_asked", photo_id: id(3), title: "Desert wind", note: null, state: "open", ask_id: id(7), ask: { asked: [799, 1999, null, null], was: [1499, 2999, null, null] } },
      { at: "2026-12-27T08:00:00Z", kind: "turned_down", photo_id: id(4), title: "Old boat", note: "The horizon is not straight.", state: null, ask_id: null, ask: null },
    ];
    render(<SellerPhotos settings={settings} />);
    const box = within((await screen.findByRole("heading", { name: "Messages from the team" })).closest("section")!);
    expect(await box.findByText("Desert wind: another price asked")).toBeInTheDocument();
    expect(box.getByText("29 Dec. We ask for ₹799 in place of ₹1,499.")).toBeInTheDocument();
    expect(box.getByText("27 Dec. The horizon is not straight.")).toBeInTheDocument();
    fireEvent.click(box.getByRole("button", { name: "Answer" }));
    fireEvent.click(box.getByRole("button", { name: "Yes, change it" }));
    await waitFor(() => expect(calls("mp_price_answer")).toEqual([{ _id: id(7), _yes: true }]));
  });
});

describe("the money strip (item 43)", () => {
  it("held with the next free day, sent to the Wallet, licences sold, and Open my Wallet", async () => {
    answers.feature_allowed_me = () => true;
    answers.mp_my_photos = () => [];
    const sale = (minor: number, status: string, hold: string) => ({ id: `${minor}`, photo_id: id(1), title: "T", licence: "standard", currency: "inr", channel: "web",
      shown_minor: 0, paid_minor: 0, fee_minor: 0, commission_pct: 10, commission_minor: 0, photographer_minor: minor, status, licence_no: "50MM-2026-000001",
      paid_at: "2026-12-01T10:00:00Z", hold_until: hold, released_at: null, wallet_usd: null, usd_rate: null });
    answers.mp_my_sales = () => [sale(48000, "paid", "2027-01-04T10:00:00Z"), sale(167000, "paid", "2027-01-30T10:00:00Z"), sale(725000, "released", "2026-12-08T10:00:00Z")];
    tables.mp_settings = settings;
    tables.mp_agreements = { version: "2026-12-v2", points: ["One."], is_draft: false, created_at: "2026-12-28T10:00:00Z" };
    tables.mp_sellers = { status: "approved", legal_name: "A B", pan_last4: "123A", about_work: null, agreement_version: "2026-12-v2", applied_at: "2026-12-20T10:00:00Z", reviewed_at: "2026-12-21T10:00:00Z", admin_note: null, own_limit: null };
    render(<ShopProvider value={shop}><MemoryRouter><MarketplaceSell /></MemoryRouter></ShopProvider>);
    const strip = within(await screen.findByRole("region", { name: "Your earnings" }));
    expect(await strip.findByText("₹2,150")).toBeInTheDocument();
    expect(strip.getByText("held, ₹480 free on 4 Jan")).toBeInTheDocument();
    expect(strip.getByText("₹7,250")).toBeInTheDocument();
    expect(strip.getByText("licences sold")).toBeInTheDocument();
    expect(strip.getByRole("link", { name: "Open my Wallet" })).toHaveAttribute("href", "/wallet");
  });
});
