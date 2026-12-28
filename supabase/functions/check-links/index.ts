/**
 * check-links — does the page behind each link of an article still answer? (Article editor, Checks → Links.)
 * A browser may not read another site's answer, so this asks for it. Admins and content editors only.
 *
 *   ok       the page answered
 *   broken   the site says the page is gone (404/410), or there is no such site
 *   unknown  the site refused to say (login, robot block, too slow, own fault): the person opens the link to see
 *
 * It must never become a way to look inside a private network: only http(s) on the normal ports, only names whose every
 * address is public, and each redirect is checked again before it is followed. Nothing of a page is returned.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import { getSecureHeaders } from "../_shared/secureHeaders.ts";
import { publicAddress, stateFor, type LinkState } from "../_shared/linkCheck.ts";

const MAX_LINKS = 40;
const AT_ONCE = 8;
const WAIT_MS = 7000;

async function addresses(host: string): Promise<string[]> {
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return [host.replace(/^\[|\]$/g, "")];
  const all = await Promise.allSettled([Deno.resolveDns(host, "A"), Deno.resolveDns(host, "AAAA")]);
  return all.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

async function ask(start: string): Promise<LinkState> {
  const stop = AbortSignal.timeout(WAIT_MS);
  try {
    let url = new URL(start);
    for (let hop = 0; hop < 5; hop++) {
      if (!/^https?:$/.test(url.protocol) || url.port || url.username) return "unknown";
      const ips = await addresses(url.hostname);
      if (!ips.length) return "broken";
      if (!ips.every(publicAddress)) return "unknown";
      const r = await fetch(url, { redirect: "manual", signal: stop, headers: { "user-agent": "Mozilla/5.0 (compatible; LinkCheck/1.0)", accept: "text/html,*/*;q=0.8" } });
      await r.body?.cancel();
      const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!to) return stateFor(r.status);
      url = new URL(to, url);
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

Deno.serve(async (req) => {
  const headers = { ...getSecureHeaders(req), "Content-Type": "application/json" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  const authorization = req.headers.get("Authorization") ?? "";
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } } });
  const { data: who } = await db.auth.getUser(authorization.replace(/^Bearer /i, ""));
  if (!who?.user) return json({ error: "Sign in first" }, 401);
  const { data: roles } = await db.from("user_roles").select("role").eq("user_id", who.user.id);
  if (!roles?.some((r) => r.role === "admin" || r.role === "content_editor")) return json({ error: "Editors only" }, 403);

  const body = await req.json().catch(() => null) as { urls?: unknown } | null;
  const urls = Array.isArray(body?.urls) ? [...new Set(body.urls.filter((u): u is string => typeof u === "string" && u.length <= 2000))].slice(0, MAX_LINKS) : [];
  const results: Record<string, LinkState> = {};
  const waiting = [...urls];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let u = waiting.shift(); u; u = waiting.shift()) results[u] = await ask(u); }));
  return json({ results });
});
