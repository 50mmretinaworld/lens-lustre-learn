import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildFcmMessage, buildChatMessage } from "../_shared/pushMessage.ts";
import { canonicalOrigin } from "../_shared/laneConfig.ts";
import { startPushReceipt, finishPushReceipt, fcmErrorCode } from "../_shared/pushReceipts.ts";
import { sendWithRetry } from "../_shared/pushRetry.ts";
import { laneImageHosts } from "../_shared/laneImageHosts.ts";
import { isDeadToken } from "../_shared/pushTokens.ts";

// Send a push notification to all of a user's registered devices via Firebase
// Cloud Messaging HTTP v1. Auth: either an internal secret header (for calls from
// other functions / triggers) or an admin JWT (for manual/test sends).
//
// Required secret: FCM_SERVICE_ACCOUNT = the full Firebase service-account JSON
//   (Project settings -> Service accounts -> Generate new private key).
// Optional secret: PUSH_INTERNAL_SECRET = shared secret for server-to-server calls.

/** Money notification types — keep in step with src/lib/native/iosReview.ts. */
const WALLET_TYPE_RE = /^(deposit_|withdrawal_|gift_|referral_|wallet_|shop_)|^vote_reward$/;
const isWalletNotificationType = (type: unknown): boolean =>
  typeof type === "string" && WALLET_TYPE_RE.test(type);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-secret",
};

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function b64url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let s = btoa(String.fromCharCode(...bytes));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Exchange the service account for a short-lived OAuth2 access token (RS256 JWT).
async function getAccessToken(sa: any): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput)));
  const jwt = `${signingInput}.${b64url(sig)}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  const json = await res.json();
  if (!json.access_token) throw new Error("FCM token exchange failed: " + JSON.stringify(json));
  return json.access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(supabaseUrl, serviceKey);

    // ── Auth: internal secret OR admin JWT ──
    const internalSecret = Deno.env.get("PUSH_INTERNAL_SECRET");
    const providedSecret = req.headers.get("x-internal-secret");
    let authorized = !!internalSecret && providedSecret === internalSecret;

    if (!authorized) {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
      const caller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
      const { data: { user } } = await caller.auth.getUser();
      if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
      const { data: role } = await admin.from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
      if (!role) return new Response(JSON.stringify({ error: "Admin only" }), { status: 403, headers: corsHeaders });
      authorized = true;
    }

    // image_url / category / group_key / delivery_id are optional (N4: sent by
    // the notification centre's delivery queue); without them the message is
    // exactly the one this function always sent.
    const { user_id, title, body, data, image_url, category, group_key, delivery_id } = await req.json();
    if (!user_id || !title) {
      return new Response(JSON.stringify({ error: "user_id and title are required" }), { status: 400, headers: corsHeaders });
    }

    const saRaw = Deno.env.get("FCM_SERVICE_ACCOUNT");
    if (!saRaw) return new Response(JSON.stringify({ error: "FCM_SERVICE_ACCOUNT secret not set" }), { status: 500, headers: corsHeaders });
    const sa = JSON.parse(saRaw);

    // Collect the user's device tokens
    const { data: allTokens } = await admin.from("push_tokens").select("token, platform, caps").eq("user_id", user_id);
    // App Store 3.1.1: the iOS app has no wallet and no shop, so an iPhone never
    // gets a money notification (deposit, withdrawal, gift, referral, vote reward,
    // wallet_*, shop_*). Android and web still do. Same rule as
    // src/lib/native/iosReview.ts isWalletNotificationType.
    const walletType = isWalletNotificationType(data?.type);
    const tokens = (allTokens ?? []).filter((t: { platform?: string }) => !(walletType && t.platform === "ios"));

    // N4 receipt: an id only when this type's group is switched on for the
    // member; otherwise null and the message below is today's message. A
    // caller that already passed delivery_id keeps it and gets no new row.
    const receiptId = delivery_id == null
      ? await startPushReceipt(admin, user_id, data?.type, data?.notification_id)
      : null;
    const deliveryId = delivery_id ?? receiptId ?? undefined;

    if (tokens.length === 0) {
      await finishPushReceipt(admin, receiptId, { ok: 0, failed: 0, pruned: 0 });
      return new Response(JSON.stringify({ success: true, sent: 0, note: "no devices registered" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    let sent = 0;
    let failed = 0;
    let lastError: string | null = null;
    const stale: string[] = [];
    let threw = false;
    try {
      const accessToken = await getAccessToken(sa);
      const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

      const isMessage = data?.type === "new_message";
      const imageHosts = image_url || isMessage ? laneImageHosts() : [];   // once per call, not per device
      let origin: string | null = null;
      // Off-switch for the sender's photo (20261126_6900): false → every phone gets the ordinary notification.
      let photoOn = false;
      if (isMessage) {
        const { data: flag } = await admin.from("system_flags").select("value").eq("key", "message_push_photo").maybeSingle();
        photoOn = flag?.value !== false;
      }
      if (photoOn) {
        try { origin = canonicalOrigin(); } catch { /* SITE_ORIGIN unset: the ordinary push goes */ }
      }
      for (const { token, platform, caps } of tokens) {
        const input = {
          token, title, body, data,
          // iPhone: the sender's photo goes as the picture its notification extension shows round.
          imageUrl: image_url ?? (photoOn && platform === "ios" ? data?.sender_photo : null),
          category, groupKey: group_key, deliveryId,
          imageHosts,
        };
        // A private message to a build that draws it itself (sender's round photo); everyone else as before.
        const message = buildChatMessage({ ...input, platform, caps, origin }) ?? buildFcmMessage(input);
        const post = () => fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ message }),
        });
        // N4: one retry on a temporary failure, only for a push with a receipt
        // (its group is switched on); every other push is sent once, as today.
        const r = receiptId !== null ? await sendWithRetry(post) : await post();
        if (r.ok) {
          sent++;
        } else {
          const errText = await r.text();
          failed++;
          // Receipt keeps the HTTP status and FCM's error code only — never the
          // raw body, which can echo request details.
          lastError = `${r.status} ${fcmErrorCode(errText)}`;
          // Token no longer valid → prune it. Only when FCM blames the TOKEN
          // (PN1: a bad message used to remove good phones too).
          if (isDeadToken(r.status, errText)) stale.push(token);
          console.error("FCM send failed", r.status, errText);
        }
      }

      if (stale.length > 0) {
        await admin.from("push_tokens").delete().in("token", stale);
      }
    } catch (err) {
      threw = true;
      throw err;                                     // today's 500 response, below
    } finally {
      // N4: the receipt records what really happened, even when sending threw
      // part-way (devices already reached count as sent).
      await finishPushReceipt(admin, receiptId, {
        ok: sent,
        failed: threw && sent === 0 ? Math.max(failed, 1) : failed,
        pruned: stale.length,
        error: threw ? "exception while sending" : lastError,
      });
    }

    return new Response(JSON.stringify({ success: true, sent, pruned: stale.length }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err) {
    console.error("send-push error:", err);
    return new Response(JSON.stringify({ error: (err as Error).message }), { status: 500, headers: corsHeaders });
  }
});
