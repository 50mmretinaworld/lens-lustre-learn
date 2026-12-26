/** /marketplace/sell for someone who is not signed in: the sign-in page, never "page not found". */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { auth, rpc } = vi.hoisted(() => ({ auth: { user: null as null | { id: string }, loading: false }, rpc: vi.fn(async () => ({ data: false, error: null })) }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock("@/pages/NotFound", () => ({ default: () => <p>not found</p> }));

import MarketplaceSell from "@/pages/MarketplaceSell";

const open = () => render(
  <MemoryRouter initialEntries={["/marketplace/sell"]}>
    <Routes>
      <Route path="/marketplace/sell" element={<MarketplaceSell />} />
      <Route path="/login" element={<p>sign in here</p>} />
    </Routes>
  </MemoryRouter>,
);

describe("/marketplace/sell", () => {
  it("sends a visitor to the sign-in page", () => {
    auth.user = null; auth.loading = false;
    open();
    expect(screen.getByText("sign in here")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("waits while the session is still being read", () => {
    auth.user = null; auth.loading = true;
    open();
    expect(screen.getByLabelText("Loading")).toBeTruthy();
    expect(screen.queryByText("sign in here")).toBeNull();
  });
  it("does not exist for a member the switch keeps out", async () => {
    auth.user = { id: "11111111-1111-4111-8111-111111111111" }; auth.loading = false;
    open();
    expect(await screen.findByText("not found")).toBeTruthy();
  });
});
