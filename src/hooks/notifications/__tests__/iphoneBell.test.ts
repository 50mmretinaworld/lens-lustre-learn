/**
 * iOS 2.0 · the iPhone app shows no money and no shop notices (App Store 3.1.1). The bell must not COUNT them either:
 * a red "3" with nothing behind it is a bug to a member and a hidden feature to Apple. The website and Android keep all.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ios: true }));
vi.mock("@/lib/native/authDeepLink", async (orig) => ({ ...(await orig<object>()), isNativeIOSApp: () => h.ios }));
vi.mock("@/integrations/supabase/client", () => {
  const group = (id: string, type: string, event_count: number) => ({ id, type, event_count, total_unread: 6, actor_ids: [], actor_names: [] });
  const rows: Record<string, unknown[]> = { gift_announcements: [{ id: "g", amount: 5 }], admin_notifications: [{ id: "a", type: "report", message: "x" }] };
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "limit", "lt", "or", "not", "is", "gt"]) chain[m] = () => chain;
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(ok);
    return chain;
  };
  return { supabase: { from, rpc: async () => ({ data: [group("1", "post_reaction", 3), group("2", "shop_photo_sold", 2), group("3", "wallet_credited", 1)], error: null }) } };
});

const { badgeCountOf, fetchBellNotifications } = await import("@/hooks/notifications/useNotificationsQuery");

describe("the bell in the iPhone app", () => {
  beforeEach(() => { h.ios = true; });
  it("lists and counts no money, shop, gift or admin notices", async () => {
    const d = await fetchBellNotifications("me", true);
    expect(d.userNotifications.map((g) => g.type)).toEqual(["post_reaction"]);
    expect(d.giftNotifications).toEqual([]);
    expect(d.adminNotifications).toEqual([]);
    expect(badgeCountOf(d)).toBe(3);
  });
  it("the website and Android keep every notice and the full number", async () => {
    h.ios = false;
    const d = await fetchBellNotifications("me", true);
    expect(d.userNotifications).toHaveLength(3);
    expect(badgeCountOf(d)).toBe(1 + 1 + 6);
  });
});
