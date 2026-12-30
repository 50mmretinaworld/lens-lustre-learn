/**
 * Logout asks "Save your login on this device?" only when the switch says yes, and it must WAIT for that answer.
 * Staging walk, 30 Dec 2026: once, right after a one-tap sign-in, Logout did not ask and signed the member out,
 * because an answer still on its way was read as "Off".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const { rpc, signOut, roles, user } = vi.hoisted(() => ({
  rpc: vi.fn(), signOut: vi.fn(async () => false), roles: { now: [] as string[] }, user: { id: "u1", email: "a@example.test" },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/appStart", () => ({ startPart: async () => undefined }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => ({ user, signOut }) }));
vi.mock("@/hooks/profile/useUserRoles", () => ({ useUserRoles: () => ({ roles: roles.now, loading: false }) }));
vi.mock("@/hooks/profile/useProfileData", () => ({ useProfileCore: () => ({ data: { full_name: "Asha Rao", avatar_url: null } }) }));

type Answer = { data: unknown; error: { message: string } | null };
let answer: (a: Answer) => void;

async function pressLogout() {
  const { LogoutProvider, useLogout } = await import("@/components/auth/LogoutProvider");
  const Press = () => { const logout = useLogout(); return <button onClick={logout}>Logout</button>; };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><LogoutProvider><Press /></LogoutProvider></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Logout"));
  await act(async () => { await vi.dynamicImportSettled(); }); // the question is its own file
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
}
const settle = (ms = 50) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const asked = () => screen.queryByTestId("save-login-dialog") !== null;

beforeEach(() => {
  vi.resetModules(); // the switches module keeps its last answer for a few seconds
  vi.useFakeTimers();
  roles.now = [];
  signOut.mockClear();
  rpc.mockReset().mockImplementation(() => new Promise<Answer>((r) => { answer = r; }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Logout waits for the switch", () => {
  it("does not sign out while the answer is on its way, then asks", async () => {
    await pressLogout();
    expect(signOut).not.toHaveBeenCalled();
    expect(asked()).toBe(false);
    answer({ data: { saved_login: true }, error: null });
    await settle();
    expect(asked()).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("switch Off: signs out without asking", async () => {
    await pressLogout();
    answer({ data: { saved_login: false }, error: null });
    await settle();
    expect(asked()).toBe(false);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("the answer fails: signs out without asking", async () => {
    await pressLogout();
    answer({ data: null, error: { message: "boom" } });
    await settle();
    expect(asked()).toBe(false);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("no answer at all: Logout still works after 3 seconds, once, and a late answer changes nothing", async () => {
    await pressLogout();
    await settle(2_000);
    expect(signOut).not.toHaveBeenCalled();
    await settle(1_000);
    expect(signOut).toHaveBeenCalledTimes(1);
    answer({ data: { saved_login: true }, error: null });
    await settle();
    expect(asked()).toBe(false);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("the file with the question cannot be loaded: signs out without asking, and no reload swallows the press", async () => {
    vi.doMock("@/components/auth/LogoutFlow", () => { throw new Error("Failed to fetch dynamically imported module"); });
    try {
      await pressLogout();
      expect(asked()).toBe(false);
      expect(signOut).toHaveBeenCalledTimes(1);
    } finally { vi.doUnmock("@/components/auth/LogoutFlow"); }
  });

  it("the file never arrives: signs out without asking after 3 seconds, once", async () => {
    vi.doMock("@/lib/staleChunkReload", () => ({ withoutStaleReload: () => new Promise(() => {}) }));
    try {
      await pressLogout();
      expect(signOut).not.toHaveBeenCalled();
      await settle(3_000);
      expect(asked()).toBe(false);
      expect(signOut).toHaveBeenCalledTimes(1);
    } finally { vi.doUnmock("@/lib/staleChunkReload"); }
  });

  it("staff are signed out at once, without waiting for the switch", async () => {
    roles.now = ["admin"];
    await pressLogout();
    expect(asked()).toBe(false);
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
