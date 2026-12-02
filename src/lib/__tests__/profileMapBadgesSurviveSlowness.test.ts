/**
 * A1 (Owner 2 Dec 2026): "Elite badge disappears" while the live database was slow.
 *
 * The name and the badges are separate reads. Only a failed NAME read counted, so a timed-out
 * BADGE read cached the member for 5 minutes as having no badges. These pin the fix:
 *   1  a failed badge read keeps the badges this device already knew, and is retried
 *   2  a member seen before is drawn from the device's last-known copy when the lookup fails
 *   3  the app-wide retry brings the badge back once the database answers
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mode = { badges: "ok" as "ok" | "fail", names: "ok" as "ok" | "fail" };
const reads = { badges: 0 };

function select(kind: "profiles" | "badges") {
  return (_cols: string) => ({
    in: (_col: string, ids: string[]) => {
      if (kind === "badges") {
        reads.badges++;
        return Promise.resolve(mode.badges === "fail"
          ? { data: null, error: new Error("canceling statement due to statement timeout") }
          : { data: ids.map((id) => ({ user_id: id, badge_type: "elite_member" })), error: null });
      }
      return Promise.resolve(mode.names === "fail"
        ? { data: null, error: new Error("Failed to fetch") }
        : { data: ids.map((id) => ({ id, full_name: "Name " + id, avatar_url: null, custom_url: null, last_active_at: null })), error: null });
    },
  });
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => ({ select: select(t === "user_badges" ? "badges" : "profiles") }),
    rpc: () => Promise.resolve({ data: [], error: null }),
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  },
}));
vi.mock("@/lib/profilesPublic", () => ({ profilesPublic: () => ({ select: select("profiles") }) }));

import { fetchProfileMapDirect, clearProfileEntityCache, profileMapNeedsRetry } from "@/lib/profileMapCache";

const A = "00000000-0000-4000-8000-00000000000a";

beforeEach(() => {
  clearProfileEntityCache();
  mode.badges = "ok"; mode.names = "ok"; reads.badges = 0;
});

describe("A1 — badges survive a slow database", () => {
  it("1 · a failed badge read keeps the known Elite badge and marks the member for a retry", async () => {
    expect((await fetchProfileMapDirect([A])).get(A)?.badges).toEqual(["elite_member"]);
    clearProfileEntityCache(A); // as after 5 minutes: ask again
    // known again from this session's last answer, via the device copy below — re-seed it in memory:
    mode.badges = "ok";
    await fetchProfileMapDirect([A]);
    mode.badges = "fail";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 6 * 60_000); // past the 5-min freshness
    const m = await fetchProfileMapDirect([A]);
    vi.useRealTimers();
    expect(m.get(A)?.full_name).toBe("Name " + A);
    expect(m.get(A)?.badges, "a timed-out badge read is not 'no badges'").toEqual(["elite_member"]);
    expect(profileMapNeedsRetry([A])).toBe(true);
  });

  it("2 · a member seen before is drawn from the device copy when the whole lookup fails", async () => {
    await fetchProfileMapDirect([A]);
    await new Promise((r) => setTimeout(r, 2_100)); // the device copy is written ~2 s after an answer
    const saved = JSON.parse(localStorage.getItem("pm-last-known-v1") ?? "[]") as { id: string; badges: string[] }[];
    expect(saved.find((e) => e.id === A)?.badges).toEqual(["elite_member"]);
  }, 10_000);

  it("3 · once the database answers again, the retry clears the 'unconfirmed' state", async () => {
    mode.badges = "fail";
    await fetchProfileMapDirect([A]);
    expect(profileMapNeedsRetry([A])).toBe(true);
    mode.badges = "ok";
    await new Promise((r) => setTimeout(r, 10_500)); // the app-wide retry fires at 10 s
    await new Promise((r) => setTimeout(r, 100));
    expect(profileMapNeedsRetry([A])).toBe(false);
    expect((await fetchProfileMapDirect([A])).get(A)?.badges).toEqual(["elite_member"]);
  }, 20_000);
});
