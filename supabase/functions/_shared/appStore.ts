/**
 * Apple App Store Server API for the Photo Marketplace (step 7, SQL 20261224_8060) — ONE place that signs in with
 * the In-App Purchase key and asks Apple about a transaction.
 *
 * Secrets (App Store Connect → Users and Access → Integrations → In-App Purchase):
 *   APPLE_IAP_KEY_ID       the key's id
 *   APPLE_IAP_ISSUER_ID    the issuer id shown above the keys
 *   APPLE_IAP_PRIVATE_KEY  the downloaded .p8 file's text
 *   IOS_BUNDLE_ID          optional, default com.fiftymmretina.app
 * The key never leaves the server.
 */
import type { AppleTransaction } from "./appleVerdict.ts";

export { appleVerdict, type AppleTransaction, type AppleVerdict } from "./appleVerdict.ts";

const HOSTS = ["https://api.storekit.itunes.apple.com", "https://api.storekit-sandbox.itunes.apple.com"];

export interface AppleConfig { keyId: string; issuerId: string; p8: string; bundleId: string }

export function appleConfig(): AppleConfig | null {
  const keyId = Deno.env.get("APPLE_IAP_KEY_ID");
  const issuerId = Deno.env.get("APPLE_IAP_ISSUER_ID");
  const p8 = Deno.env.get("APPLE_IAP_PRIVATE_KEY");
  if (!keyId || !issuerId || !p8) return null;
  return { keyId, issuerId, p8, bundleId: Deno.env.get("IOS_BUNDLE_ID") || "com.fiftymmretina.app" };
}

const b64url = (b: Uint8Array | string) =>
  btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** ES256 token Apple asks for (at most 60 minutes; we use 10). WebCrypto's ECDSA signature is already r‖s. */
async function bearer(cfg: AppleConfig): Promise<string> {
  const pem = cfg.p8.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "ES256", kid: cfg.keyId, typ: "JWT" }))}.${
    b64url(JSON.stringify({ iss: cfg.issuerId, iat: now, exp: now + 600, aud: "appstoreconnect-v1", bid: cfg.bundleId }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${b64url(sig)}`;
}

/** The payload of Apple's signed transaction. It came from Apple's own server over TLS in answer to our signed call. */
function payload(jws: string): AppleTransaction | null {
  const part = jws.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0)))) as AppleTransaction;
  } catch {
    return null;
  }
}

/**
 * Apple's own record of one transaction; null = Apple does not know it. Production first, then the sandbox
 * (TestFlight, App Review and sandbox testers buy there) — Apple's own advice. Throws on other errors.
 */
export async function getTransaction(cfg: AppleConfig, transactionId: string): Promise<AppleTransaction | null> {
  const auth = await bearer(cfg);
  for (const host of HOSTS) {
    const res = await fetch(`${host}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, {
      headers: { authorization: `Bearer ${auth}` }, signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`apple transaction read failed (${res.status})`);
    const j = (await res.json().catch(() => ({}))) as { signedTransactionInfo?: string };
    return j.signedTransactionInfo ? payload(j.signedTransactionInfo) : null;
  }
  return null;
}
