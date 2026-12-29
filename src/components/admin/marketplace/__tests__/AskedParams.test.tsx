/**
 * A link inside Admin that carries a wish ("3 on sale" at a photographer) must reach the page that comes, not the copy that
 * is leaving during the page-change animation. Shown inside the same animation as in Layout.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AnimatePresence } from "framer-motion";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) } }));
vi.mock("@/components/MemberName", () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PageTransition from "@/components/PageTransition";
import { STANDARD } from "@/lib/marketplace/page";
import { DraftProvider } from "../draft";
import { PhotosPage } from "../PhotosPage";

function Frame() {
  const { pathname } = useLocation();
  return (
    <AnimatePresence mode="wait">
      <PageTransition key={pathname}>
        <Routes>
          <Route path="/admin/mp_people" element={<Link to="/admin/mp_photos?seller=s1&who=Asha%20Rao&state=live">12 on sale</Link>} />
          <Route path="/admin/mp_photos" element={<DraftProvider loading={() => <p>loading</p>}><PhotosPage /></DraftProvider>} />
        </Routes>
      </PageTransition>
    </AnimatePresence>
  );
}

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) => ({
    data: fn === "admin_mp_page" ? { live: STANDARD, draft: null, rev: 1, version: 1, published_at: null, versions: [] } : fn === "admin_mp_photo_counts" ? { live: 12 } : [], error: null,
  }));
});

describe("a link with a wish, pressed inside Admin", () => {
  it("'12 on sale' opens On sale with only that photographer, also after the page-change animation", async () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/admin/mp_people"]}><Frame /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(screen.getByRole("link", { name: "12 on sale" }));
    await new Promise((r) => setTimeout(r, 1200)); // the old copy has left
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Show every photographer" })).toHaveLength(1));
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    const last = rpc.mock.calls.filter((c) => c[0] === "admin_mp_photos").at(-1)![1];
    expect(last).toMatchObject({ _status: "live", _seller: "s1" });
  }, 15_000);
});
