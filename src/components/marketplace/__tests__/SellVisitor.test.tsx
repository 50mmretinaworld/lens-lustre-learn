/** /marketplace/sell for someone who is not signed in: Join Now, never "page not found" (Owner 28 Dec). */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { auth, rpc } = vi.hoisted(() => ({ auth: { user: null as null | { id: string }, loading: false }, rpc: vi.fn(async () => ({ data: false, error: null })) }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock("@/components/PageSEO", () => ({ default: () => null }));

import { takeReturnPath } from "@/lib/marketplace/returnTo";
import MarketplaceSell from "@/pages/MarketplaceSell";

const open = () => render(
  <MemoryRouter initialEntries={["/marketplace/sell"]}>
    <Routes>
      <Route path="/marketplace/sell" element={<MarketplaceSell />} />
      <Route path="/signup" element={<p>join here</p>} />
    </Routes>
  </MemoryRouter>,
);

describe("/marketplace/sell", () => {
  it("sends a visitor to Join Now, and remembers to come back", () => {
    auth.user = null; auth.loading = false;
    open();
    expect(screen.getByText("join here")).toBeTruthy();
    expect(takeReturnPath()).toBe("/marketplace/sell");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("waits while the session is still being read", () => {
    auth.user = null; auth.loading = true;
    open();
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect(screen.queryByText("join here")).toBeNull();
  });
  it("opens for every signed-in member, and says the shop opens soon while the switch keeps them out", async () => {
    auth.user = { id: "11111111-1111-4111-8111-111111111111" }; auth.loading = false;
    open();
    expect(await screen.findByText("The Marketplace opens soon.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sell your photos" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply to sell" })).toBeNull();
  });
});
