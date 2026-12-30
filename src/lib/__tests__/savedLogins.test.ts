/**
 * Saved login (Owner 30 Dec 2026). What must never break: nothing is kept without the member's Yes, the normal logout
 * ends only this device, a refused tap leaves no key behind, a lost network loses nothing, staff always type the password.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  session: null as null | { access_token: string; refresh_token: string; user: { id: string } },
  setSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: h.session } }), setSession: h.setSession } },
}));

import { continueSavedLogin, dropSavedLoginOnSignIn, keepLoginOnDevice, listSavedLogins, mayBeSaved, removeSavedLogin, SAVED_LOGINS_KEY, SAVED_LOGINS_MAX } from "@/lib/savedLogins";

const ROW = "sb-testref-auth-token";
const jwt = (sid: string) => `x.${btoa(JSON.stringify({ session_id: sid }))}.y`;
const stored = () => JSON.parse(localStorage.getItem(SAVED_LOGINS_KEY) ?? "[]") as Array<{ userId: string; token: string }>;
const signIn = (id: string, token = `r-${id}`) => {
  h.session = { access_token: jwt(`s-${id}`), refresh_token: token, user: { id } };
  localStorage.setItem(ROW, "session");
};
const save = async (id: string) => { signIn(id); return keepLoginOnDevice({ name: `Name ${id}`, avatarUrl: null }); };

/** What the server answers: [status, body], or "down" for no network. */
type Reply = [number, unknown] | "down";
let server: { token: Reply; roles: Reply; switches: Reply };
let exchanged: string[];
let ended: number;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  h.session = null;
  exchanged = []; ended = 0;
  server = { token: [200, { access_token: jwt("s-u1"), refresh_token: "r-new" }], roles: [200, [{ role: "user" }]], switches: [200, { saved_login: true }] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/logout")) { expect(url).toContain("scope=local"); ended++; return new Response(null, { status: 204 }); }
    if (url.includes("/token")) exchanged.push(JSON.parse(String(init?.body)).refresh_token);
    const r = url.includes("/token") ? server.token : url.includes("/user_roles") ? server.roles : server.switches;
    if (r === "down") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(r[1]), { status: r[0] });
  }));
  h.setSession.mockResolvedValue({ data: { session: {} }, error: null });
});

describe("keeping a login", () => {
  it("keeps the key, takes the live session off the device, and shows no secret to the page", async () => {
    expect(await save("u1")).toBe(true);
    expect(localStorage.getItem(ROW)).toBeNull();
    expect(stored()[0].token).toBe("r-u1");
    expect(listSavedLogins()).toEqual([{ userId: "u1", name: "Name u1", avatarUrl: null }]);
  });
  it("keeps nothing, and leaves the session for the normal logout, when nobody is signed in or storage refuses", async () => {
    expect(await keepLoginOnDevice({ name: "x", avatarUrl: null })).toBe(false);
    signIn("u1");
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(await keepLoginOnDevice({ name: "x", avatarUrl: null })).toBe(false);
    set.mockRestore();
    expect(localStorage.getItem(ROW)).toBe("session");
  });
  it("holds a fixed number of people and ends the oldest on the server", async () => {
    for (let i = 0; i <= SAVED_LOGINS_MAX; i++) await save(`u${i}`);
    expect(stored()).toHaveLength(SAVED_LOGINS_MAX);
    expect(stored().some((r) => r.userId === "u0")).toBe(false);
    expect(exchanged).toEqual(["r-u0"]);
  });
});

describe("the tap", () => {
  it("signs in and leaves no spare key", async () => {
    await save("u1");
    expect(await continueSavedLogin("u1")).toBe("ok");
    expect(h.setSession).toHaveBeenCalledWith({ access_token: jwt("s-u1"), refresh_token: "r-new" });
    expect(stored()).toEqual([]);
  });
  it("asks for the password when the server no longer accepts the key", async () => {
    await save("u1");
    server.token = [400, { error_code: "refresh_token_not_found" }];
    expect(await continueSavedLogin("u1")).toBe("password");
    expect(stored()).toEqual([]);
  });
  it.each<[string, Reply]>([
    ["no network", "down"],
    ["a busy server", [429, {}]],
    ["a failing server", [503, {}]],
    ["a wifi sign-in page instead of our server", [200, null]],
  ])("keeps the login on %s", async (_n, reply) => {
    await save("u1");
    server.token = reply;
    expect(await continueSavedLogin("u1")).toBe("offline");
    expect(stored()[0].token).toBe("r-u1");
  });
  it("keeps the NEW key when the network drops half way", async () => {
    await save("u1");
    server.roles = "down";
    expect(await continueSavedLogin("u1")).toBe("offline");
    expect(stored()[0].token).toBe("r-new");
    expect(h.setSession).not.toHaveBeenCalled();
  });
  it.each(["admin", "judge", "moderator", "finance", "content_editor"])("refuses a %s and ends the key on the server", async (role) => {
    await save("u1");
    server.roles = [200, [{ role: "user" }, { role }]];
    expect(await continueSavedLogin("u1")).toBe("password");
    expect(ended).toBe(1);
    expect(h.setSession).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
    expect(mayBeSaved([role])).toBe(false);
  });
  it("refuses when the admin has switched it off", async () => {
    await save("u1");
    server.switches = [200, { saved_login: false }];
    expect(await continueSavedLogin("u1")).toBe("password");
    expect(h.setSession).not.toHaveBeenCalled();
    expect(stored()).toEqual([]);
  });
});

describe("letting go", () => {
  it("Remove takes one person away and ends the key on the server", async () => {
    await save("u1"); await save("u2");
    expect(removeSavedLogin("u1").map((r) => r.userId)).toEqual(["u2"]);
    await vi.waitFor(() => expect(ended).toBe(1));
    expect(exchanged).toEqual(["r-u1"]);
  });
  it("a password sign-in drops the old key and ends it, but never ends the session now open", async () => {
    await save("u1");
    dropSavedLoginOnSignIn("u1", jwt("s-u1"));
    expect(stored()).toEqual([]);
    expect(exchanged).toEqual([]);
    await save("u1");
    dropSavedLoginOnSignIn("u1", jwt("another"));
    expect(exchanged).toEqual(["r-u1"]);
  });
});
