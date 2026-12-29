/** Admin → Marketplace: Prices and money, the seller agreement (Licences), Orders and Photographers (design of 28 Dec). */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const settings = vi.hoisted(() => ({
  commission_pct: 10, commission_pct_usd: 20, store_fee_pct: 30, coupon_max_pct: 30, hold_days: 7, max_original_mb: 40,
  max_photos_per_seller: 100, price_steps: [199, 499], price_steps_usd: [99, 500], agreement_version: "2026-12-24", remove_gps: true,
  updated_at: "2026-12-28T10:00:00Z",
}));
const agreements = vi.hoisted(() => [
  { version: "2026-12-24", points: ["First point.", "Second point."], is_draft: true, created_at: "2026-12-24T10:00:00Z" },
  { version: "2026-12-v1", points: ["Old point."], is_draft: true, created_at: "2026-12-20T10:00:00Z" },
]);
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: settings, error: null }), order: async () => ({ data: agreements, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import AgreementBox from "../AgreementBox";
import { MoneyPage } from "../MoneyPage";
import OrdersTab from "../OrdersTab";
import { SellersPage } from "../SellersPage";

const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
const order = {
  id: "o1", created_at: "2026-12-27T10:00:00Z", status: "paid", title: "Boats at dawn", photo_id: "p1", licence: "standard", currency: "inr", channel: "web",
  shown_minor: 49900, paid_minor: 49900, fee_minor: 1178, tax_minor: null, commission_pct: 10, commission_minor: 4990, photographer_minor: 43732,
  licence_no: "MP-1042", downloads: 1, paid_at: "2026-12-27T10:00:00Z", hold_until: null, released_at: null, wallet_usd: null, usd_rate: null,
  refunded_at: null, refund_note: null, gateway_order_id: null, gateway_payment_id: "pay_1", buyer_id: "b1", buyer_name: "Aditi Verma", seller_id: "s1", seller_name: "Asha Rao",
};
const seller = (status: string, extra = {}) => ({
  user_id: `u-${status}`, full_name: `Name ${status}`, handle: null, avatar_url: null, status, legal_name: "LEGAL NAME", pan_last4: "123A", about_work: "Street, Kolkata",
  agreement_version: "2026-12-24", applied_at: "2026-12-20T10:00:00Z", reviewed_at: null, admin_note: null, agreement_accepted_at: "2026-12-20T10:00:00Z",
  kyc_checked: false, star: false, cover: null, own_commission: null, own_limit: null, photos_live: 3, sold: 2, ...extra,
});

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, a?: Record<string, unknown>) => {
    if (fn === "admin_mp_settings_update") return { data: { ...settings, ...(a!._patch as object) }, error: null };
    if (fn === "admin_mp_orders") return { data: [order], error: null };
    if (fn === "admin_mp_order_mail") return { data: true, error: null };
    if (fn === "admin_mp_sellers") return { data: a!._status === "approved" ? [seller("approved")] : [seller("pending")], error: null };
    return { data: null, error: null };
  });
});

describe("Prices and money", () => {
  it("draws who gets what by the money rule and saves prices added and removed one by one, without the agreement version", async () => {
    render(<MoneyPage />);
    // ₹499, 10% commission, 2.36% fee: fee ₹11.78, 50mm ₹49.90, photographer ₹437.32.
    const split = await screen.findByText("Photographer", { selector: ".sp span" });
    expect(split.parentElement).toHaveTextContent("₹437.32");
    expect(screen.getByText("50mm Retina World", { selector: ".sp span" }).parentElement).toHaveTextContent("₹49.90");
    expect(screen.getByText("Payment fee", { selector: ".sp span" }).parentElement).toHaveTextContent("₹11.78");

    fireEvent.change(screen.getByLabelText("A new ₹ price"), { target: { value: "999" } });
    fireEvent.click(within(screen.getByLabelText("A new ₹ price").closest("form")!).getByRole("button", { name: /Add/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove ₹199" }));
    fireEvent.change(screen.getByLabelText("A new $ price"), { target: { value: "0.5" } });
    fireEvent.click(within(screen.getByLabelText("A new $ price").closest("form")!).getByRole("button", { name: /Add/ }));
    fireEvent.click(screen.getByRole("switch", { name: /Remove the GPS place/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls("admin_mp_settings_update")).toHaveLength(1));
    expect(calls("admin_mp_settings_update")[0]).toEqual({ _patch: { price_steps: [499, 999], price_steps_usd: [50, 99, 500], remove_gps: false } });
  });

  it("takes ₹1, and says at once which prices are possible", async () => {
    render(<MoneyPage />);
    const box = await screen.findByLabelText("A new ₹ price");
    const add = (v: string) => { fireEvent.change(box, { target: { value: v } }); fireEvent.click(within(box.closest("form")!).getByRole("button", { name: /Add/ })); };
    add("100001");
    expect(await screen.findByRole("alert")).toHaveTextContent("A price from ₹1 to ₹1,00,000.");
    add("1");
    expect(await screen.findByRole("button", { name: "Remove ₹1" })).toBeInTheDocument();
  });

  it("does not lose a price that was typed but not added", async () => {
    render(<MoneyPage />);
    fireEvent.change(await screen.findByLabelText("A new ₹ price"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You typed 1 in the ₹ price list. Press Add");
    expect(calls("admin_mp_settings_update")).toEqual([]);
  });

  it("refuses a ₹ price with paise", async () => {
    render(<MoneyPage />);
    fireEvent.change(await screen.findByLabelText("A new ₹ price"), { target: { value: "99.5" } });
    fireEvent.click(within(screen.getByLabelText("A new ₹ price").closest("form")!).getByRole("button", { name: /Add/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Whole rupees");
  });
});

describe("Licences: the seller agreement", () => {
  it("edits, adds and moves points, and asks first because photographers must accept again", async () => {
    render(<AgreementBox />);
    fireEvent.change(await screen.findByLabelText("Point 2"), { target: { value: "Second point, changed." } });
    fireEvent.click(screen.getByRole("button", { name: "Add a point" }));
    fireEvent.change(screen.getByLabelText("Point 3"), { target: { value: "Third." } });
    fireEvent.click(screen.getByRole("button", { name: "Move point 3 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the agreement" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("must accept the new text before adding a new photo");
    expect(calls("admin_mp_agreement_save")).toEqual([]);
    fireEvent.click(within(ask).getByRole("button", { name: "Save the agreement" }));
    await waitFor(() => expect(calls("admin_mp_agreement_save")).toEqual([{ _points: ["First point.", "Third.", "Second point, changed."], _draft: true, _base: "2026-12-24" }]));
  });
  it("switches only the draft line without asking, and shows older versions", async () => {
    render(<AgreementBox />);
    expect(await screen.findByRole("button", { name: "Save the agreement" })).toBeDisabled();
    expect(screen.getByText("Old point.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: /Draft: a lawyer checks/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save the agreement" }));
    await waitFor(() => expect(calls("admin_mp_agreement_save")).toEqual([{ _points: ["First point.", "Second point."], _draft: false, _base: "2026-12-24" }]));
  });
});

describe("Orders", () => {
  it("shows the money of an order, sends the link again, asks a reason before a refund, and removes a past sale", async () => {
    const onRemovePast = vi.fn();
    const past = { id: "x1", photo_id: "p1", title: "Old print", preview_key: null, buyer: "Studio Kora", sold_on: "2026-10-22", currency: "inr" as const, amount_minor: 150000, bill_no: "B-7", removed: false };
    render(<OrdersTab past={[past]} onRemovePast={onRemovePast} />);
    const row = (await screen.findByText("MP-1042")).closest("tr")!;
    expect(row).toHaveTextContent("₹499");
    expect(within(row).getByText("₹49.90").closest("td")).toHaveAttribute("data-l", "50mm");
    expect(within(row).getByText("₹437.32").closest("td")).toHaveAttribute("data-l", "Photographer");

    fireEvent.click(within(row).getByRole("button", { name: "Send link again" }));
    await waitFor(() => expect(calls("admin_mp_order_mail")).toEqual([{ _order: "o1" }]));

    fireEvent.click(within(row).getByRole("button", { name: "Refund" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Refund" }));
    expect(await within(dialog).findByText("Write the reason.")).toBeInTheDocument();
    expect(calls("admin_mp_order_refund")).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "Wrong photo" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Refund" }));
    await waitFor(() => expect(calls("admin_mp_order_refund")).toEqual([{ _order: "o1", _note: "Wrong photo" }]));

    const pastRow = screen.getByText("Bill B-7").closest("tr")!;
    expect(pastRow).toHaveTextContent("Outside the site");
    fireEvent.click(within(pastRow).getByRole("button", { name: "Remove" }));
    expect(onRemovePast).toHaveBeenCalledWith(past);
  });

  it("finds an order by its words and hides past sales under a state", async () => {
    const past = { id: "x1", photo_id: "p1", title: "Old print", preview_key: null, buyer: "Studio Kora", sold_on: "2026-10-22", currency: "inr" as const, amount_minor: 150000, bill_no: "B-7", removed: false };
    const { rerender } = render(<OrdersTab query="nothing like it" past={[]} />);
    expect(await screen.findByText("No orders.")).toBeInTheDocument();
    rerender(<OrdersTab query="aditi" past={[past]} />);
    expect(await screen.findByText("MP-1042")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Held" }));
    await waitFor(() => expect(calls("admin_mp_orders").at(-1)).toEqual({ _status: "paid" }));
    expect(await screen.findByText("MP-1042")).toBeInTheDocument();
    expect(screen.queryByText("Bill B-7")).not.toBeInTheDocument();
  });
});

describe("Photographers", () => {
  it("approves only with \"ID and bank checked\"", async () => {
    render(<MemoryRouter><SellersPage /></MemoryRouter>);
    const row = (await screen.findByText("Name pending")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await within(dialog).findByText(/Tick "ID and bank checked" first/)).toBeInTheDocument();
    expect(calls("admin_mp_seller_decide")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls("admin_mp_seller_decide")).toEqual([{ _user: "u-pending", _decision: "approve", _kyc_checked: true, _note: null }]));
  });

  it("turning down needs a reason", async () => {
    render(<MemoryRouter><SellersPage /></MemoryRouter>);
    const row = (await screen.findByText("Name pending")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Turn down" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Turn down" }));
    expect(await within(dialog).findByText(/Write the reason/)).toBeInTheDocument();
    expect(calls("admin_mp_seller_decide")).toHaveLength(0);
  });

  it("saves an approved photographer's own commission and limit, and the star", async () => {
    // the page asks once for every status (8260); this photographer is the only one
    const before = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, a?: Record<string, unknown>) => (fn === "admin_mp_sellers" ? { data: [seller("approved")], error: null } : before(fn, a)));
    render(<MemoryRouter><SellersPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("tab", { name: /Approved/ }));
    const row = (await screen.findByText("Name approved")).closest("li")!;
    expect(row).toHaveTextContent("3 on sale2 sold₹0 earned₹0 held");
    fireEvent.change(within(row).getByLabelText(/Commission/), { target: { value: "12.5" } });
    fireEvent.change(within(row).getByLabelText(/Photo limit/), { target: { value: "40" } });
    fireEvent.blur(within(row).getByLabelText(/Photo limit/));
    await waitFor(() => expect(calls("admin_mp_seller_set")).toEqual([{ _user: "u-approved", _patch: { own_commission: 12.5, own_limit: 40 } }]));
    fireEvent.click(within(row).getByRole("button", { name: "Show first on the shop page" }));
    await waitFor(() => expect(calls("admin_mp_seller_set").at(-1)).toEqual({ _user: "u-approved", _patch: { star: true } }));
    expect(within(row).getByRole("button", { name: "Suspend" })).toBeInTheDocument();
  });
});
