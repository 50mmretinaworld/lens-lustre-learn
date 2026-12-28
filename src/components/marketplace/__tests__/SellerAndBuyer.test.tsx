/** The photographer's and the buyer's own pages: category and price question (SQL 20261228_8170), "Who can apply to sell", a licence as it was bought. */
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
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string | null }) => <>{name}</> }));
vi.mock("@/lib/marketplace/photos", async (real) => ({ ...(await real<object>()), uploadPhoto: upload }));

import { ShopProvider } from "@/components/marketplace/ShopFrame";
import SellerPhotos from "@/components/marketplace/SellerPhotos";
import type { MarketSettings } from "@/lib/marketplace/api";
import { AGREEMENT_VERSION } from "@/lib/marketplace/agreement";
import { STANDARD } from "@/lib/marketplace/page";
import MarketplacePurchases from "@/pages/MarketplacePurchases";
import MarketplaceSell from "@/pages/MarketplaceSell";

const id = (n: number) => `00000000-0000-4000-8000-0000000000f${n}`;
const settings: MarketSettings = {
  commission_pct: 10, commission_pct_usd: 30, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40, max_photos_per_seller: 50,
  price_steps: [199, 999], price_steps_usd: [500, 2000], agreement_version: AGREEMENT_VERSION, remove_gps: true, updated_at: "2026-12-20T10:00:00Z",
};
const mine = (n: number, title: string, o: Record<string, unknown> = {}) => ({
  id: id(n), title, description: "", tags: [], price_std: 199, price_ext: 999, price_std_usd: null, price_ext_usd: null, model_release: false, property_release: false,
  status: "live", preview_key: null, preview_w: null, preview_h: null, width: null, height: null, fail_code: null, review_note: null,
  created_at: "2026-12-20T10:00:00Z", ready_at: null, reviewed_at: null, category: null, price_ask: null, ...o,
});
const ask = (n: number) => ({ id: id(n), price_std: 499, price_ext: 1999, price_std_usd: null, price_ext_usd: null, note: null });

let answers: Record<string, (b: Record<string, unknown>) => unknown>;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
beforeEach(() => {
  answers = {};
  for (const k of Object.keys(tables)) delete tables[k];
  rpc.mockReset().mockImplementation(async (fn: string, b?: Record<string, unknown>) => ({ data: answers[fn]?.(b ?? {}) ?? null, error: null }));
  upload.mockReset().mockResolvedValue(id(5));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => undefined;
  URL.createObjectURL = () => "blob:photo";
  URL.revokeObjectURL = () => undefined;
});

const shop = (sell: boolean) => ({ open: true, ready: true, page: STANDARD, may: { buy: true, sell, hearts: true, picture: true } });
/** A Radix select: open it, pick the option. */
const choose = (box: HTMLElement, option: RegExp | string) => {
  fireEvent.click(box);
  fireEvent.click(screen.getByRole("option", { name: option }));
};

describe("a photographer's photos", () => {
  it("picks a category on upload", async () => {
    answers.mp_my_photos = () => [];
    render(<SellerPhotos settings={settings} />);
    const file = new File([new Uint8Array(200_000)], "Ganga ghats.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByLabelText("Photo file"), { target: { files: [file] } });
    choose(await screen.findByRole("combobox", { name: "Category" }), "Wildlife");
    choose(screen.getAllByRole("combobox", { name: "Standard licence" })[0], /199/);
    choose(screen.getAllByRole("combobox", { name: "Extended licence" })[0], /999/);
    fireEvent.click(screen.getByRole("checkbox", { name: /I took this photo myself/ }));
    fireEvent.click(screen.getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(calls("mp_photo_category")).toEqual([{ _id: id(5), _category: "wildlife" }]));
    expect(upload.mock.calls[0][1]).toMatchObject({ title: "Ganga ghats", price_std: 199, price_ext: 999, rights_confirmed: true });
  }, 15_000); // the first test of the file also pays for loading the select and dialog modules
  it("picks a category when editing a photo that is not on sale yet", async () => {
    answers.mp_my_photos = () => [mine(1, "Kingfisher", { status: "review" })];
    answers.mp_photo_update = () => "review";
    render(<SellerPhotos settings={settings} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const box = await screen.findByRole("dialog");
    choose(within(box).getByRole("combobox", { name: "Category" }), "Bird");
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("mp_photo_update")).toHaveLength(1));
    expect(calls("mp_photo_category")).toEqual([{ _id: id(1), _category: "bird" }]);
    expect(rpc.mock.calls.map((c) => c[0]).filter((f) => f !== "mp_my_photos")).toEqual(["mp_photo_category", "mp_photo_update"]);
  });
  it("answers our team's price question with yes, and with no", async () => {
    answers.mp_my_photos = () => [mine(1, "Kingfisher", { price_ask: ask(3) }), mine(2, "Tea stall", { price_ask: ask(4) })];
    render(<SellerPhotos settings={settings} />);
    const card = async (title: string) => within((await screen.findByText(title)).closest("li")!);
    expect((await card("Kingfisher")).getByText("We ask for another price")).toBeInTheDocument();
    fireEvent.click((await card("Kingfisher")).getByRole("button", { name: "Yes, change it" }));
    await waitFor(() => expect(calls("mp_price_answer")).toEqual([{ _id: id(3), _yes: true }]));
    fireEvent.click((await card("Tea stall")).getByRole("button", { name: "No, keep my price" }));
    await waitFor(() => expect(calls("mp_price_answer")).toEqual([{ _id: id(3), _yes: true }, { _id: id(4), _yes: false }]));
  });
});

describe("/marketplace/sell when applications are switched off", () => {
  const open = (sell: boolean) => render(<ShopProvider value={shop(sell)}><MemoryRouter><MarketplaceSell /></MemoryRouter></ShopProvider>);
  beforeEach(() => {
    answers.feature_allowed_me = () => true;
    tables.mp_settings = settings;
  });
  it("tells a new member, and shows no form", async () => {
    open(false);
    expect(await screen.findByText("We are not taking new applications at the moment.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply to sell" })).toBeNull();
  });
  it("shows the form when they are on", async () => {
    open(true);
    expect(await screen.findByRole("button", { name: "Apply to sell" })).toBeInTheDocument();
    expect(screen.queryByText("We are not taking new applications at the moment.")).toBeNull();
  });
});

describe("My purchases", () => {
  it("shows the licence rules a purchase was bought with", async () => {
    const bought = { id: id(6), photo_id: id(1), title: "Kingfisher", licence: "standard", currency: "inr", paid_minor: 19900, status: "paid", licence_no: "MP-2026-000123",
      downloads: 1, download_limit: 5, paid_at: "2026-12-20T10:00:00Z", preview_key: null, seller_id: id(8), seller_name: "Ananya", seller_handle: null, can_download: true };
    answers.mp_my_purchases = () => [
      { ...bought, licence_words: { name: "Web", line: "Websites only.", yes: ["Websites and blogs", "Up to 500 prints"] } },
      { ...bought, id: id(7), title: "Tea stall", licence: "extended", licence_no: "MP-2026-000099", licence_words: null },   // bought before the words were kept
    ];
    render(<MemoryRouter><MarketplacePurchases /></MemoryRouter>);
    const row = within((await screen.findByText("MP-2026-000123")).closest("li")!);
    expect(row.getByText("Web licence")).toBeInTheDocument();
    expect(row.getByText("What this licence allows")).toBeInTheDocument();
    expect(row.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Websites and blogs", "Up to 500 prints"]);
    const older = within(screen.getByText("MP-2026-000099").closest("li")!);
    expect(older.getByText("Extended licence")).toBeInTheDocument();
    expect(older.queryByText("What this licence allows")).toBeNull();
  });
});
