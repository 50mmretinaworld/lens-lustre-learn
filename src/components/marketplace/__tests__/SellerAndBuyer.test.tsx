/** The photographer's and the buyer's own pages: category and price question (SQL 20261228_8170), "Who can apply to sell", a licence as it was bought. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
vi.mock("@/lib/marketplace/uploadJobs", async (real) => ({ ...(await real<object>()), addMarketUpload: upload }));

import { ShopProvider } from "@/components/marketplace/ShopFrame";
import SellerPhotos from "@/components/marketplace/SellerPhotos";
import type { MarketSettings } from "@/lib/marketplace/api";
import { FIGURE_WORDS, STANDARD } from "@/lib/marketplace/page";
import MarketplacePurchases from "@/pages/MarketplacePurchases";
import MarketplaceSell from "@/pages/MarketplaceSell";

const id = (n: number) => `00000000-0000-4000-8000-0000000000f${n}`;
const settings: MarketSettings = {
  commission_pct: 10, commission_pct_usd: 30, store_fee_pct: 15, coupon_max_pct: 50, hold_days: 7, max_original_mb: 40, max_photos_per_seller: 50,
  price_steps: [199, 999], price_steps_usd: [500, 2000], agreement_version: "2026-12-v2", remove_gps: true, updated_at: "2026-12-20T10:00:00Z",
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

const shop = (sell: boolean) => ({ open: true, ready: true, page: STANDARD, may: { buy: true, sell, hearts: true, picture: true }, figureWords: FIGURE_WORDS });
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
    fireEvent.change(screen.getByLabelText("Photo files"), { target: { files: [file] } });
    choose(await screen.findByRole("combobox", { name: "Category" }), "Wildlife");
    choose(screen.getAllByRole("combobox", { name: "Standard licence" })[0], /199/);
    choose(screen.getAllByRole("combobox", { name: "Extended licence" })[0], /999/);
    fireEvent.click(screen.getByRole("checkbox", { name: /I took this photo myself/ }));
    fireEvent.click(screen.getByRole("button", { name: "Upload photo" }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    expect(upload.mock.calls[0][0]).toMatchObject({ file, category: "wildlife", details: { title: "Ganga ghats", price_std: 199, price_ext: 999 } });
    // the form is free at once for the next photo
    await waitFor(() => expect(screen.queryByRole("button", { name: "Upload photo" })).not.toBeInTheDocument());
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
    expect(rpc.mock.calls.map((c) => c[0]).filter((f) => f === "mp_photo_category" || f === "mp_photo_update")).toEqual(["mp_photo_category", "mp_photo_update"]);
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

describe("the progress of a new photo (Card Design: My photos as drawn)", () => {
  it("shows the state on the picture, the steps done and one line of help", async () => {
    answers.mp_my_photos = () => [mine(1, "Kingfisher", { status: "queued" }), mine(2, "Tea stall", { status: "review" }), mine(3, "Ferry")];
    render(<SellerPhotos settings={settings} />);
    const card = async (title: string) => (await screen.findByText(title)).closest("li")!;
    const done = (c: HTMLElement) => c.querySelectorAll(".mpb-steps i.f").length;
    const one = await card("Kingfisher"), two = await card("Tea stall"), three = await card("Ferry");
    expect(within(one).getByText("Waiting for preview")).toHaveClass("mpb-state");
    expect(within(one).getByText("Making the preview. This usually takes 1 to 5 minutes.")).toBeInTheDocument();
    expect(done(one)).toBe(1);
    expect(within(two).getByText("Our team checks it. We will tell you the result.")).toBeInTheDocument();
    expect(done(two)).toBe(2);
    expect(within(three).getByText("On sale")).toHaveClass("ok");
    expect(within(three).getByText("Buyers can see it in the shop.")).toBeInTheDocument();
    expect(done(three)).toBe(3);
    // Remove stays, as a small button on the picture
    expect(within(three).getByRole("button", { name: "Remove Ferry" })).toBeInTheDocument();
  });
});

describe("the card view (Card Design)", () => {
  const key = (n: number) => `market/preview/${id(n)}.webp`;
  it("Change view on a card on sale saves the view without sending the photo to review", async () => {
    answers.mp_my_photos = () => [mine(1, "Ferry", { preview_key: key(1), preview_w: 1200, preview_h: 800 })];
    answers.mp_photo_card = () => ({ view: null, auto: null });
    render(<SellerPhotos settings={settings} />);
    const card = within((await screen.findByText("Ferry")).closest("li")!);
    fireEvent.click(card.getByRole("button", { name: "Change view" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByRole("img", { name: /Card view\. Drag to move the photo/ })).toBeInTheDocument();
    for (const k of ["Auto", "Left", "Middle", "Right", "Close-up", "Whole photo"]) expect(within(box).getByRole("button", { name: k })).toBeInTheDocument();
    fireEvent.click(within(box).getByRole("button", { name: "Whole photo" }));
    fireEvent.click(within(box).getByRole("button", { name: "White" }));
    fireEvent.click(within(box).getByRole("button", { name: "Save this view" }));
    await waitFor(() => expect(calls("mp_photo_card")).toHaveLength(1));
    expect(calls("mp_photo_card")[0]).toMatchObject({ _id: id(1), _view: { mode: "whole", bg: "light", k: "whole" }, _usual: false });
    expect(calls("mp_photo_update")).toHaveLength(0);
  }, 15_000); // the first pop-up of the file pays for loading the editor
  it("keyboard on the picture: arrows move, plus zooms, Undo goes back", async () => {
    answers.mp_my_photos = () => [mine(1, "Ferry", { preview_key: key(1), preview_w: 1200, preview_h: 800 })];
    render(<SellerPhotos settings={settings} />);
    fireEvent.click(within((await screen.findByText("Ferry")).closest("li")!).getByRole("button", { name: "Change view" }));
    const box = await screen.findByRole("dialog");
    const zoom = within(box).getByRole("slider", { name: /Zoom/ }) as HTMLInputElement;
    expect(zoom.value).toBe("100");
    const pic = within(box).getByRole("img", { name: /Card view/ });
    fireEvent.keyDown(pic, { key: "+" });
    expect(zoom.value).toBe("108");
    fireEvent.keyDown(pic, { key: "ArrowLeft" });
    expect(within(box).getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    expect(zoom.value).toBe("100");
    expect(within(box).getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("/marketplace/sell and the seller agreement", () => {
  const AGREEMENT = { version: "2026-12-v2", points: ["I took every photo.", "Second point."], is_draft: false, created_at: "2026-12-28T10:00:00Z" };
  const seller = (v: string) => ({ status: "approved", legal_name: "A B", pan_last4: "123A", about_work: null, agreement_version: v, applied_at: "2026-12-20T10:00:00Z", reviewed_at: "2026-12-21T10:00:00Z", admin_note: null, own_limit: null });
  const open = () => render(<ShopProvider value={shop(true)}><MemoryRouter><MarketplaceSell /></MemoryRouter></ShopProvider>);
  beforeEach(() => {
    answers.feature_allowed_me = () => true;
    answers.mp_my_photos = () => [mine(1, "Kingfisher")];
    answers.mp_my_sales = () => [];
    tables.mp_settings = settings;
    tables.mp_agreements = AGREEMENT;
  });
  it("shows the text of the database and applies with its version", async () => {
    open();
    expect(await screen.findByText("Seller agreement (version 2026-12-v2)")).toBeInTheDocument();
    expect(screen.getByText("Second point.")).toBeInTheDocument();
    expect(screen.queryByText(/^Draft:/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Full legal name/), { target: { value: "Asha Rao" } });
    fireEvent.change(screen.getByLabelText(/Last 4 characters/), { target: { value: "123A" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /I accept it/ }));
    fireEvent.click(screen.getByRole("button", { name: "Apply to sell" }));
    await waitFor(() => expect(calls("mp_seller_apply")[0]).toMatchObject({ _agreement_version: "2026-12-v2" }));
  });
  it("asks an approved photographer to accept a changed agreement before adding a photo", async () => {
    tables.mp_sellers = seller("2026-12-v1");
    answers.mp_seller_accept = () => { tables.mp_sellers = seller("2026-12-v2"); return null; };
    open();
    expect(await screen.findByText("The seller agreement has changed")).toBeInTheDocument();
    expect(await screen.findByText("Kingfisher")).toBeInTheDocument();          // photos stay visible
    expect(screen.queryByLabelText("Photo files")).toBeNull();
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I accept it/ }));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls("mp_seller_accept")).toEqual([{ _version: "2026-12-v2" }]));
    expect(await screen.findByLabelText("Photo files")).toBeInTheDocument();
    expect(screen.queryByText("The seller agreement has changed")).toBeNull();
  });
});

describe("/marketplace/sell when applications are switched off", () => {
  const open = (sell: boolean) => render(<ShopProvider value={shop(sell)}><MemoryRouter><MarketplaceSell /></MemoryRouter></ShopProvider>);
  beforeEach(() => {
    answers.feature_allowed_me = () => true;
    tables.mp_settings = settings;
    tables.mp_agreements = { version: "2026-12-v2", points: ["One."], is_draft: true, created_at: "2026-12-28T10:00:00Z" };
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
    answers.mp_cart_ids = () => [];
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/marketplace/purchases?tab=bought"]}><MarketplacePurchases /></MemoryRouter></QueryClientProvider>);
    const row = within((await screen.findByText("MP-2026-000123")).closest("li")!);
    expect(row.getByText(/, Web$/)).toBeInTheDocument();
    for (const b of ["Download", "Receipt (PDF)", "Licence (PDF)", "Help"]) expect(row.getByRole("button", { name: b })).toBeEnabled();
    expect(row.getByText("What this licence allows")).toBeInTheDocument();
    expect(row.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Websites and blogs", "Up to 500 prints"]);
    const older = within(screen.getByText("MP-2026-000099").closest("li")!);
    expect(older.getByText(/, Extended$/)).toBeInTheDocument();
    expect(older.queryByText("What this licence allows")).toBeNull();
  });

  it("asks for help and for more downloads", async () => {
    const bought = { photo_id: id(1), licence: "standard", currency: "inr", paid_minor: 9900, status: "paid", download_limit: 5, paid_at: "2026-12-28T10:00:00Z", preview_key: null,
      seller_id: id(8), seller_name: "Ananya", seller_handle: null, licence_words: null };
    let asked = false;
    answers.mp_my_purchases = () => [
      { ...bought, id: id(6), title: "Childhood", licence_no: "50MM-2026-000001", downloads: 2, can_download: true, asks: { file: "2026-12-29T10:00:00Z" } },
      { ...bought, id: id(7), title: "Kingfisher dive", licence_no: "50MM-2026-000002", downloads: 5, can_download: false, asks: asked ? { more: "2026-12-29T10:00:00Z" } : null },
    ];
    answers.mp_cart_ids = () => [];
    answers.mp_order_help = () => { asked = true; return id(9); };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/marketplace/purchases?tab=bought"]}><MarketplacePurchases /></MemoryRouter></QueryClientProvider>);
    const used = within((await screen.findByText("50MM-2026-000002")).closest("li")!);
    expect(used.getByText("All 5 downloads are used.")).toBeInTheDocument();
    expect(used.queryByRole("button", { name: "Download" })).toBeNull();
    fireEvent.click(used.getByRole("button", { name: "Ask for more downloads" }));
    await waitFor(() => expect(calls("mp_order_help").at(-1)).toEqual({ _order: id(7), _kind: "more", _words: null }));
    expect(await screen.findByRole("button", { name: "Asked for more" })).toBeDisabled();

    fireEvent.click(within(screen.getByText("50MM-2026-000001").closest("li")!).getByRole("button", { name: "Help" }));
    const box = within(await screen.findByRole("dialog"));
    expect(box.getByRole("button", { name: "Wrong file" })).toBeDisabled();                       // asked before
    fireEvent.change(box.getByLabelText("Tell us more"), { target: { value: " The file stops at 40%. " } });
    fireEvent.click(box.getByRole("button", { name: "Send to the team" }));
    await waitFor(() => expect(calls("mp_order_help").at(-1)).toEqual({ _order: id(6), _kind: "download", _words: "The file stops at 40%." }));
  });
});
