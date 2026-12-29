/**
 * A photo bought in the Marketplace is money: it shows at once in Admin → Transactions and in the photographer's Wallet,
 * also while it is held (Owner, 29 Dec 2026: "no transaction is showing"). Both read the orders, because the database
 * writes the wallet line only when the hold ends.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), downloadCsv: vi.fn(async (_name: string, _text: string) => undefined), wallet: [] as Record<string, unknown>[] }));
vi.mock("@/integrations/supabase/client", () => {
  const rows = (d: unknown) => { const q: Record<string, unknown> = {}; for (const k of ["select", "order", "in", "eq"]) q[k] = () => q; q.range = async () => ({ data: d, error: null }); q.then = (f: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(f); return q; };
  return { supabase: { rpc: h.rpc, functions: { invoke: vi.fn() }, from: (t: string) => rows(t === "wallet_transactions" ? h.wallet : []) } };
});
vi.mock("@/lib/profileBatch", () => ({ cachedFetchProfilesByIds: async () => new Map([["u9", "Mira Paul"]]) }));
vi.mock("@/i18n/I18nContext", () => ({ useT: () => (k: string, d?: string) => d ?? k }));
vi.mock("@/components/ui/date-box", () => ({ DateBox: (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} />, dayText: () => "", textDay: () => undefined }));
vi.mock("@/lib/marketplace/csv", async (real) => ({ ...(await real<object>()), downloadCsv: h.downloadCsv }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => ({ user: { id: "s1" }, loading: false }) }));
vi.mock("@/hooks/core/useIsAdmin", () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/wallet/useWallet", () => ({ useWallet: () => ({ balance: 0, transactions: [], exchangeRate: { rate: 85 }, loading: false, toINR: (n: number) => n * 85, refresh: vi.fn() }) }));
vi.mock("@/hooks/wallet/useWalletPageData", () => ({ useWalletPageData: () => ({ data: undefined }) }));
vi.mock("@/hooks/wallet/useWalletDeposits", () => ({ useWalletDeposits: () => ({ submitDeposit: vi.fn(), isSubmitting: false }) }));
vi.mock("@/hooks/wallet/useWalletWithdrawals", () => ({ useWalletWithdrawals: () => ({ submitWithdrawal: vi.fn(), isSubmitting: false }) }));
vi.mock("@/components/ads/RewardedAdEntry", () => ({ default: () => null }));

import AdminTransactions from "../AdminTransactions";
import Wallet from "@/pages/Wallet";
import { paymentSums, saleState, salesNotInWallet } from "@/lib/marketplace/ledger";
import type { Sale } from "@/lib/marketplace/orders";

const FAR = "2099-02-27T10:00:00Z";
const order = {
  id: "8c1f27aa-0000-4000-8000-000000000001", photo_id: "27df5dbc-1111-4111-8111-111111111111", title: "Childhood", licence: "standard", currency: "inr", channel: "web", status: "paid",
  shown_minor: 100, due_minor: 100, paid_minor: 100, fee_minor: 2, commission_minor: 10, photographer_minor: 88, commission_pct: 10, licence_no: "50MM-2026-000022-7TUM",
  created_at: "2026-12-29T09:00:00Z", paid_at: "2026-12-29T09:01:00Z", hold_until: FAR, released_at: null, wallet_usd: null, usd_rate: null,
  buyer_id: "b1", buyer_name: "Sophia Agarcia", seller_id: "s1", seller_name: "Neil Basu", gateway_payment_id: "pay_Q27hd8xYz12345", gateway_order_id: "order_Q27aaaaaaa",
};
const gift = { id: "w1", user_id: "u9", type: "gift_expiry", amount: -1, balance_after: 0, description: "Gift", status: "completed", created_at: "2026-08-24T10:00:00Z", metadata: null, reference_id: null, reference_type: null };
let paid: unknown[], back: unknown[], sales: unknown[], fail = "";

beforeEach(() => {
  paid = [order]; back = []; sales = [order]; fail = ""; h.wallet = [gift]; h.downloadCsv.mockClear();
  h.rpc.mockImplementation(async (fn: string, a: { _tab?: string }) => {
    if (fail) return { data: null, error: { message: fail } };
    if (fn === "mp_my_photos") return { data: [], error: null };
    if (fn === "mp_my_sales") return { data: sales, error: null };
    const rows = a._tab === "refunded" ? back : paid;
    return { data: { total: rows.length, counts: {}, sums: [], rows }, error: null };
  });
});
const admin = () => render(<MemoryRouter><AdminTransactions user={null} /></MemoryRouter>);
const wallet = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Wallet /></MemoryRouter></QueryClientProvider>);

describe("Admin → Transactions", () => {
  it("shows a held photo payment on top, with its parts, its state and a link to the order", async () => {
    admin();
    const no = await screen.findByText("50MM-2026-000022-7TUM");
    const line = no.parentElement!;
    for (const w of ["Sophia Agarcia", "Marketplace Payment", "+₹1", "Childhood, Standard licence, by Neil Basu. Fee ₹0.02, our commission ₹0.10, photographer ₹0.88", "Held until 27 Feb 2099"])
      expect(within(line).getByText(w)).toBeInTheDocument();
    expect(within(line).getByRole("link", { name: "Open the order" })).toHaveAttribute("href", `/admin/mp_orders?q=${order.id}&dates=all`);
    expect(no.className).not.toMatch(/font-mono/);
    // above the gift of August, and not part of the wallet totals
    expect(no.compareDocumentPosition(screen.getByText("Mira Paul")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("at.credits").nextElementSibling).toHaveTextContent("$0.00");
    expect(screen.getByText("paid by buyers").previousElementSibling).toHaveTextContent("₹1");
    expect(screen.getByText("for photographers").previousElementSibling).toHaveTextContent("₹0.88");
  });

  it("finds a payment by licence number and by its type, and writes it into the CSV", async () => {
    admin();
    await screen.findByText("50MM-2026-000022-7TUM");
    fireEvent.change(screen.getByPlaceholderText("Name, photo or licence number"), { target: { value: "000022-7tum" } });
    expect(screen.queryByText("Mira Paul")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Name, photo or licence number"), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "marketplace_payment" } });
    expect(screen.queryByText("Mira Paul")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    await waitFor(() => expect(h.downloadCsv).toHaveBeenCalled());
    expect(h.downloadCsv.mock.calls[0][1]).toContain("50MM-2026-000022-7TUM,Sophia Agarcia,Marketplace Payment,INR,1,");
  });

  it("does not mix a payment older than the loaded wallet lines into the list, but finds it by its type", async () => {
    h.wallet = Array.from({ length: 100 }, (_, i) => ({ ...gift, id: `w${i}`, created_at: "2026-12-30T10:00:00Z" }));
    admin();
    await screen.findAllByText("Mira Paul");
    await waitFor(() => expect(screen.getByRole("option", { name: "Marketplace Payment" })).toBeInTheDocument());
    expect(screen.queryByText("50MM-2026-000022-7TUM")).toBeNull();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "marketplace_payment" } });
    expect(screen.getByText("50MM-2026-000022-7TUM")).toBeInTheDocument();
  });

  it("says so when the payments do not load, and keeps the wallet lines", async () => {
    fail = "MP-ADMIN-001: admins only";
    admin();
    expect(await screen.findByText(/did not load: MP-ADMIN-001/)).toBeInTheDocument();
    expect(screen.getByText("Mira Paul")).toBeInTheDocument();
  });

  it("a photo title with HTML in it is shown as words in the HTML view", async () => {
    paid = [{ ...order, title: "<img src=x onerror=alert(1)>" }];
    admin();
    await screen.findByText("50MM-2026-000022-7TUM");
    fireEvent.click(screen.getByRole("button", { name: "at.viewHtml" }));
    const doc = screen.getByTitle("Transaction Ledger HTML").getAttribute("srcdoc")!;
    expect(doc).toContain("50MM-2026-000022-7TUM");
    expect(doc).not.toContain("<img");
  });
});

describe("the photographer's Wallet", () => {
  it("shows a sale at once: on the way, and as a line in the history", async () => {
    wallet();
    expect(await screen.findByText(/On the way: ₹0\.88/)).toBeInTheDocument();
    expect(screen.getByText(/From 1 photo sale\./)).toHaveTextContent("It comes into your Wallet on 27 Feb 2099.");
    for (const w of ["Marketplace Sale", "Childhood, Standard licence", "50MM-2026-000022-7TUM", "Held until 27 Feb 2099", "+₹0.88", "(1)"])
      expect(screen.getByText(w)).toBeInTheDocument();
    expect(screen.queryByText("wal.noTxns")).toBeNull();
  });

  it("does not repeat a sale the Wallet already holds, and keeps one that was given back", () => {
    const s = (x: object) => ({ ...order, ...x }) as unknown as Sale;
    const list = [s({ id: "a" }), s({ id: "b", status: "released", released_at: "2026-12-29T10:00:00Z" }), s({ id: "c", status: "refunded" }), s({ id: "d", status: "refunded", released_at: "2026-12-29T10:00:00Z" })];
    expect(salesNotInWallet(list).map((x) => x.id)).toEqual(["a", "c"]);
    expect(list.map((x) => saleState(x).words)).toEqual(["Held until 27 Feb 2099", "In Wallet", "Given back to the buyer", "Given back to the buyer"]);
    expect(saleState(s({ hold_until: "2026-01-01T00:00:00Z" })).words).toBe("Held, checked before it is sent");
    expect(paymentSums([...list, s({ currency: "usd" })]).paid).toEqual({ inr: 200, usd: 100 });
  });

  it("says so when the sales do not load", async () => {
    fail = "no network";
    wallet();
    expect(await screen.findByText(/Your photo sales did not load/)).toBeInTheDocument();
  });
});
