/**
 * Google Play Developer API for the Photo Marketplace (step 6, SQL 20261224_8060) — ONE place that signs in with
 * the service account and asks Google about a purchase.
 *
 * Secret GOOGLE_PLAY_SERVICE_ACCOUNT = the service account's JSON key (Play Console → Users and permissions gives
 * that account "View financial data" + "Manage orders"). The key never leaves the server.
 */
import type { PlayPurchase } from "./playVerdict.ts";

export { playVerdict, type PlayPurchase, type PlayVerdict } from "./playVerdict.ts";

const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

export function playConfig(): { sa: ServiceAccount; pkg: string } | null {
  const raw = Deno.env.get("GOOGLE_PLAY_SERVICE_ACCOUNT");
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    if (typeof sa.client_email !== "string" || typeof sa.private_key !== "string") return null;
    return { sa, pkg: Deno.env.get("ANDROID_PACKAGE_NAME") || "com.fiftymmretina.app" };
  } catch {
    return null;
  }
}

const b64url = (b: Uint8Array | string) =>
  btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function accessToken(sa: ServiceAccount): Promise<string> {
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud, iat: now, exp: now + 600 }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const res = await fetch(aud, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string };
  if (!res.ok || !j.access_token) throw new Error(`google sign-in failed (${res.status})`);
  return j.access_token;
}

const path = (pkg: string, productId: string, token: string) =>
  `${API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

/** Google's own record of one purchase; null = Google does not know it (404 / 410). Throws on other errors. */
export async function getPurchase(cfg: { sa: ServiceAccount; pkg: string }, productId: string, token: string): Promise<{ bearer: string; p: PlayPurchase | null }> {
  const bearer = await accessToken(cfg.sa);
  const res = await fetch(path(cfg.pkg, productId, token), { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404 || res.status === 410) return { bearer, p: null };
  if (!res.ok) throw new Error(`google purchase read failed (${res.status})`);
  return { bearer, p: (await res.json()) as PlayPurchase };
}

/** Consumes the purchase, so the same price step can be bought again for another photo. True when done. */
export async function consumePurchase(cfg: { pkg: string }, bearer: string, productId: string, token: string): Promise<boolean> {
  const res = await fetch(`${path(cfg.pkg, productId, token)}:consume`, {
    method: "POST", headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}
