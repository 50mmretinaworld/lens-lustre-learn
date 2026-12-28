/**
 * The menu asks the database `magazine_open()` for a signed-out visitor only. While the sign-in is still being read
 * nobody is known yet: asking then cost every signed-in page load one extra server call (found by the request
 * ratchet, 28 Dec 2026).
 */
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ auth: { user: null as null | { id: string }, loading: true }, rpc: vi.fn() }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => h.auth }));
vi.mock("@/hooks/core/useIsAdmin", () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
vi.mock("@/hooks/core/useFeatureAllowed", () => ({ useFeatureAllowed: () => true }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc } }));

import { useMagazineMenuAllowed } from "@/hooks/magazine/useMagazineAllowed";

const render = () => {
  const client = new QueryClient();
  return renderHook(() => useMagazineMenuAllowed(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
};

describe("useMagazineMenuAllowed", () => {
  beforeEach(() => { h.rpc.mockReset().mockResolvedValue({ data: true, error: null }); });

  it("asks nothing while the sign-in is loading, nor for a signed-in member", () => {
    h.auth = { user: null, loading: true };
    const { rerender, result } = render();
    expect(result.current).toBe(false);
    h.auth = { user: { id: "m1" }, loading: false };
    rerender();
    expect(result.current).toBe(true);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("asks once for a signed-out visitor", async () => {
    h.auth = { user: null, loading: false };
    const { result } = render();
    await waitFor(() => expect(result.current).toBe(true));
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });
});
