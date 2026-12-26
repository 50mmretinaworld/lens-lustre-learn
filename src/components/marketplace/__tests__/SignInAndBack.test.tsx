/** "Sign in to buy": the marketplace link → the real Login / Signup page → back to the same marketplace page. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const { auth, trusted } = vi.hoisted(() => ({ auth: { user: null as null | { id: string }, loading: false }, trusted: { yes: true } }));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/core/useTrustedDevice", () => ({ useTrustedDevice: () => ({ isDeviceTrusted: () => trusted.yes, trustDevice: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(async () => ({ data: null, error: null })), auth: {}, from: vi.fn() } }));

import Login from "@/pages/Login";
import Signup from "@/pages/Signup";
import { SignInLink, SignInRedirect } from "../SignIn";

const PHOTO = "/marketplace/photo/0b5c3f0e-1111-4111-8111-111111111111?from=shop";
const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p>; };
const tree = () => (
  <>
    <Where />
    <Routes>
      <Route path="/marketplace/photo/:id" element={<SignInLink>Sign in to buy</SignInLink>} />
      <Route path="/marketplace/purchases" element={auth.user ? <p>purchases</p> : <SignInRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="*" element={null} />
    </Routes>
  </>
);
const at = (path: string) => { const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); const ui = () => <QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>{tree()}</MemoryRouter></QueryClientProvider>; const r = render(ui()); return { signIn: () => { auth.user = { id: "u1" }; act(() => r.rerender(ui())); } }; };
const where = () => screen.getByTestId("where").textContent;

describe("sign in from the marketplace", () => {
  beforeEach(() => { sessionStorage.clear(); auth.user = null; trusted.yes = true; });
  it("brings the buyer back to the photo", () => {
    const s = at(PHOTO);
    fireEvent.click(screen.getByText("Sign in to buy"));
    expect(where()).toBe("/login");
    s.signIn();
    expect(where()).toBe(PHOTO);
  });
  it("also after the trusted-device question", () => {
    trusted.yes = false;
    const s = at(PHOTO);
    fireEvent.click(screen.getByText("Sign in to buy"));
    s.signIn();
    expect(where()).toBe("/login");
    fireEvent.click(screen.getByRole("button", { name: /Don.t Trust/ }));
    expect(where()).toBe(PHOTO);
  });
  it("brings a member back to a members-only page", () => {
    const s = at("/marketplace/purchases");
    expect(where()).toBe("/login");
    s.signIn();
    expect(where()).toBe("/marketplace/purchases");
  });
  it("a new member who creates an account comes back too", () => {
    sessionStorage.setItem("mp_return_to", JSON.stringify({ path: PHOTO, at: Date.now() }));
    at("/signup").signIn();
    expect(where()).toBe(PHOTO);
  });
  it("every other sign-in lands where it always did", () => {
    at("/login").signIn();
    expect(where()).toBe("/feed");
  });
  it("every other sign-up lands where it always did", () => {
    at("/signup").signIn();
    expect(where()).toBe("/dashboard");
  });
});
