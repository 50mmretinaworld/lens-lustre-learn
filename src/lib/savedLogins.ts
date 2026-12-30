/**
 * SAVED LOGIN (Owner 30 Dec 2026): after Logout the sign-in page shows the member's photo and name, one tap signs in.
 *
 * WHAT IS KEPT, only after the member answers "Save and log out": id, name, photo address, and the refresh token of
 * the session being left. Never the password, never the e-mail. The token sits where the live session itself already
 * sits (localStorage), so it is no easier to reach than being signed in.
 *
 * HOW LOGOUT KEEPS IT ALIVE: a normal logout tells the server to end this session, and its token dies with it.
 * `keepLoginOnDevice` moves the token here and removes the session row from the browser first, so the sign-out that
 * follows finds nothing to end on the server and only signs this device out.
 *
 * WHO SAYS YES ON THE TAP: the server, every time. The token must still be valid (a password change or "Sign out
 * everywhere" ends it), the account must hold no staff role, and the admin switch `saved_login` must allow the member.
 */
import { supabase } from "@/integrations/supabase/client";
import { resolveAdminSubRoles } from "@/lib/adminRoleAccess";
import { SAVED_LOGINS_KEY } from "@/lib/savedLoginsKey";

/** What the sign-in page may show. */
export interface SavedLogin { userId: string; name: string; avatarUrl: string | null }
interface StoredLogin extends SavedLogin { token: string; sessionId: string | null }

export type ContinueResult = "ok" | "password" | "offline";

export { SAVED_LOGINS_KEY };
export const SAVED_LOGINS_MAX = 5;

function read(): StoredLogin[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(SAVED_LOGINS_KEY) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((r): r is StoredLogin =>
      !!r && typeof r.userId === "string" && typeof r.name === "string" && typeof r.token === "string" && r.token !== "");
  } catch { return []; }
}

/** False when the browser refused to store it (private mode, full disk). */
function write(rows: StoredLogin[]): boolean {
  try {
    if (rows.length === 0) localStorage.removeItem(SAVED_LOGINS_KEY);
    else localStorage.setItem(SAVED_LOGINS_KEY, JSON.stringify(rows));
    return true;
  } catch { return false; }
}

const without = (userId: string) => read().filter((r) => r.userId !== userId);

export function listSavedLogins(): SavedLogin[] {
  return read().map(({ userId, name, avatarUrl }) => ({ userId, name, avatarUrl: avatarUrl ?? null }));
}

/** Admins, judges and every other staff role always type the password. */
export function mayBeSaved(roles: string[]): boolean {
  return resolveAdminSubRoles(roles).length === 0;
}

function sessionIdOf(accessToken: string): string | null {
  try {
    const part = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const id = (JSON.parse(atob(part)) as { session_id?: unknown }).session_id;
    return typeof id === "string" ? id : null;
  } catch { return null; }
}

interface Answer { status: number; body: unknown }
const ANSWER_WAIT_MS = 15_000;

/**
 * One plain request to the server, outside the app's own login client: that client must not change until the server
 * has said yes, and it retries a dead network silently for 30 seconds while the member looks at a spinner.
 * Throws when nothing answered.
 */
async function ask(path: string, o: { bearer?: string; body?: unknown } = {}): Promise<Answer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ANSWER_WAIT_MS);
  try {
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}${path}`, {
      method: o.body === undefined ? "GET" : "POST",
      headers: { apikey: key, "Content-Type": "application/json", Authorization: `Bearer ${o.bearer ?? key}` },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: stop.signal,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally { clearTimeout(timer); }
}

const isYes = (a: Answer) => a.status >= 200 && a.status < 300;
const exchange = (token: string) => ask("/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: token } });
const endSession = (accessToken: string) => ask("/auth/v1/logout?scope=local", { bearer: accessToken, body: {} });

/** End a saved session on the server too, so a removed key is dead and not only forgotten. Best effort. */
async function endOnServer(token: string): Promise<void> {
  try {
    const a = await exchange(token);
    const at = (a.body as { access_token?: unknown } | null)?.access_token;
    if (isYes(a) && typeof at === "string") await endSession(at);
  } catch { /* offline: the key is already gone from this device */ }
}

/**
 * Called by Logout, before the sign-out. True = the login is kept and the browser's own session row is gone, so the
 * sign-out that follows ends this device only. False = nothing kept; log out the normal way.
 */
export async function keepLoginOnDevice(who: { name: string; avatarUrl: string | null }): Promise<boolean> {
  const { data } = await supabase.auth.getSession(); // waits for a refresh already on its way, so the token is the newest
  const s = data.session;
  if (!s?.refresh_token) return false;
  let row: string | undefined;
  try { row = Object.keys(localStorage).find((k) => k.startsWith("sb-") && k.endsWith("-auth-token")); } catch { return false; }
  if (!row) return false;
  const all = [
    { userId: s.user.id, name: who.name, avatarUrl: who.avatarUrl, token: s.refresh_token, sessionId: sessionIdOf(s.access_token) },
    ...without(s.user.id),
  ];
  if (!write(all.slice(0, SAVED_LOGINS_MAX))) return false;
  localStorage.removeItem(row);
  for (const old of all.slice(SAVED_LOGINS_MAX)) void endOnServer(old.token);
  return true;
}

/** "Remove from this device". Gone from the screen at once; ended on the server behind it. */
export function removeSavedLogin(userId: string): SavedLogin[] {
  const gone = read().find((r) => r.userId === userId);
  write(without(userId));
  if (gone) void endOnServer(gone.token);
  return listSavedLogins();
}

/**
 * This member is signed in here now (password, Google, or a tap), so their saved key has no use. The session it
 * belongs to is ended, unless it is the very session now open.
 */
export function dropSavedLoginOnSignIn(userId: string, accessToken: string): void {
  const old = read().find((r) => r.userId === userId);
  if (!old) return;
  write(without(userId));
  if (old.sessionId !== null && old.sessionId !== sessionIdOf(accessToken)) void endOnServer(old.token);
}

/** The tap on Continue. "password" = this saved login is over; "offline" = nothing was lost, try again. */
export async function continueSavedLogin(userId: string): Promise<ContinueResult> {
  const saved = read().find((r) => r.userId === userId);
  if (!saved) return "password";
  try {
    const a = await exchange(saved.token);
    const got = a.body as { access_token?: unknown; refresh_token?: unknown } | null;
    if (!isYes(a)) {
      if (a.status === 429 || a.status >= 500) return "offline";
      write(without(userId));
      return "password";
    }
    if (typeof got?.access_token !== "string" || typeof got.refresh_token !== "string") return "offline";
    const session = { access_token: got.access_token, refresh_token: got.refresh_token };
    // The server hands out a new token on every use: keep the newest until the sign-in is complete.
    const fresh: StoredLogin = { ...saved, token: session.refresh_token };
    write([fresh, ...without(userId)]);

    const [roles, switches] = await Promise.all([
      ask(`/rest/v1/user_roles?select=role&user_id=eq.${encodeURIComponent(userId)}`, { bearer: session.access_token }),
      ask("/rest/v1/rpc/features_allowed_me", { bearer: session.access_token, body: {} }),
    ]);
    if (!isYes(roles) || !isYes(switches) || !Array.isArray(roles.body)) return "offline";
    const allowed = (switches.body as Record<string, unknown> | null)?.saved_login === true;
    if (!allowed || !mayBeSaved((roles.body as Array<{ role?: unknown }>).map((r) => String(r.role)))) {
      write(without(userId));
      await endSession(session.access_token).catch(() => null);
      return "password";
    }

    write(without(userId)); // before the sign-in, so dropSavedLoginOnSignIn finds nothing to end
    const done = await supabase.auth.setSession(session);
    if (done.error || !done.data.session) {
      write([fresh, ...without(userId)]);
      return "offline";
    }
    return "ok";
  } catch {
    return "offline";
  }
}
