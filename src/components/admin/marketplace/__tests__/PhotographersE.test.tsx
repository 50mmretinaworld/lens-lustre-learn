/** Admin → Marketplace → Photographers (unit E, Owner 29 Dec 2026): search on every tab, Wallet bank name, counts as links, same-name accounts. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const settings = vi.hoisted(() => ({
  commission_pct: 10, commission_pct_usd: 20, store_fee_pct: 30, coupon_max_pct: 30, hold_days: 7, max_original_mb: 40,
  max_photos_per_seller: 100, price_steps: [199, 499], price_steps_usd: [99, 500], agreement_version: "2026-12-v3", remove_gps: true,
  updated_at: "2026-12-28T10:00:00Z",
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: settings, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name, children }: { name: string; children?: React.ReactNode }) => <span>{children ?? name}</span> }));

import { SellersPage } from "../SellersPage";

const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1]);
const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const seller = (id: string, o: Record<string, unknown>) => ({
  user_id: id, full_name: "x", handle: null, avatar_url: null, status: "approved", legal_name: "x", pan_last4: "100A", about_work: null,
  agreement_version: "2026-12-v3", applied_at: day(40), reviewed_at: day(39), admin_note: null, agreement_accepted_at: day(40),
  kyc_checked: true, star: false, cover: null, own_commission: null, own_limit: null, photos_live: 0, sold: 0,
  bank_name: null, earned_inr: 0, earned_usd: 0, held_inr: 0, held_usd: 0, ...o,
});
const ROWS = [
  seller("a1", { full_name: "Asha Rao", handle: "asha.rao", legal_name: "Asha Rao", pan_last4: "731K", about_work: "Temples and river light", photos_live: 12, sold: 31, earned_inr: 940000, held_inr: 215000 }),
  seller("r23", { full_name: "Rohan Rossi", handle: "rohan.rossi23", legal_name: "Rohan Rossi", pan_last4: "204P" }),
  seller("r22", { full_name: "Rohan Rossi", handle: "rohan.rossi22", legal_name: "Rohan Rossi", pan_last4: "558C" }),
  seller("m1", { full_name: "Mira Paul", handle: "mira.p", status: "pending", kyc_checked: false, legal_name: "Mira Paul", pan_last4: "482K", applied_at: day(2), reviewed_at: null, bank_name: "MIRA PAUL" }),
  seller("t1", { full_name: "Tara Sen", handle: "tara.sen", status: "pending", kyc_checked: false, legal_name: "Tara Sen", pan_last4: "845D", applied_at: day(3), reviewed_at: null, bank_name: "M K TRADERS", agreement_version: "2026-12-v2" }),
  seller("k1", { full_name: "Kiran Ash", handle: "kiran.ash", status: "suspended", legal_name: "Kiran Ash", pan_last4: "492F", admin_note: "Two photos belong to someone else." }),
];

beforeEach(() => {
  localStorage.clear();
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => (fn === "admin_mp_sellers" ? { data: ROWS, error: null } : { data: null, error: null }));
});
const page = () => render(<MemoryRouter><SellersPage /></MemoryRouter>);
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("Photographers: one search over every tab (checklist 10)", () => {
  it("asks once for every status, opens on Waiting while somebody waits, and counts each tab", async () => {
    page();
    expect(await screen.findByText("Mira Paul", { selector: "li b *" })).toBeInTheDocument();
    expect(calls("admin_mp_sellers")).toEqual([{ _status: null }]);
    expect(tab(/Waiting/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Waiting/)).toHaveTextContent("Waiting2");
    expect(tab(/Approved/)).toHaveTextContent("Approved3");
    expect(tab(/^All/)).toHaveTextContent("All6");
    expect(screen.getByRole("heading", { name: "Waiting" }).nextElementSibling).toHaveTextContent("2 photographers");
  });

  it("finds from any tab: the tab with hits lights up, the bar says how many, a word is marked", async () => {
    page();
    const q = await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.change(q, { target: { value: "temple" } });
    expect(screen.getByRole("status")).toHaveTextContent("1 found");
    expect(tab(/Approved/)).toHaveClass("hit");
    expect(tab(/Waiting/)).toHaveClass("zero");
    expect(screen.getByText("Nobody in Waiting fits this search")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "1 found in Approved" }));
    const row = screen.getByText("Asha Rao", { selector: "li b *" }).closest("li")!;
    expect(within(row).getByText("Temple", { selector: "mark" })).toBeInTheDocument();
    expect(screen.getByText("1 of 3 shown")).toBeInTheDocument();
  });

  it("suggestions: a person opens in their tab; a filter becomes a token; Backspace removes it", async () => {
    page();
    const q = await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.focus(q);
    fireEvent.change(q, { target: { value: "bank" } });
    const pop = screen.getByRole("listbox", { name: "Suggestions" });
    expect(within(pop).getByText("Filters")).toBeInTheDocument();
    fireEvent.click(within(pop).getByText("ID and bank not checked"));
    expect(screen.getByRole("button", { name: "Remove ID and bank not checked" })).toBeInTheDocument();
    expect(q).toHaveValue("");
    fireEvent.keyDown(q, { key: "Backspace" });
    expect(screen.queryByRole("button", { name: "Remove ID and bank not checked" })).not.toBeInTheDocument();

    fireEvent.change(q, { target: { value: "kiran" } });
    fireEvent.keyDown(q, { key: "ArrowDown" });
    fireEvent.keyDown(q, { key: "Enter" });
    expect(tab(/Suspended/)).toHaveAttribute("aria-selected", "true");
    expect(q).toHaveValue("Kiran Ash");
    expect(JSON.parse(localStorage.getItem("mp-people-recent")!)).toEqual(["kiran"]);
  });

  it("chips filter and count; More numbers; a saved search comes back", async () => {
    page();
    await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.click(tab(/Approved/));
    const chip = screen.getByRole("button", { name: /^Has photos on sale/ });
    expect(chip).toHaveTextContent("1");
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("1 of 3 shown")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save this search" }));
    const save = await screen.findByRole("dialog");
    expect(within(save).getByLabelText("Name")).toHaveValue("Has photos on sale");
    fireEvent.click(within(save).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("mp-people-saved")!).map((s: { n: string }) => s.n)).toEqual(["New and not checked", "Must accept again", "Has photos on sale"]));

    fireEvent.click(screen.getAllByRole("button", { name: "Clear the search" })[0]);
    expect(screen.getByText("3 photographers")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Must accept again" }));
    expect(screen.getByRole("button", { name: "Remove Old agreement" })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Clear the search" })[0]);
    fireEvent.click(tab(/Approved/));
    fireEvent.click(screen.getByRole("button", { name: "More numbers" }));
    const more = await screen.findByRole("dialog");
    fireEvent.change(within(more).getByLabelText("Photos sold, at least"), { target: { value: "5" } });
    fireEvent.click(within(more).getByRole("button", { name: "Show them" }));
    expect(await screen.findByRole("button", { name: "Remove 5 or more sold" })).toBeInTheDocument();
    expect(screen.getByText("1 of 3 shown")).toBeInTheDocument();
  });

  it("a close spelling: 'These are close'", async () => {
    page();
    const q = await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.click(tab(/Approved/));
    fireEvent.change(q, { target: { value: "Rohna" } });
    expect(screen.getByText("Nobody is written exactly “Rohna”. These are close.")).toBeInTheDocument();
  });
});

describe("Photographers: the row and the Approve box", () => {
  it("counts open Photos and Orders for this photographer, with earned and held money (checklist 32)", async () => {
    page();
    await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.click(tab(/Approved/));
    const row = screen.getByText("Asha Rao", { selector: "li b *" }).closest("li")!;
    expect(within(row).getByRole("link", { name: "12 on sale" })).toHaveAttribute("href", "/admin/mp_photos?seller=a1&who=Asha%20Rao&state=live");
    expect(within(row).getByRole("link", { name: "31 sold" })).toHaveAttribute("href", "/admin/mp_orders?seller=a1&who=Asha%20Rao&dates=all");
    expect(within(row).getByRole("link", { name: "₹9,400 earned" })).toHaveAttribute("href", "/admin/mp_orders?seller=a1&who=Asha%20Rao&dates=all&tab=paid");
    expect(within(row).getByRole("link", { name: "₹2,150 held" })).toHaveAttribute("href", "/admin/mp_orders?seller=a1&who=Asha%20Rao&dates=all&tab=paid&held=1");
  });

  it("warns about the same legal name and Compare shows both (checklist 65)", async () => {
    page();
    await screen.findByRole("combobox", { name: "Search photographers on every tab" });
    fireEvent.click(tab(/Approved/));
    const row = screen.getByText("@rohan.rossi23").closest("li")!;
    expect(within(row).getByText("Same legal name as @rohan.rossi22")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Compare" }));
    expect(tab(/^All/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Remove Legal name only" })).toBeInTheDocument();
    expect(screen.getByText("2 of 6 shown")).toBeInTheDocument();
  });

  it("shows the Wallet bank name beside the legal name, same or not (checklist 31)", async () => {
    page();
    const row = (await screen.findByText("@mira.p")).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Approve" }));
    let dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("Name on the Wallet bank account")).toBeInTheDocument();
    expect(within(dlg).getByText("MIRA PAUL")).toBeInTheDocument();
    expect(within(dlg).getByText("Same name")).toBeInTheDocument();
    expect(within(dlg).getByText("482K")).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const other = screen.getByText("@tara.sen").closest("li")!;
    expect(within(other).getByText("Old agreement")).toBeInTheDocument();
    fireEvent.click(within(other).getByRole("button", { name: "Approve" }));
    dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("M K TRADERS")).toHaveClass("er");
    expect(within(dlg).getByText("Not the same")).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole("checkbox", { name: "ID and bank checked" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls("admin_mp_seller_decide")).toEqual([{ _user: "t1", _decision: "approve", _kyc_checked: true, _note: null }]));
  });
});
