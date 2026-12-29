/** Admin → Marketplace → Dashboard (Owner, 29 Dec 2026, items 21 25 58 76): one search box, the tiles, one count. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { rpc, channel: () => channel, removeChannel: () => Promise.resolve() } };
});
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));
vi.mock("@/components/PresenceAvatar", () => ({ default: () => <i /> }));
vi.mock("../SalesBox", () => ({ default: () => <div /> }));

import { HomePage, togetherWords } from "../DashboardPage";

const FOUND = {
  photos: [{ id: "27df5dbc-0000-4000-8000-000000000001", title: "Childhood", seller_name: "Neil Basu", status: "live", preview_key: null, price_std: 1, price_ext: 99, price_std_usd: null, price_ext_usd: null }],
  people: [{ id: "00000000-0000-4000-8000-0000000000a1", name: "Asha Rao", handle: "asha.rao", avatar: null, status: "approved", live: 12 }],
  orders: [{ id: "27a04e91-0000-4000-8000-000000000002", title: "Tiger", status: "paid", licence_no: "50MM-4F2A", created_at: "2026-12-28T10:00:00Z", buyer_id: "00000000-0000-4000-8000-0000000000b1", buyer_name: "Mira Paul", currency: "inr", minor: 49900, pay: "pay_Q27hd8xYz" }],
  coupons: [{ id: "c1", code: "SPRING20", pct: 20, open: true, used: 14 }],
};
const WORK = [
  { key: "sellers", tab: "marketplace", n: 1, oldest: null, warn: false }, { key: "copied_photos", tab: "marketplace", n: 6, oldest: null, warn: false },
  { key: "shop_reports", tab: "marketplace", n: 2, oldest: null, warn: false },
];
let work = WORK, late = 1;
beforeEach(() => {
  work = WORK; late = 1;
  rpc.mockReset();
  rpc.mockImplementation((fn: string) => Promise.resolve({
    data: fn === "admin_mp_find" ? FOUND : fn === "admin_work_counts" ? work : {
      photos: 0, photos_oldest: null, sellers: 1, copies: 6, reports: 2, days: [], best: [],
      tiles: { today: 4, today_inr: 219600, today_usd: 0, held_inr: 1842000, held_usd: 0, next: "2027-01-04T06:00:00Z", refunds: 1, failed: 2, late },
    }, error: null,
  }));
});
const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; };
const page = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/admin/marketplace"]}><HomePage go={() => undefined} /><Where /></MemoryRouter>
  </QueryClientProvider>,
);
const where = () => screen.getByTestId("where").textContent;

describe("Admin → Marketplace → Dashboard", () => {
  it("the tiles carry the drawn words and open their lists", async () => {
    page();
    const tile = (re: RegExp) => screen.getByRole("button", { name: re });
    await waitFor(() => tile(/orders today/));
    expect(tile(/orders today/)).toHaveTextContent("4orders today₹2,196");
    expect(tile(/held for photographers/)).toHaveTextContent("₹18,420held for photographersnext release 4 Jan");
    expect(tile(/report late/)).toHaveClass("er");
    fireEvent.click(tile(/held for photographers/));
    expect(where()).toBe("/admin/mp_orders?dates=all&tab=paid&held=1");
    fireEvent.click(tile(/uploads failed/));
    expect(where()).toBe("/admin/mp_photos?state=other");
    fireEvent.click(tile(/report late/));
    expect(where()).toBe("/admin/mp_copies");
  });

  it("no late report is not red", async () => {
    late = 0;
    page();
    expect(await screen.findByRole("button", { name: /reports late/ })).not.toHaveClass("er");
  });

  it("Waiting for you is the count of the menu and the bell", async () => {
    page();
    expect(await screen.findByText("Together 9, the same number as in the menu and on the bell.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /reports from people/ }));
    expect(where()).toBe("/admin/mp_copies");
  });
  it("other work of the site: both numbers are named", () => {
    expect(togetherWords(9, 29)).toBe("Together 9, the same number as in the menu. The bell shows 29: the work of the whole site.");
  });
  it("nothing waits", async () => {
    work = [];
    page();
    expect(await screen.findByText("Nothing is waiting.")).toBeInTheDocument();
  });

  it("one box finds a photo, a photographer, an order and a coupon, and says what each is", async () => {
    page();
    const box = await screen.findByRole("combobox", { name: "Find a photo, photographer, order or coupon" });
    const type = async () => { fireEvent.focus(box); fireEvent.change(box, { target: { value: "#27" } }); return within(await screen.findByRole("listbox")).getAllByRole("option"); };
    let lines = await type();
    expect(lines.map((l) => l.textContent)).toEqual([
      "ChildhoodNeil Basu, ₹1, #27df5dbcPhoto", "Asha Rao12 photos on salePhotographer", "₹Order 27a0-4e91, ₹499pay_Q27hd8, bought by Mira PaulOrder", "%SPRING2020% off, used 14 timesCoupon",
    ]);
    fireEvent.mouseDown(lines[2]);
    expect(where()).toBe("/admin/mp_orders?q=27a04e91-0000-4000-8000-000000000002&dates=all");
    lines = await type();
    fireEvent.mouseDown(lines[3]);
    expect(where()).toBe("/admin/mp_coupons?code=SPRING20");
    lines = await type();
    fireEvent.mouseDown(lines[1]);
    expect(where()).toBe("/admin/mp_people?person=00000000-0000-4000-8000-0000000000a1");
  });
});
