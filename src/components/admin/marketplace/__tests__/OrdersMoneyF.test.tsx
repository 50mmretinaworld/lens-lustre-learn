/**
 * Admin → Marketplace, unit F (drawings of 29 Dec 2026): Orders (search, days, totals, tabs, pages, one order, money back),
 * Coupons (first day, last day checked at once, copy as new, who used it, ended hidden), Prices and money (money by month,
 * settings before now) and the Sales box.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
const saveBlob = vi.hoisted(() => vi.fn(async () => true));
const settings = vi.hoisted(() => ({
  commission_pct: 20, commission_pct_usd: 20, store_fee_pct: 30, coupon_max_pct: 30, hold_days: 60, max_original_mb: 40,
  max_photos_per_seller: 100, price_steps: [199, 499], price_steps_usd: [99, 500], agreement_version: "2026-12-24", remove_gps: true, updated_at: "2026-12-28T10:00:00Z",
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, functions: { invoke }, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: settings, error: null }) }) }) },
}));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));
// the shared date box has its own test (date-box.test.tsx); here a day is typed
vi.mock("@/components/ui/date-box", () => ({ DateBox: (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} /> }));
vi.mock("@/lib/saveFile", () => ({ saveBlob, default: saveBlob }));

import CouponsTab from "../CouponsTab";
import { MoneyByMonth, SettingsBefore, backPatch, settingsWords } from "../MoneyBoxes";
import { OrdersPage, orderSteps } from "../OrdersTab";
import SalesBox from "../SalesBox";
import { compareWords, ordersCsv, periodDays, shortOrderNo, shortPayId, type AdminOrderRow } from "@/lib/marketplace/adminMoney";
import { csvCell, toCsv } from "@/lib/marketplace/csv";
import type { MarketSettings } from "@/lib/marketplace/api";

Element.prototype.scrollIntoView = () => undefined;
const calls = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1] as Record<string, unknown>);

const base = {
  photo_id: "27df5dbc-1111-4111-8111-111111111111", preview_key: null, licence: "extended", channel: "web", gateway: "razorpay", tax_minor: null, discount_pct: 0, coupon_code: null,
  commission_pct: 20, downloads: 2, hold_until: "2027-02-26T10:00:00Z", released_at: null, wallet_usd: null, usd_rate: null, refunded_at: null, refund_note: null,
  gateway_order_id: "order_Q27aaaaaaa", buyer_id: "b1", buyer_name: "Mira Paul", seller_id: "s1", seller_name: "Asha Rao", voided: false, mailed_at: null, refund: null,
};
const paid = {
  ...base, id: "8c1f27aa-0000-4000-8000-000000000001", created_at: "2026-12-28T12:34:00Z", status: "paid", title: "Childhood", currency: "inr",
  shown_minor: 9900, due_minor: 9900, paid_minor: 9900, fee_minor: 234, commission_minor: 1980, photographer_minor: 7686, licence_no: "50MM-2026-000042-4F2A",
  paid_at: "2026-12-28T12:35:00Z", gateway_payment_id: "pay_Q27hd8xYz12345",
};
const unpaid = {
  ...base, id: "9d2e0000-0000-4000-8000-000000000002", created_at: "2026-12-27T10:00:00Z", status: "created", title: "Desert Dunes", currency: "usd",
  shown_minor: 1000, due_minor: 1000, paid_minor: null, fee_minor: null, commission_minor: null, photographer_minor: null, licence_no: null, paid_at: null, gateway_payment_id: null, downloads: 0,
};
const gone = { ...unpaid, id: "ab120000-0000-4000-8000-000000000003", status: "expired", title: "Tea hills", licence: "standard", currency: "inr", shown_minor: 34900, due_minor: 34900 };
const page = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  total: rows.length, counts: { all: 3, paid: 1, created: 1, expired: 7, refunded: 0 },
  sums: [{ currency: "inr", n: 1, paid: 1248000, fee: 29500, commission: 249600, photographer: 968900 }, { currency: "usd", n: 1, paid: 1000, fee: 40, commission: 200, photographer: 760 }],
  rows, ...extra,
});

let answers: Record<string, (a: Record<string, unknown>) => unknown>;
beforeEach(() => {
  answers = {
    admin_mp_orders_list: () => page([paid, unpaid, gone]),
    admin_mp_order_mail: () => true,
    admin_mp_past_sales: () => [],
    admin_mp_coupons: () => [
      { id: "k1", code: "SPRING20", pct: 20, starts_at: "2026-12-01T00:00:00Z", ends_at: "2099-01-20T18:29:59Z", max_uses: null, note: null, ended_at: null, created_at: "2026-12-01T00:00:00Z", accepted: 3, declined: 1, uses: 14, offer: null, listed: true },
      { id: "k2", code: "OLDONE10", pct: 10, starts_at: "2026-10-01T00:00:00Z", ends_at: "2026-10-20T18:29:59Z", max_uses: null, note: null, ended_at: null, created_at: "2026-10-01T00:00:00Z", accepted: 1, declined: 0, uses: 2, offer: null, listed: true },
    ],
    admin_mp_coupon_totals: () => [{ coupon_id: "k1", uses: 14, off_inr: 118000, off_usd: 0 }],
    admin_mp_coupon_orders: () => [{ id: "o9", paid_at: "2026-12-20T10:00:00Z", title: "Childhood", photo_id: null, preview_key: null, currency: "inr", shown_minor: 9900, paid_minor: 7920, off_minor: 1980, buyer_id: "b1", buyer_name: "Mira Paul" }],
    admin_mp_coupon_save: () => "k3",
    admin_mp_money_months: () => [
      { month: "2026-12-01", currency: "inr", n: 31, paid: 1248000, fee: 29500, commission: 249600, photographer: 968900, refunded: 0, held: 968900, to_wallets: 0, wallet_usd: 0 },
      { month: "2026-12-01", currency: "usd", n: 1, paid: 1000, fee: 40, commission: 200, photographer: 760, refunded: 0, held: 760, to_wallets: 0, wallet_usd: 0 },
      { month: "2026-11-01", currency: "inr", n: 20, paid: 821000, fee: 19000, commission: 164200, photographer: 637200, refunded: 0, held: 0, to_wallets: 637200, wallet_usd: 75.5 },
    ],
    admin_mp_settings_history: () => [
      { saved_at: "2026-12-28T10:00:00Z", saved_by: "a1", saved_by_name: "Site Admin", settings: { ...settings, updated_at: undefined } },
      { saved_at: "2026-12-24T10:00:00Z", saved_by: "a1", saved_by_name: "Site Admin", settings: { ...settings, commission_pct: 15, commission_pct_usd: 15 } },
    ],
    admin_mp_settings_update: (a) => ({ ...settings, ...(a._patch as object), updated_at: "2026-12-29T10:00:00Z" }),
    admin_mp_sales: (a) => ({
      days: Array.from({ length: a._from === a._to ? 1 : 3 }, (_, i) => ({ day: `2026-12-${27 + i}`, n: i + 1, inr: (i + 1) * 9900, usd: 0 })),
      now: { n: 59, inr: 1248000, usd: 0 }, before: { n: 50, inr: 1000000, usd: 0 },
    }),
  };
  rpc.mockReset().mockImplementation(async (fn: string, a: Record<string, unknown>) => ({ data: answers[fn]?.(a ?? {}) ?? null, error: null }));
  invoke.mockReset().mockResolvedValue({ data: { status: "refunded", refund_id: "rfnd_X1", amount_minor: 9900, currency: "inr" }, error: null });
  saveBlob.mockClear();
});

const inMpa = (ui: React.ReactNode, at = "/admin/mp_orders") => render(<MemoryRouter initialEntries={[at]}><div className="mpa">{ui}</div></MemoryRouter>);

describe("Orders", () => {
  it("shows the four totals (₹ first, $ beside), a short number with copy, the price asked and the tabs as drawn", async () => {
    inMpa(<OrdersPage />);
    const row = (await screen.findByText("Childhood, Extended")).closest("li")!;
    expect(screen.getByText("₹12,480 · $10", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("₹2,496 · $2", { selector: "strong" }).parentElement).toHaveTextContent("our commission");
    expect(row).toHaveTextContent("Order 8c1f-27aa");
    expect(row).toHaveTextContent("Paid with pay_Q27hd8");
    expect(within(row).getByRole("button", { name: "Copy payment id" })).toBeInTheDocument();
    expect(within(row).getByText("Paid", { selector: ".tag" })).toBeInTheDocument();
    const dunes = screen.getByText("Desert Dunes, Extended").closest("li")!;
    expect(dunes).toHaveTextContent("$10 asked");
    expect(within(dunes).getByText("Not paid", { selector: ".tag" })).toBeInTheDocument();
    expect(screen.getByText("Tea hills, Standard").closest("li")).toHaveTextContent("Mira Paul left before paying");
    expect(screen.getByText("Tea hills, Standard").closest("li")).toHaveTextContent("₹349 asked");
    expect(screen.getByRole("button", { name: "Abandoned 7" })).toBeInTheDocument();
    // the days of this month, all tabs, page 1
    expect(calls("admin_mp_orders_list")[0]).toMatchObject({ _from: periodDays("month").from, _to: periodDays("month").to, _tab: "all", _limit: 50, _offset: 0, _q: null });
    fireEvent.click(screen.getByRole("button", { name: "Abandoned 7" }));
    await waitFor(() => expect(calls("admin_mp_orders_list").at(-1)).toMatchObject({ _tab: "expired" }));
  });

  it("searches in the database and opens the days a link names", async () => {
    inMpa(<OrdersPage />, "/admin/mp_orders?from=2026-12-28&to=2026-12-28");
    await screen.findByText("Childhood, Extended");
    expect(calls("admin_mp_orders_list")[0]).toMatchObject({ _from: "2026-12-28", _to: "2026-12-28" });
    expect(screen.getByRole("button", { name: /Days: 28 Dec/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Find an order"), { target: { value: "pay_Q27hd8" } });
    await waitFor(() => expect(calls("admin_mp_orders_list").at(-1)).toMatchObject({ _q: "pay_Q27hd8", _offset: 0 }));
  });

  it("reads page by page instead of stopping at 500", async () => {
    answers.admin_mp_orders_list = (a) => page([paid], { total: 120, _o: a._offset });
    inMpa(<OrdersPage />);
    expect(await screen.findByText("1 to 50 of 120")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await waitFor(() => expect(calls("admin_mp_orders_list").at(-1)).toMatchObject({ _offset: 50 }));
    expect(await screen.findByText("51 to 100 of 120")).toBeInTheDocument();
  });

  it("opens one order with its time line, sends the link again, and gives the money back on the server after a box with amount and buyer", async () => {
    inMpa(<OrdersPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Childhood, Extended" }));
    const one = document.querySelector(".mpf-one") as HTMLElement;
    const steps = within(one).getAllByRole("listitem").map((li) => [li.textContent, li.className]);
    expect(steps.map((s) => s[0])).toEqual([expect.stringMatching(/^Order made 28 Dec, /), expect.stringMatching(/^Paid /), "Licence 50MM-2026-000042-4F2A sent", "Downloaded 2 of 5", "Photographer paid on 26 Feb"]);
    expect(steps.map((s) => s[1])).toEqual(["on", "on", "on", "on", ""]);

    fireEvent.click(within(one).getByRole("button", { name: "Send the link again" }));
    await waitFor(() => expect(calls("admin_mp_order_mail")).toEqual([{ _order: paid.id }]));
    expect(within(one).getByRole("button", { name: "Receipt" })).toBeInTheDocument();

    fireEvent.click(within(one).getByRole("button", { name: "Give the money back" }));
    const box = await screen.findByRole("dialog");
    expect(box).toHaveTextContent("Give ₹99 back to Mira Paul?");
    fireEvent.click(within(box).getByRole("button", { name: "Give ₹99 back" }));
    expect(await within(box).findByText("Write the reason.")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.change(within(box).getByLabelText(/Reason/), { target: { value: "Wrong photo" } });
    fireEvent.click(within(box).getByRole("button", { name: "Give ₹99 back" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("mp-refund", { body: { order_id: paid.id, reason: "Wrong photo" } }));
    expect(calls("admin_mp_order_refund")).toEqual([]);   // the old mark-only call is not used any more
  });

  it("shows why Razorpay refused, and keeps the box open", async () => {
    invoke.mockResolvedValue({ data: { error: "MP-REFUND-024: payments are not set up on this site, so no money can be given back here" }, error: null });
    inMpa(<OrdersPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Childhood, Extended" }));
    fireEvent.click(screen.getByRole("button", { name: "Give the money back" }));
    const box = await screen.findByRole("dialog");
    fireEvent.change(within(box).getByLabelText(/Reason/), { target: { value: "Asked by the buyer" } });
    fireEvent.click(within(box).getByRole("button", { name: "Give ₹99 back" }));
    expect(await within(box).findByText("Payments are not set up on this site, so no money can be given back here")).toBeInTheDocument();
  });

  it("downloads the orders with money of the chosen days for the accountant", async () => {
    inMpa(<OrdersPage />);
    await screen.findByText("Childhood, Extended");
    fireEvent.click(screen.getByRole("button", { name: "Download for the accountant" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    const [, name] = saveBlob.mock.calls[0] as unknown as [Blob, string];
    expect(name).toBe(`50mm-orders-${periodDays("month").from}-to-${periodDays("month").to}.csv`);
    expect(calls("admin_mp_orders_list").filter((a) => a._limit === 500).map((a) => a._tab)).toEqual(["paid", "refunded"]);
  });

  it("the time line of an abandoned and of a refunded order", () => {
    expect(orderSteps(gone as unknown as AdminOrderRow).map(([t, on]) => `${t}:${on}`)).toEqual([expect.stringMatching(/^Order made 27 Dec, .*:true$/), "Left before paying:true"]);
    const back = { ...paid, status: "refunded", refunded_at: "2026-12-29T10:00:00Z" } as unknown as AdminOrderRow;
    expect(orderSteps(back).at(-1)).toEqual(["Money given back 29 Dec", true]);
  });
});

describe("Orders of one photographer", () => {
  it("a link from Photographers asks only for those orders, and one press shows all again", async () => {
    const who = "11111111-2222-4333-8444-555555555555";
    render(<MemoryRouter initialEntries={[`/admin/mp_orders?seller=${who}&who=Asha%20Rao&dates=all&tab=paid&held=1`]}><div className="mpa"><OrdersPage /></div></MemoryRouter>);
    const chip = await screen.findByRole("button", { name: "Show the orders of all photographers" });
    expect(chip).toHaveTextContent("Photos of Asha Rao, held money only");
    expect(calls("admin_mp_orders_list")[0]).toMatchObject({ _seller: who, _held: true, _tab: "paid", _from: null });
    fireEvent.click(chip);
    await waitFor(() => expect(calls("admin_mp_orders_list").at(-1)).not.toHaveProperty("_seller"));
  });
});

describe("Orders: numbers, file, receipt", () => {
  it("short order number and payment id", () => {
    expect(shortOrderNo("8c1f27aa-0000-4000-8000-000000000001")).toBe("8c1f-27aa");
    expect(shortPayId("pay_Q27hd8xYz12345")).toBe("pay_Q27hd8");
  });
  it("a name that looks like a spreadsheet formula is kept as words", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+91 98")).toBe("'+91 98");
    expect(csvCell("@me")).toBe("'@me");
    expect(csvCell(-5)).toBe("-5");
    expect(toCsv(["a", "b"], [["x,y", null]])).toBe("a,b\r\n\"x,y\",\r\n");
    const text = ordersCsv([{ ...paid, buyer_name: "=cmd|' /C calc'!A0" } as unknown as AdminOrderRow]);
    expect(text).toContain(",'=cmd|' /C calc'!A0,");
    expect(text).toContain(",INR,99,,99,2.34,,19.8,76.86,\"Paid, share held\",");
  });
});

describe("Coupons", () => {
  it("checks the days at once, with the words of the drawing", async () => {
    inMpa(<CouponsTab />);
    await screen.findByText("SPRING20, 20%");
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2020-12-20" } });
    expect(await screen.findByText("Choose a day from today.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Offer it to photographers" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2098-03-02" } });
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2098-03-01" } });
    expect(await screen.findByText("Last day is before the first day.")).toBeInTheDocument();
  });

  it("a coupon can start on a later first day", async () => {
    inMpa(<CouponsTab />);
    await screen.findByText("SPRING20, 20%");
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "holi20" } });
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2098-03-02" } });
    fireEvent.change(screen.getByLabelText("Last day"), { target: { value: "2098-03-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Offer it to photographers" }));
    await waitFor(() => expect(calls("admin_mp_coupon_save")).toHaveLength(1));
    expect(calls("admin_mp_coupon_save")[0]).toMatchObject({ _code: "HOLI20", _pct: 20, _starts_at: new Date("2098-03-02T00:00:00+05:30").toISOString(), _ends_at: new Date("2098-03-20T23:59:59+05:30").toISOString() });
  });

  it("'Used 14 times' opens the orders and the money given away; ended ones wait behind 'Show them'; copy as new", async () => {
    inMpa(<CouponsTab />);
    const row = (await screen.findByText("SPRING20, 20%")).closest("li")!;
    await waitFor(() => expect(row).toHaveTextContent("Used 14 times, ₹1,180 given away"));
    expect(within(row).getByRole("button", { name: "Change last day and uses of SPRING20" })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Used 14 times" }));
    const used = await within(row).findByLabelText("Orders that used SPRING20");
    expect(await within(used).findByText("₹19.80 off")).toBeInTheDocument();
    expect(used).toHaveTextContent("Childhood, Mira Paul");

    expect(screen.queryByText("OLDONE10, 10%")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show them" }));
    expect(screen.getByText("OLDONE10, 10%")).toBeInTheDocument();

    fireEvent.click(within(row).getByRole("button", { name: "Copy SPRING20 as new" }));
    expect(screen.getByLabelText("Discount %")).toHaveValue(20);
    expect(screen.getByLabelText("Code")).toHaveValue("");
  });
});

describe("Prices and money", () => {
  it("money by month: ₹ first and $ beside it, the other figures under each month, and a file", async () => {
    inMpa(<MoneyByMonth />);
    const dec = (await screen.findByText("Dec 2026")).closest("tr")!;
    expect(dec).toHaveTextContent("₹12,480 · $10");
    expect(dec.nextElementSibling).toHaveTextContent("Payment fee ₹295 · $0.40");
    const nov = screen.getByText("Nov 2026").closest("tr")!;
    expect(nov).not.toHaveTextContent("$");
    expect(nov.nextElementSibling).toHaveTextContent("Sent to Wallets ₹6,372 ($75.50 in Wallets)");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "50mm-money-by-month.csv"));
  });

  it("settings before now: who and when, and 'Put this back' saves only what differs", async () => {
    const onBack = vi.fn();
    inMpa(<SettingsBefore saved={settings as MarketSettings} onBack={onBack} />);
    const now = (await screen.findByText("Commission 20%, held 60 days")).closest("li")!;
    expect(now).toHaveTextContent("Now. Saved by Site Admin, 28 Dec");
    expect(within(now).getByText("In use")).toBeInTheDocument();
    const old = screen.getByText("Commission 15%, held 60 days").closest("li")!;
    expect(old).toHaveTextContent("Saved by Site Admin, 24 Dec");
    fireEvent.click(within(old).getByRole("button", { name: "Put this back" }));
    await waitFor(() => expect(calls("admin_mp_settings_update")).toEqual([{ _patch: { commission_pct: 15, commission_pct_usd: 15 } }]));
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });

  it("words of a saved state", () => {
    expect(settingsWords({ commission_pct: 20, commission_pct_usd: 25, hold_days: 7 })).toBe("Commission 20% on ₹, 25% on $, held 7 days");
    expect(backPatch({ ...settings, remove_gps: false, price_steps: [99, 199] }, settings as MarketSettings)).toEqual({ remove_gps: false, price_steps: [99, 199] });
  });
});

describe("Dashboard: Sales box", () => {
  function Where() { const l = useLocation(); return <p data-testid="at">{l.pathname}{l.search}</p>; }
  it("30 days at first, compares with before, changes the period, and a day opens its orders", async () => {
    render(<MemoryRouter initialEntries={["/admin/marketplace"]}><div className="mpa"><Routes><Route path="*" element={<><SalesBox /><Where /></>} /></Routes></div></MemoryRouter>);
    expect(await screen.findByText("18% more than before")).toBeInTheDocument();
    expect(screen.getByText("₹12,480")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    expect(calls("admin_mp_sales")[0]).toEqual({ _from: periodDays("30").from, _to: periodDays("30").to });
    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    await waitFor(() => expect(calls("admin_mp_sales").at(-1)).toEqual({ _from: periodDays("month").from, _to: periodDays("month").to }));
    fireEvent.click(await screen.findByRole("button", { name: /^28 Dec: 2 licences/ }));
    expect(screen.getByTestId("at")).toHaveTextContent("/admin/mp_orders?from=2026-12-28&to=2026-12-28");
  });
  it("comparison words", () => {
    expect(compareWords(59, 50)).toEqual({ text: "18% more than before", tone: "ok" });
    expect(compareWords(40, 50)).toEqual({ text: "20% less than before", tone: "bad" });
    expect(compareWords(5, 0)).toBeNull();
    expect(periodDays("7", "2026-12-29")).toEqual({ from: "2026-12-23", to: "2026-12-29" });
    expect(periodDays("month", "2026-12-29")).toEqual({ from: "2026-12-01", to: "2026-12-29" });
  });
});
