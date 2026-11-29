/**
 * ITEM 20 (Owner 29 Nov 2026: "share honour pop not came in web, in any app").
 *   1. The popup is mounted on the website too (it was apps-only).
 *   2. The tick is read fresh: a tick given after the first read shows when the page comes back to the front.
 *   3. A popup that closes itself leaves a UI-8012 record with the reason.
 * ITEM 21: the Premium Members list is read fresh on every open (no 5-minute memory).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let honourRow: { assignedAt: string | null } | null = null;
const readHonour = vi.fn(async () => honourRow);
vi.mock("@/lib/premium/honour", () => ({
  readVerifiedHonour: () => readHonour(),
  readFeaturedPostId: async () => null,
  markFeaturedPost: async () => undefined,
}));
vi.mock("@/hooks/core/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/profile/useProfileMap", () => ({ useProfileMap: () => ({ profileMap: { u1: { full_name: "Neil Basu", custom_url: "neil" } } }) }));
const warn = vi.fn();
vi.mock("@/lib/logger", () => ({ logger: { warn: (f: unknown) => warn(f) } }));
let fail: "no-photo" | "draw-failed" | null = null;
vi.mock("@/components/premium/ShareHonourSheet", () => ({
  default: ({ heading, onQuietFail, onClose }: { heading: string; onQuietFail?: (r: string, e?: unknown, p?: string | null) => void; onClose: () => void }) => {
    if (fail) {
      onQuietFail?.(fail, fail === "draw-failed" ? new Error("CORS refused") : undefined, fail === "draw-failed" ? "https://cdn.test/p.jpg" : null);
      queueMicrotask(onClose);
      return null;
    }
    return <div role="dialog">{heading}</div>;
  },
}));
import HonourSharePrompt from "@/components/premium/HonourSharePrompt";

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5 * 60_000, retry: false } } });
  render(<QueryClientProvider client={qc}><HonourSharePrompt /></QueryClientProvider>);
};
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  readHonour.mockClear();
  warn.mockReset();
  honourRow = null;
  fail = null;
});
afterEach(() => vi.useRealTimers());

describe("item 20: the honour popup", () => {
  it("is mounted on the website as well as the apps", () => {
    const app = readFileSync(join(process.cwd(), "src/App.tsx"), "utf8");
    expect(app).toMatch(/<Suspense fallback=\{null\}><HonourSharePrompt \/><\/Suspense>/);
    expect(app).not.toMatch(/isNativeCapacitorApp\(\) && <Suspense fallback=\{null\}><HonourSharePrompt/);
  });

  it("shows once, 4 s after an honoured member opens the site (no Capacitor)", async () => {
    honourRow = { assignedAt: "2026-11-29T05:08:09Z" };
    mount();
    await flush(4100);
    expect(screen.getByRole("dialog")).toHaveTextContent("You've been honoured");
    expect(localStorage.getItem("honour-share-prompt:u1:2026-11-29T05:08:09Z")).toBe("1");
  });

  it("reads the tick fresh: a tick given after the first read shows on return to the page", async () => {
    mount();
    await flush(4100);
    expect(screen.queryByRole("dialog")).toBeNull();
    const before = readHonour.mock.calls.length;
    honourRow = { assignedAt: "2026-11-29T05:08:09Z" };
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      window.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush(4100);
    expect(readHonour.mock.calls.length).toBeGreaterThan(before);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("records UI-8012 when it closes itself for want of a photo", async () => {
    honourRow = { assignedAt: "2026-11-29T05:08:09Z" };
    fail = "no-photo";
    mount();
    await flush(4100);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: "UI-8012", reason: "no-photo", userId: "u1" }));
  });

  it("records UI-8012 with the error and photo address when the card cannot be drawn", async () => {
    honourRow = { assignedAt: "2026-11-29T05:08:09Z" };
    fail = "draw-failed";
    mount();
    await flush(4100);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "UI-8012",
        reason: "draw-failed",
        actual: expect.stringContaining("CORS refused"),
        detail: expect.objectContaining({ photo: "https://cdn.test/p.jpg" }),
      }),
    );
  });

  it("never shows for a member without the tick", async () => {
    mount();
    await flush(4100);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("item 21: Premium Members list", () => {
  it("is read fresh on every open", () => {
    const src = readFileSync(join(process.cwd(), "src/hooks/feed/usePremiumMembers.ts"), "utf8");
    const reader = src.slice(src.indexOf("export function usePremiumMembers"), src.indexOf("export function usePremiumFollowing"));
    expect(reader).toMatch(/staleTime: 0,/);
    expect(reader).not.toMatch(/refetchOnMount: false/);
  });
});
