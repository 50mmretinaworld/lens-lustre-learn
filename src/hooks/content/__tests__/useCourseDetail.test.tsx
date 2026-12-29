import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const auth = vi.hoisted(() => ({ now: { user: null as { id: string } | null, loading: true } }));
const asked = vi.hoisted(() => [] as string[]);
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => auth.now }));
vi.mock("@/integrations/supabase/client", () => {
  const rows: Record<string, unknown> = { courses: { id: "c1", slug: "light", author_id: "a", title: "Light", status: "published" }, course_enrollments: { enrolled_at: "2026-12-01T00:00:00Z" } };
  const from = (table: string) => {
    asked.push(table);
    const answer = { data: rows[table] ?? null, error: null };
    const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
    for (const k of ["select", "eq", "order", "maybeSingle"]) q[k] = () => q;
    return q;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { from, rpc: async () => ({ data: null, error: null }), channel: () => channel, removeChannel: () => undefined } };
});
vi.mock("@/lib/profilesPublic", async () => { const { supabase } = await import("@/integrations/supabase/client"); return { profilesPublic: () => supabase.from("profiles") }; });

import { useCourseDetail } from "../useCourses";

describe("useCourseDetail", () => {
  it("asks once the login is known, so a member who joined is never told to join", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result, rerender } = renderHook(() => useCourseDetail("light"), { wrapper });
    expect(result.current.isPending).toBe(true);
    expect(asked).toEqual([]);

    auth.now = { user: { id: "m1" }, loading: false };
    rerender();
    await waitFor(() => expect(result.current.data?.enrolled).toBe(true));

    // signed out: the answer of the member is not shown to the visitor
    auth.now = { user: null, loading: false };
    rerender();
    await waitFor(() => expect(result.current.data?.enrolled).toBe(false));
  });
});
